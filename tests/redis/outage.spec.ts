import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../general-config";
import { Account, importLocalAccount } from "../ux/utils/local-account-utils";
import {
  expectSignedOut,
  loginViaApi,
  loginViaUrl,
} from "../ux/utils/ux-general-utils";
import {
  CONTROL,
  isLive,
  redis,
  sessionId,
  sessionsOf,
  setTimeLimit,
  startRedis,
  stopRedis,
} from "./redis";

/*
 * Redis goes away and comes back while people use the portal. One worker, as
 * every session is without Redis meanwhile.
 */
test.skip(CONTROL === "", "needs the server of run.sh");
test.describe.configure({ timeout: 120_000 });

let admin: APIRequestContext;

test.beforeEach(async ({ playwright }) => {
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
});

test.afterEach(async () => {
  await startRedis();
  await admin.dispose();
});

async function newUser(prefix: string): Promise<Account> {
  return importLocalAccount(admin, prefix, "Orla");
}

async function status(page: Page): Promise<number> {
  const response = await page.goto(config.url);
  return response?.status() ?? 0;
}

/** The portal connects again by itself, a moment after Redis is back. */
async function expectPortalBack(page: Page): Promise<void> {
  await expect.poll(async () => status(page), { timeout: 60_000 }).toBe(200);
}

test("people get an error page while Redis is away, and are still signed in afterwards", async ({
  browser,
  page,
}) => {
  const user = await newUser("redis-away");
  await loginViaUrl(page, user);
  const id = await sessionId(page.context());
  const guest = await browser.newPage();

  await stopRedis();
  for (const visitor of [page, guest]) {
    const start = Date.now();
    expect(await status(visitor)).toBe(500);
    // configure.sh lets a command to Redis take 2 seconds. By default it is 60
    expect(Date.now() - start).toBeLessThan(20_000);
  }
  await startRedis();

  // The server wrote its data to disk when it stopped, so the session is there
  await expectPortalBack(page);
  await expect(page.locator("div.user-name")).toContainText(user.displayName);
  expect(await sessionId(page.context())).toBe(id);
  await expectPortalBack(guest);
  await expectSignedOut(guest);
  await guest.close();
});

test("people are guests when Redis comes back without its data, and can sign in", async ({
  page,
}) => {
  const user = await newUser("redis-empty");
  await loginViaUrl(page, user);
  await stopRedis();
  await startRedis();
  await redis("FLUSHALL");

  await expectPortalBack(page);
  await expectSignedOut(page);
  await loginViaUrl(page, user);
  await page.goto(config.url);
  await expect(page.locator("div.user-name")).toContainText(user.displayName);
});

test("the portal hears of the end of a session again after a restart of Redis", async ({
  page,
}) => {
  const user = await newUser("redis-restarted");
  await setTimeLimit(admin, user, 45);
  await stopRedis();
  await startRedis();

  // The portal checks the setting of Redis every 30 seconds
  await expectPortalBack(page);
  await loginViaUrl(page, user);
  await page.goto("about:blank");
  const id = await sessionId(page.context());
  expect(await sessionsOf(user.username)).toBe(1);
  await expect.poll(() => isLive(id), { timeout: 60_000 }).toBe(false);
  await expect.poll(() => sessionsOf(user.username)).toBe(0);
});
