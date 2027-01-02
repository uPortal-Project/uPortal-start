import { test, expect, BrowserContext, Cookie } from "@playwright/test";
import { config } from "../../general-config";
import {
  expectLoginRefused,
  expectSignedOut,
  loginViaPage,
  openLoginForm,
  submitLoginForm,
} from "../utils/ux-general-utils";

/*
 * A sign-in ends the browser's session and starts a new one (MOD-I439). A
 * request the browser sent before the answer to /Login arrived still carries
 * the old session id. Such a request must not hand the browser a cookie of
 * its own: the browser keeps the cookie that arrives last, and the user
 * would end up in a session without the sign-in.
 *
 * The login form's page starts such requests by itself (layout.json is
 * one), and which answer arrives last is a matter of
 * timing. These tests fix the order: the late request takes the session id
 * the browser had before the sign-in, and reaches the portal once /Login has
 * answered. It goes through the browser context's own request client, which
 * keeps its cookies in the browser's cookie jar. A request routed from the
 * page can't be used: Chromium sends the cookies in the jar when the route
 * lets it go, whatever Cookie header the route sets.
 */

async function sessionCookie(context: BrowserContext): Promise<Cookie> {
  const cookies = await context.cookies(config.url);
  const session = cookies.find(
    (cookie) => cookie.name === config.sessionCookie,
  );
  if (session === undefined) {
    throw new Error("The browser has no portal session");
  }
  return session;
}

/*
 * A request with the session id the browser had before the sign-in, as the
 * login form's page sends it
 */
async function lateRequest(
  context: BrowserContext,
  oldId: string,
  path: string,
  options: { pageLoad?: boolean; extraCookie?: string } = {},
): Promise<{
  status: number;
  body: string;
  setCookie: string | undefined;
  location: string | undefined;
}> {
  const cookie = [`${config.sessionCookie}=${oldId}`, options.extraCookie]
    .filter((part) => part !== undefined)
    .join("; ");
  const headers: Record<string, string> = { cookie };
  if (options.pageLoad === true) {
    // As a browser sends it for a page load
    headers.accept = "text/html,application/xhtml+xml,*/*;q=0.8";
  }
  const response = await context.request.get<unknown>(`${config.url}${path}`, {
    headers,
    maxRedirects: 0,
  });
  return {
    status: response.status(),
    body: await response.text(),
    setCookie: response.headers()["set-cookie"],
    location: response.headers()["location"],
  };
}

const RETRY_COOKIE = "org.apereo.portal.SESSION_REPLACED_RETRY";

/*
 * How long the portal remembers a replaced session id: the default of
 * org.apereo.portal.url.ReplacedSessionIds.windowSeconds
 */
const REPLACED_ID_WINDOW_MS = 10_000;

test.describe("A request with the session id from before a sign-in", () => {
  test("keeps the message of a refused sign-in", async ({ page, context }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await openLoginForm(page);
    const { value: oldId } = await sessionCookie(context);
    await submitLoginForm(
      page,
      config.users.student.username,
      `${config.users.student.password}-wrong`,
    );
    await expectLoginRefused(page);

    const late = await lateRequest(context, oldId, "api/v4-3/dlm/layout.json");

    await page.reload();
    await expectLoginRefused(page);
    expect(late.status).toBe(409);
    expect(late.setCookie).toBeUndefined();
  });

  test("keeps the user signed in", async ({ page, context }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await openLoginForm(page);
    const { value: oldId } = await sessionCookie(context);
    await submitLoginForm(
      page,
      config.users.student.username,
      config.users.student.password,
    );
    const signedIn = page.locator("div.user-name");
    await expect(signedIn).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );

    const late = await lateRequest(context, oldId, "api/v4-3/dlm/layout.json");

    await page.reload();
    await expect(signedIn).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );
    expect(late.status).toBe(409);
    expect(late.setCookie).toBeUndefined();
  });

  test("keeps the user signed in after a page load", async ({
    page,
    context,
  }) => {
    // A page load from before the sign-in, such as one in another tab. The
    // portal sends it once to the same URL, and the browser loads the page
    // again with its cookie, the one from the sign-in. It doesn't go to
    // /Login, which would end that session.
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await openLoginForm(page);
    const { value: oldId } = await sessionCookie(context);
    await submitLoginForm(
      page,
      config.users.student.username,
      config.users.student.password,
    );
    const signedIn = page.locator("div.user-name");
    await expect(signedIn).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );

    const path = "f/welcome/normal/render.uP";
    const late = await lateRequest(context, oldId, path, { pageLoad: true });
    expect(late.location).toBeDefined();
    await page.goto(new URL(late.location ?? "", config.url).href);
    await expect(signedIn).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );
    expect(new URL(page.url()).pathname).toBe(
      new URL(path, config.url).pathname,
    );
    expect(late.status).toBe(302);
    // The 302 sets the marker for the window, and no session cookie
    const marker =
      (late.setCookie ?? "")
        .split("\n")
        .find((line) => line.startsWith(`${RETRY_COOKIE}=`)) ?? "";
    const attributes = marker.split(";").map((part) => part.trim());
    expect(attributes).toContain(`${RETRY_COOKIE}=1`);
    expect(attributes).toContain(`Max-Age=${REPLACED_ID_WINDOW_MS / 1000}`);
    expect(attributes).toContain(
      `Path=${new URL(config.url).pathname.replace(/\/$/, "")}`,
    );
    const setCookie = late.setCookie ?? "";
    expect(setCookie).not.toContain(`${config.sessionCookie}=`);

    // A page load that comes back with the old id gets a page that loads itself
    // again, twice, and then 409, so it can't loop
    const comeBack = async (tries: number) =>
      lateRequest(context, oldId, path, {
        pageLoad: true,
        extraCookie: `${RETRY_COOKIE}=${tries}`,
      });
    for (const tries of [1, 2]) {
      const again = await comeBack(tries);
      expect(again.status).toBe(200);
      expect(again.body).toContain('http-equiv="refresh"');
      expect(again.body).not.toContain(config.users.student.displayName);
      expect(again.setCookie).toContain(`${RETRY_COOKIE}=${tries + 1};`);
      expect(again.setCookie).not.toContain(`${config.sessionCookie}=`);
    }
    const last = await comeBack(3);
    expect(last.status).toBe(409);
    expect(last.setCookie).toBeUndefined();
  });

  test("a page that loads too early loads itself again", async ({
    page,
    context,
  }) => {
    // The cookie of the sign-in arrives after the page load has been sent back,
    // as when two tabs go through /Login at the same time after a sign-out
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await openLoginForm(page);
    const { value: oldId } = await sessionCookie(context);
    await submitLoginForm(
      page,
      config.users.student.username,
      config.users.student.password,
    );
    const signedIn = page.locator("div.user-name");
    await expect(signedIn).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );
    const session = await sessionCookie(context);
    // A request that this page sends later would have the old id too. A portlet's
    // own servlet, such as NotificationPortlet's, answers that with a new session
    // cookie, in place of the one from the sign-in
    await page.goto("about:blank");

    const tab = await context.newPage();
    await context.addCookies([{ ...session, value: oldId }]);
    const url = `${config.url}f/welcome/normal/render.uP?a=1`;
    // With a fragment: a refresh without an address would only go to it in
    // Chromium, and not load the page
    const early = await tab.goto(`${url}#x`);
    const earlyPage = await early?.text();
    await context.addCookies([session]);

    expect(early?.status()).toBe(200);
    expect(earlyPage).toContain('http-equiv="refresh"');
    await expect(tab.locator("div.user-name")).toHaveText(
      `You are signed in as ${config.users.student.displayName}`,
    );
    expect(tab.url()).toBe(url);
  });

  test("leaves a signed-out user signed out", async ({ page, context }) => {
    // /Logout ends the session too, and doesn't record its id: a late request
    // with that id gets a new guest session, which is what the user has
    // after signing out anyway
    await loginViaPage(page, config.users.student);
    const { value: oldId } = await sessionCookie(context);
    await page.goto(`${config.url}Logout`);
    await expectSignedOut(page);

    const late = await lateRequest(context, oldId, "api/v4-3/dlm/layout.json");
    expect(late.status).toBe(200);

    await page.reload();
    await expectSignedOut(page);
  });
});

/*
 * Session fixation: whoever knows the session id a browser had before its
 * sign-in must never get the signed-in session.
 */
async function plant(
  context: BrowserContext,
  like: Cookie,
  value: string,
): Promise<void> {
  await context.addCookies([
    {
      name: like.name,
      value,
      domain: like.domain,
      path: like.path,
      httpOnly: like.httpOnly,
    },
  ]);
}

async function layoutAs(
  context: BrowserContext,
): Promise<{ status: number; body: string }> {
  const response = await context.request.get<unknown>(
    `${config.url}api/v4-3/dlm/layout.json`,
    { maxRedirects: 0 },
  );
  return { status: response.status(), body: await response.text() };
}

test.describe("A session id planted before a sign-in", () => {
  test("of a guest session doesn't get the signed-in session", async ({
    browser,
  }) => {
    // The attacker opens a guest session and puts its id in the victim's
    // browser
    const attacker = await browser.newContext();
    const attackerPage = await attacker.newPage();
    await attackerPage.goto(`${config.url}f/welcome/normal/render.uP`);
    const planted = await sessionCookie(attacker);

    const victim = await browser.newContext();
    await plant(victim, planted, planted.value);
    const victimPage = await victim.newPage();
    await victimPage.goto(`${config.url}f/welcome/normal/render.uP`);
    await openLoginForm(victimPage);
    await submitLoginForm(
      victimPage,
      config.users.admin.username,
      config.users.admin.password,
    );
    const signedInAt = Date.now();
    await expect(victimPage.locator("div.user-name")).toHaveText(
      `You are signed in as ${config.users.admin.displayName}`,
    );
    const signedIn = await sessionCookie(victim);
    expect(signedIn.value).not.toBe(planted.value);

    // Within the window the planted id is a replaced id: refused
    const soon = await layoutAs(attacker);
    expect(soon.status).toBe(409);
    expect(soon.body).not.toContain(config.users.admin.displayName);

    // After the window it is an unknown id: a new guest session
    await attackerPage.waitForTimeout(
      Math.max(0, signedInAt + REPLACED_ID_WINDOW_MS + 1000 - Date.now()),
    );
    const later = await layoutAs(attacker);
    expect(later.status).toBe(200);
    expect(later.body).not.toContain(config.users.admin.displayName);
    await attacker.close();
    await victim.close();
  });

  test("that the attacker made up isn't used", async ({ browser }) => {
    const guest = await browser.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto(config.url);
    const like = await sessionCookie(guest);
    await guest.close();

    const victim = await browser.newContext();
    const planted = "0123456789ABCDEF0123456789ABCDEF";
    await plant(victim, like, planted);
    await loginViaPage(await victim.newPage(), config.users.admin);
    const signedIn = await sessionCookie(victim);
    expect(signedIn.value).not.toBe(planted);
    await victim.close();
  });
});
