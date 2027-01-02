import { test, expect } from "@playwright/test";
import { config } from "../general-config";
import { layoutTabs, LAYOUT_API } from "../ux/utils/layout-api";
import { importLocalAccount } from "../ux/utils/local-account-utils";
import {
  expectSignedOut,
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../ux/utils/ux-general-utils";
import { CONTROL, sessionId } from "./redis";

/*
 * People stay signed in while the portal restarts. With sessions in Tomcat,
 * a restart can sign them out.
 *
 * REDIS_RESTART=before signs somebody in and writes the browser's cookies to
 * COOKIES. Then run.sh restarts Tomcat, and REDIS_RESTART=after goes on with
 * them.
 */
declare const process: { env: Record<string, string | undefined> };

const RESTART = process.env.REDIS_RESTART ?? "";
const COOKIES = "build/redis/restart-cookies.json";
const TAB = "Before the restart";
const NAME = "Rhea";

test.skip(CONTROL === "", "needs the server of run.sh");

test("signs in before the restart", async ({ page, playwright }) => {
  test.skip(RESTART !== "before", "REDIS_RESTART=before");
  const admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
  const user = await importLocalAccount(admin, "redis-restart", NAME);
  await admin.dispose();

  await loginViaUrl(page, user);
  const response = await page.request.post<unknown>(LAYOUT_API, {
    form: { action: "addTab", tabName: TAB, "widths[]": "100" },
    headers: await sessionCsrfHeaders(page.request),
  });
  expect(response.status()).toBe(200);
  await page.goto(`${config.url}p/bookmarks/max/render.uP?pCm=edit`);
  await page.context().storageState({ path: COOKIES });
});

test.describe("after the restart", () => {
  test.skip(RESTART !== "after", "REDIS_RESTART=after");
  test.use({ storageState: RESTART === "after" ? COOKIES : undefined });

  test("the user is still signed in, and can go on and sign out", async ({
    page,
  }) => {
    const id = await sessionId(page.context());
    // The address has no mode. The session has the one from before
    await page.goto(`${config.url}p/bookmarks`);
    await expect(page.locator("div.user-name")).toContainText(NAME);
    await expect(
      page.getByRole("button", { name: /add bookmark/i }),
    ).toBeVisible();
    expect(await sessionId(page.context())).toBe(id);

    const response = await page.request.post<unknown>(LAYOUT_API, {
      form: { action: "addTab", tabName: "After", "widths[]": "100" },
      headers: await sessionCsrfHeaders(page.request),
    });
    expect(response.status()).toBe(200);
    const tabs = await layoutTabs(page.request);
    expect(tabs.map(({ name }) => name)).toEqual(
      expect.arrayContaining([TAB, "After"]),
    );

    await page.goto(config.url);
    await page.click(".portal-logout");
    await expectSignedOut(page);
  });
});
