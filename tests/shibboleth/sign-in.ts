import { expect, BrowserContext, Page } from "@playwright/test";

/* Signing in at the identity provider that start.sh runs, for the specs. */

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/** What start.sh wrote. */
export const DIRECTORY = process.env.SHIBBOLETH_OUT ?? "";
export const IDENTITY_PROVIDER = "https://localhost:9443/idp/";
/** Everybody's password at the identity provider, from start.sh. */
export const SECRET = "at-the-idp";

export async function expectIdentityProvider(page: Page): Promise<void> {
  await expect(page.locator("#username")).toBeVisible();
  expect(page.url().startsWith(IDENTITY_PROVIDER), page.url()).toBe(true);
}

/** Fill in the form of the identity provider. */
export async function submitPassword(
  page: Page,
  username: string,
  secret: string,
): Promise<void> {
  await expectIdentityProvider(page);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(secret);
  await page.locator('button[name="_eventId_proceed"]').click();
}

export async function expectSignedIn(
  page: Page,
  displayName: string,
): Promise<void> {
  await expect(page.locator("div.user-name")).toHaveText(
    `You are signed in as ${displayName}`,
  );
}

/** What an expired session leaves in the browser. */
export async function loseSession(
  context: BrowserContext,
  of: "service provider" | "identity provider",
): Promise<void> {
  const name =
    of === "service provider" ? /^_shibsession_/ : /shib_idp_session$/;
  const cookies = await context.cookies();
  expect(
    cookies.some((cookie) => name.test(cookie.name)),
    `a session of the ${of}`,
  ).toBe(true);
  await context.clearCookies({ name });
}

/** What the service provider would set, and what other proxies use. */
export const FORGED = {
  REMOTE_USER: "admin",
  "Remote-User": "admin",
  "X-Remote-User": "admin",
  AJP_REMOTE_USER: "admin",
  uid: "admin",
  AJP_uid: "admin",
  employeeType: "chemist",
  AJP_employeeType: "chemist",
  displayName: "Forged Name",
  AJP_displayName: "Forged Name",
  "Shib-Session-ID": "_forged",
};
