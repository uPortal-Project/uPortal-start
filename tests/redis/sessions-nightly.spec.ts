import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { CacheManagerPage } from "../ux/admin/pages/cache-manager.page";
import { importLocalAccount } from "../ux/utils/local-account-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";
import { CONTROL, sessionId, setTimeLimit } from "./redis";

/*
 * The tests of sessions in Redis or Valkey that are too slow for every push.
 * See sessions.spec.ts. One worker, as the last one counts what the portal
 * keeps for all sessions.
 */
test.skip(CONTROL === "", "needs the server of run.sh");

/*
 * The portal sends a page in pieces, and the session is saved when the first
 * one is sent. The portlets still render then, and the login form keeps its
 * state in the session.
 */
test("the login form of a new session says that the password is wrong", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (let round = 1; round <= 15; round++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${config.url}p/login`);
    await page.fill("input[name='userName']", config.users.student.username);
    await page.fill("input[name='password']", `wrong-${round}`);
    await page.click("form[action$='/Login'] input[type='submit']");
    await expect(
      page.locator(".portlet-msg-error"),
      `session ${round}`,
    ).toContainText("Invalid username or password");
    await context.close();
  }
});

test("a request starts the time limit again", async ({ page, playwright }) => {
  test.setTimeout(60_000);
  const admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
  const user = await importLocalAccount(admin, "redis-in-use", "Rita");
  await setTimeLimit(admin, user, 15);
  await admin.dispose();
  await loginViaUrl(page, user);
  const id = await sessionId(page.context());
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    await page.waitForTimeout(3000);
    await page.goto(config.url);
    await expect(page.locator("div.user-name")).toContainText(user.displayName);
  }
  expect(await sessionId(page.context())).toBe(id);
});

/*
 * The portal keeps the output of some portlets for each session, and drops it
 * when Redis tells it that the session ended.
 */
test("the portal drops the pages it kept for a session when that ends", async ({
  page,
  playwright,
}) => {
  const cache =
    "org.apereo.portal.portlet.container.cache.PortletCacheControlServiceImpl.privateScopePortletRenderOutputCache";
  await loginViaUrl(page, config.users.admin);
  const kept = async (): Promise<number> => {
    const caches = await CacheManagerPage.open(page);
    const row = (await caches.cache(cache).textContent()) ?? "";
    return Number(/\((\d+) \/ \d+\)/.exec(row)?.[1]);
  };
  const before = await kept();

  const sessions: APIRequestContext[] = [];
  for (let index = 0; index < 5; index++) {
    const session = await playwright.request.newContext();
    await loginViaApi(session, config.users.admin);
    for (const fname of ["fragment-admin", "ImportExportPortlet"]) {
      const response = await session.get<unknown>(
        `${config.url}p/${fname}/max/render.uP`,
      );
      expect(response.status()).toBe(200);
    }
    sessions.push(session);
  }
  const during = await kept();
  expect(during).toBeGreaterThanOrEqual(before + 5);

  for (const session of sessions) {
    await session.get<unknown>(`${config.url}Logout`, { maxRedirects: 0 });
    await session.dispose();
  }
  await expect.poll(kept).toBeLessThanOrEqual(during - 5);
});
