import { test, expect, APIRequestContext, Locator } from "@playwright/test";
import { signIn } from "../directory/people";
import { config } from "../general-config";
import { layoutTabs, LAYOUT_API } from "../ux/utils/layout-api";
import { Account, importLocalAccount } from "../ux/utils/local-account-utils";
import {
  expectSignedOut,
  loginViaApi,
  loginViaUrl,
  logout,
  logoutViaApi,
  sessionCsrfHeaders,
} from "../ux/utils/ux-general-utils";
import {
  CONTROL,
  isLive,
  secondsLeft,
  sessionId,
  sessionsOf,
  setTimeLimit,
} from "./redis";

/*
 * What people do in a portal that keeps its sessions in Redis or Valkey. Each
 * request reads the session there, and writes back only what was set again. A
 * change that isn't written is gone on the next page, so most tests here make a
 * change and then look at another page.
 *
 * These run on every push. sessions-nightly.spec.ts has the slower ones. Needs
 * the portal, the server and control.mjs that run.sh starts.
 */
test.skip(CONTROL === "", "needs the server of run.sh");

const CALENDAR = `${config.url}p/calendar/max/render.uP`;

let admin: APIRequestContext;

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
});

test.afterAll(async () => {
  await admin.dispose();
});

async function newUser(prefix: string): Promise<Account> {
  return importLocalAccount(admin, prefix, "Rita");
}

test("the session starts in Redis at the sign-in and is gone after the sign-out", async ({
  page,
}) => {
  const { username } = config.users.staff;
  const before = await sessionsOf(username);
  // The requests share the cookies of the page
  const session = page.request;
  await (config.authMode === "cas"
    ? signIn(session, username)
    : loginViaApi(session, config.users.staff));
  const id = await sessionId(page.context());
  expect(await isLive(id)).toBe(true);
  expect(await sessionsOf(username)).toBe(before + 1);
  const { cookies } = await session.storageState();

  await logoutViaApi(session);
  expect(await isLive(id)).toBe(false);
  expect(await sessionsOf(username)).toBe(before);

  // Somebody who still has the cookie of the session is a guest
  await page.context().addCookies(cookies);
  await page.goto(config.url);
  await expectSignedOut(page);
});

test("a portlet's settings count at once, and a second save keeps the first", async ({
  page,
}) => {
  const edit = `${config.url}p/campus-news/max/render.uP?pCm=edit`;
  const feeds = page.locator("select[id$='feedView']");
  const stories = page.locator("select[id$='storyView']");
  // The portlet saves each setting when it is chosen
  const choose = async (setting: Locator, value: string): Promise<void> => {
    const saved = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await setting.selectOption(value);
    const response = await saved;
    expect(response.status()).toBe(200);
  };
  const user = await newUser("redis-settings");
  await loginViaUrl(page, user);
  await page.goto(edit);
  await expect(feeds).toHaveValue("tabs");
  await expect(stories).toHaveValue("flyout");

  await choose(feeds, "select");
  await page.goto(edit);
  await expect(feeds).toHaveValue("select");

  await choose(stories, "summaries");
  await page.goto(edit);
  await expect(feeds).toHaveValue("select");
  await expect(stories).toHaveValue("summaries");

  await logout(page);
  await loginViaUrl(page, user);
  await page.goto(edit);
  await expect(feeds).toHaveValue("select");
  await expect(stories).toHaveValue("summaries");
});

test("new tabs are kept while other pages of the user load", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await loginViaUrl(page, await newUser("redis-tabs"));
  const session = page.request;
  const headers = await sessionCsrfHeaders(session);
  const names = Array.from({ length: 10 }, (_, index) => `Tab ${index + 1}`);

  const loadPages = async (): Promise<void> => {
    for (let load = 0; load < 15; load++) {
      await session.get<unknown>(config.url);
    }
  };
  const loading = [loadPages(), loadPages(), loadPages()];
  const answers: number[] = [];
  for (const tabName of names) {
    const response = await session.post<unknown>(LAYOUT_API, {
      form: { action: "addTab", tabName, "widths[]": "100" },
      headers,
    });
    answers.push(response.status());
  }
  await Promise.all(loading);

  expect(answers).toEqual(names.map(() => 200));
  const tabs = await layoutTabs(session);
  expect(tabs.map(({ name }) => name)).toEqual(expect.arrayContaining(names));
});

test("a guest's language lasts from page to page", async ({ page }) => {
  await page.goto(`${config.url}p/user-locales-selector`);
  const selector = page.locator("up-user-locale");
  await selector
    .getByRole("radio", { name: "Español (Spanish)", exact: true })
    .check();
  await selector.getByRole("button", { name: "Update", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", /^es/);

  for (const path of ["f/welcome/normal/render.uP", "p/login", ""]) {
    await page.goto(`${config.url}${path}`);
    await expect(page.locator("html")).toHaveAttribute("lang", /^es/);
  }
});

test("two requests of one session at once both keep their change", async ({
  request,
}) => {
  await loginViaApi(request, await newUser("redis-at-once"));
  const headers = await sessionCsrfHeaders(request);
  for (const [code, lang, mode] of [
    ["es_ES", "es", "edit"],
    ["fr_FR", "fr", "view"],
    ["es_ES", "es", "edit"],
    ["fr_FR", "fr", "view"],
  ]) {
    const [language, calendar] = await Promise.all([
      request.put<unknown>(`${config.url}api/v6-0/locale`, {
        data: { code },
        headers,
      }),
      request.get<unknown>(`${CALENDAR}?pCm=${mode}`),
    ]);
    expect([language.status(), calendar.status()]).toEqual([200, 200]);

    // The address has no mode, so the session's counts
    const page = await request.get<unknown>(`${config.url}p/calendar`);
    const html = await page.text();
    expect(html).toMatch(new RegExp(`<html[^>]* lang="${lang}`));
    expect(html.includes('name="timezone"'), `mode ${mode}`).toBe(
      mode === "edit",
    );
  }
});

test("a session ends after its time limit, and Redis forgets it", async ({
  page,
}) => {
  const user = await newUser("redis-timeout");
  await setTimeLimit(admin, user, 8);
  await loginViaUrl(page, user);
  await page.goto("about:blank");
  const id = await sessionId(page.context());
  expect(await isLive(id)).toBe(true);
  expect(await secondsLeft(id)).toBeLessThanOrEqual(8);

  // The portal removes the user's entry when it hears that the session ended
  await expect.poll(() => isLive(id), { timeout: 15_000 }).toBe(false);
  await expect.poll(() => sessionsOf(user.username)).toBe(0);

  await page.goto(config.url);
  await expectSignedOut(page);
  expect(await sessionId(page.context())).not.toBe(id);
});

test("a session without a time limit stays", async ({ page }) => {
  const user = await newUser("redis-no-limit");
  await setTimeLimit(admin, user, -1);
  await loginViaUrl(page, user);
  await page.goto(config.url);
  const id = await sessionId(page.context());
  // Redis would end it after five minutes if it took the -1 as it is
  expect(await secondsLeft(id)).toBeGreaterThan(86_400);
});
