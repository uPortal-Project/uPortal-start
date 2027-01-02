import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";
import { portletContent } from "../utils/ux-admin-utils";
import { TenantManagerPage } from "./pages/tenant-manager.page";

/*
 * What the form of Tenant Manager checks. The spec passed on the portlet before
 * uPortal made it an admin page. Nothing is stored here.
 * tenant-manager-changes.red.spec.ts adds, changes and removes a tenant.
 */
const REQUIRED_USERNAME = "Required; max 100 characters, no spaces";
const REQUIRED_ORG =
  "Required; must match tenantOrg attribute of users in the tenancy";

test.describe("Tenant Manager", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
  });

  test("asks again for what is missing and keeps the rest", async ({
    page,
  }) => {
    const tenants = await TenantManagerPage.open(page);
    await tenants.add();
    await tenants.field("Name:").fill("abc");
    await tenants.field("Admin Contact Email:").fill("someone@example.org");
    await tenants.submit();

    await expect(tenants.heading).toHaveText("Add a Tenant");
    await expect(
      tenants.problem(
        "Enter tenant name (5 to 32 letters, digits or spaces, in any language)",
      ),
    ).toBeVisible();
    await expect(tenants.problem(REQUIRED_USERNAME)).toBeVisible();
    await expect(tenants.problem(REQUIRED_ORG)).toBeVisible();
    await expect(tenants.field("Name:")).toHaveValue("abc");
    await expect(tenants.field("Admin Contact Email:")).toHaveValue(
      "someone@example.org",
    );

    await tenants.cancel();
    await expect(tenants.tenant("abc")).toHaveCount(0);
  });

  test("keeps accents, other scripts and emoji after an error", async ({
    page,
  }) => {
    const text = "École 日本語 😀 <b>&";
    const tenants = await TenantManagerPage.open(page);
    await tenants.add();
    await tenants.field("Tenant Org Value").fill(text);
    await tenants.submit();
    await expect(tenants.field("Tenant Org Value")).toHaveValue(text);
  });

  test("needs the portlet's permission", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginViaUrl(page, config.users.staff);
    for (const path of ["", "/add", "/report", "/tenant/any/remove"]) {
      const response = await page.goto(
        `${config.url}admin/tenant-manager${path}`,
      );
      expect(response?.status()).toBe(403);
    }
    await context.close();
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the form says what is missing", async ({ page }) => {
      await page.goto(`${config.url}admin/tenant-manager`);
      const content = portletContent(page, "tenant-manager");
      await content.getByRole("link", { name: "Add a Tenant" }).click();
      await content.getByRole("button", { name: "Submit" }).click();
      await expect(
        content.getByRole("textbox", { name: "Name:", exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
    });
  });
});
