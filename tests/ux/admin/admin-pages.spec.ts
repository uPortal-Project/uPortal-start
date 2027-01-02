import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { portletContent } from "../utils/ux-admin-utils";
import {
  expectLoginForm,
  loginViaUrl,
  submitLoginForm,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";

/*
 * What every admin page under /uPortal/admin/ has in common, on the page that
 * replaced the Toggle Resources Aggregation portlet: who gets in, how the
 * portlet's URLs lead to it, and the portal page around it. A page's own spec
 * covers what the page does. The guide is docs/developer/admin-pages/README.md
 * in uPortal.
 */

const FNAME = "toggle-resources-aggregation";
const PAGE = `${config.url}admin/${FNAME}`;

test.describe("Admin pages", () => {
  test("the portlet's permalink leads to the page", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(`${config.url}p/${FNAME}`);
    await expect(page).toHaveURL(PAGE);
    await expect(portletContent(page, FNAME)).toContainText("Aggregation");
  });

  test("a form of the old portlet leads to the page", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(PAGE);
    const token = await page
      .locator(".up-admin-page input[name=_csrf]")
      .inputValue();
    const response = await page.request.post<unknown>(
      `${config.url}p/${FNAME}/max/action.uP`,
      { form: { _csrf: token, _eventId: "toggle" } },
    );
    expect(response.status()).toBe(200);
    expect(response.url()).toBe(PAGE);
    expect(await response.text()).toContain("Aggregation is currently");
  });

  test("an fname without a page gets 404", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const response = await page.goto(`${config.url}admin/bookmarks`);
    expect(response?.status()).toBe(404);
  });

  test("the page has the portal's header, navigation and footer", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(PAGE);
    await expect(page.locator("div.user-name")).toContainText(
      config.users.admin.displayName,
    );
    await expect(page.locator("#portalNavigationList")).toBeVisible();
    await expect(page.locator("#region-footer-second")).toBeVisible();
    await expect(
      page.locator(`.up-portlet-wrapper.${FNAME} .up-portlet-titlebar`),
    ).toContainText("Toggle Resources Aggregation");
    await expect(page).toHaveTitle(/Toggle Resources Aggregation/);
  });

  test("the page's stylesheet stays out of the portal page", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(PAGE);
    const inPortal = await page.evaluate(() =>
      [...document.styleSheets].map((sheet) => sheet.href ?? ""),
    );
    const inPage = await page
      .locator(".up-admin-page")
      .evaluate((host) =>
        [...(host.shadowRoot?.styleSheets ?? [])].map((sheet) => sheet.href),
      );
    expect(inPage).toEqual([
      expect.stringMatching(/\/webcomponents\/assets\/up-admin-pages-/),
    ]);
    expect(inPortal.join("\n")).not.toContain("up-admin-pages");
  });

  for (const role of ["student", "staff", "faculty"] as const) {
    test(`${role} gets 403`, async ({ page }) => {
      await loginViaUrl(page, config.users[role]);
      const response = await page.goto(PAGE);
      expect(response?.status()).toBe(403);
    });
  }

  test("a guest signs in and lands on the page", async ({ page }) => {
    await trackPortalRequests(page);
    await page.goto(PAGE);
    await expectLoginForm(page);
    await waitForPortalRequestsToSettle(page);
    await submitLoginForm(
      page,
      config.users.admin.username,
      config.users.admin.password,
    );
    await expect(page).toHaveURL(PAGE);
    await expect(portletContent(page, FNAME)).toContainText("Aggregation");
  });
});
