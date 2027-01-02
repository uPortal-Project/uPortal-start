import { test, expect, Page } from "@playwright/test";
import { config } from "../general-config";
import { LAYOUT_API } from "../ux/utils/layout-api";
import { importLocalAccount } from "../ux/utils/local-account-utils";
import {
  expectSignedOut,
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../ux/utils/ux-general-utils";
import { CONTROL, sessionId } from "./redis";

/*
 * Two portals with one database and one Redis, as behind a load balancer that
 * sends a browser to either. A cookie of localhost counts for both ports.
 */
declare const process: { env: Record<string, string | undefined> };

const A = config.url;
const B = process.env.NODE_B_URL ?? "";

test.skip(CONTROL === "" || B === "", "needs the two portals of run.sh");
test.setTimeout(120_000);

test("somebody signs in on one portal, goes on with the other and signs out there", async ({
  page,
  playwright,
}) => {
  const admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
  const user = await importLocalAccount(admin, "redis-nodes", "Nora");
  await admin.dispose();
  const open = async (address: string): Promise<Page> => {
    const response = await page.goto(address);
    expect(response?.status(), address).toBe(200);
    await expect(page.locator("div.user-name")).toContainText(user.displayName);
    return page;
  };

  await loginViaUrl(page, user);
  const id = await sessionId(page.context());
  await open(B);
  expect(await sessionId(page.context())).toBe(id);

  // A change on one portal shows on the other at once, both ways
  const headers = await sessionCsrfHeaders(page.request);
  const layout = LAYOUT_API.slice(A.length);
  const tabs = page.locator(".portal-navigation-label");
  for (const [changed, other, tabName] of [
    [A, B, "Added on A"],
    [B, A, "Added on B"],
  ]) {
    const response = await page.request.post<unknown>(`${changed}${layout}`, {
      form: { action: "addTab", tabName, "widths[]": "100" },
      headers,
    });
    expect(response.status(), tabName).toBe(200);
    await open(other);
    await expect(tabs.filter({ hasText: tabName })).toHaveCount(1);
  }

  // The mode of a portlet
  await open(`${A}p/bookmarks/max/render.uP?pCm=edit`);
  await open(`${B}p/bookmarks`);
  await expect(
    page.getByRole("button", { name: /add bookmark/i }),
  ).toBeVisible();

  await page.goto(`${B}Logout`);
  await page.goto(A);
  await expectSignedOut(page);
});
