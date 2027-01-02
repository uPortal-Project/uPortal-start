import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { grantPortlet, importLocalAccount } from "../utils/local-account-utils";
import { portletContent } from "../utils/ux-admin-utils";
import { FragmentAuditPage } from "./pages/fragment-audit.page";

/*
 * What Fragment Audit does: it lists every fragment with its owner,
 * precedence, audience and portlets, the highest precedence first. It only
 * reads. The spec passed on the portlet, whose script read /api/fragmentList,
 * before uPortal made it an admin page. The page has the list in its HTML,
 * its headings are h3 and it has no Bootstrap cards, which changed the page
 * object.
 *
 * The expected values come from data/quickstart. Other specs may add
 * fragments while this one runs, so it doesn't count them.
 */
test.describe("Fragment Audit", () => {
  test("shows each fragment's owner, precedence, audience and portlets", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const audit = await FragmentAuditPage.open(page);
    await expect(audit.introduction).toBeVisible();

    const academics = audit.fragment("Academics");
    await expect(academics.card).toContainText(/Owner:\s*academics-lo/);
    await expect(academics.card).toContainText(/Precedence:\s*50/);
    await expect(academics.audience).toHaveText([
      "((MEMBER OF 'Students' OR ANY DESCENDANT GROUP) || (MEMBER OF 'Faculty' OR ANY DESCENDANT GROUP))",
    ]);
    await expect(academics.portlets).toHaveText([
      "Announcements",
      "Courses",
      "Basic LTI Portlet (demo)",
    ]);

    // A fragment without portlets of its own
    const favorites = audit.fragment("_favorite");
    await expect(favorites.card).toContainText(/Owner:\s*favorite-lo/);
    await expect(favorites.card).toContainText(/Precedence:\s*80/);
    await expect(favorites.portlets).toHaveCount(0);
  });

  test("lists the fragments by precedence, the highest first", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const audit = await FragmentAuditPage.open(page);
    await expect(audit.fragment("Staff").card).toBeVisible();
    const names = await audit.names.allInnerTexts();
    const quickstart = names.filter((name) =>
      ["Academics", "Tenant Admin", "Welcome"].includes(name),
    );
    expect(quickstart).toEqual(["Tenant Admin", "Welcome", "Academics"]);
  });

  test("tells a user who isn't an administrator why there is no list", async ({
    page,
    playwright,
  }) => {
    const admin: APIRequestContext = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    const account = await importLocalAccount(admin, "audit", "Aud");
    await grantPortlet(admin, account.username, "fragment-audit");
    await admin.dispose();
    await loginViaUrl(page, account);

    // The portlet showed its introduction and an empty list
    const audit = await FragmentAuditPage.open(page);
    await expect(audit.administratorsOnly).toBeVisible();
    await expect(audit.names).toHaveCount(0);
  });

  test("needs the portlet's permission", async ({ page }) => {
    await loginViaUrl(page, config.users.staff);
    const response = await page.goto(`${config.url}admin/fragment-audit`);
    expect(response?.status()).toBe(403);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("lists the fragments", async ({ page }) => {
      const { username, password } = config.users.admin;
      await page.goto(
        `${config.url}Login?userName=${username}&password=${password}`,
      );
      await page.goto(`${config.url}admin/fragment-audit`);
      const content = portletContent(page, "fragment-audit");
      await expect(
        content.getByRole("region", { name: "Academics", exact: true }),
      ).toContainText(/Owner:\s*academics-lo/);
    });
  });
});
