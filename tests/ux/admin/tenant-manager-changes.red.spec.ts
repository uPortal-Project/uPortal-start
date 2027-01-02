import { existsSync } from "node:fs";
import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { defect } from "../utils/known-defect";
import { exportedAccount } from "../utils/local-account-utils";
import { TenantManagerPage } from "./pages/tenant-manager.page";

/*
 * How Tenant Manager adds, changes and removes a tenant.
 * tenant-manager.spec.ts has the checks of its form. The spec passed on the
 * portlet before uPortal made it an admin page. The page asks before it
 * updates or removes a tenant on a page of its own, where the portlet had a
 * dialog.
 *
 * Normal runs leave it out, although it passes, because it can't share a
 * portal with other specs: removing a tenant leaves its fragments and groups in
 * the database. Run it with RUN_RED_SPECS=1 against a portal of your own, and
 * run dataInit afterwards.
 *
 * Adding a tenant imports a set of template entities under the tenant's name:
 * groups, users, fragments, portlets and permissions. Each change ends on a
 * report with the result of each step.
 *
 * The templates may only name portlets that are in data/base, because a portal
 * can go without the quickstart data. A missing one stops the import, and the
 * tenant isn't created.
 *
 * Known defect: removing a tenant can't delete its fragments and groups, because
 * the portal has no code that deletes those types. The report says so.
 *
 * tests/mail/mail.spec.ts covers the mail to the new administrator.
 */
const REQUIRED_ORG =
  "Required; must match tenantOrg attribute of users in the tenancy";

test.describe("Tenant Manager changes", () => {
  test.describe.configure({ timeout: 120_000 });

  let admin: APIRequestContext;
  const published: string[] = [];

  async function exportedPortlet(fname: string): Promise<string> {
    const response = await admin.get<unknown>(
      `${config.url}api/entity/portlet-definition/${fname}`,
    );
    return response.text();
  }

  async function exportedGroup(name: string): Promise<string> {
    const response = await admin.get<unknown>(
      `${config.url}api/entity/group-membership/${encodeURIComponent(name)}`,
    );
    expect(response.status()).toBe(200);
    return response.text();
  }

  /** The fnames of the portlets on the layout of one of the tenant's fragments. */
  async function portletsOf(owner: string): Promise<string[]> {
    const response = await admin.get<unknown>(
      `${config.url}api/entity/fragment-layout/${owner}`,
    );
    expect(response.status()).toBe(200);
    const layout = await response.text();
    return [...layout.matchAll(/<channel [^>]*fname="([^"]+)"/g)].map(
      ([, fname]) => fname ?? "",
    );
  }

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    // A portlet that the test deleted itself isn't an error
    for (const fname of published.splice(0)) {
      await admin.delete<unknown>(
        `${config.url}api/entity/portlet-definition/${fname}`,
        { headers: await sessionCsrfHeaders(admin) },
      );
    }
    await admin.dispose();
  });

  test("adds, changes and removes a tenant", async ({ page }) => {
    const stamp = `${Date.now()}`.slice(-9);
    const name = `E2E Tenant ${stamp}`;
    // Made from the name, because the test leaves the field empty
    const fname = `e2e_tenant_${stamp}`;
    const contact = `e2e-tenant-admin-${stamp}`;
    const logo = `${fname}-logo`;
    published.push(logo, `${fname}-skin`);

    const tenants = await TenantManagerPage.open(page);
    await tenants.add();
    await tenants.field("Name:").fill(name);
    await tenants.field("Admin Contact Username:").fill(contact);
    await tenants.field("Admin Contact Email:").fill(`${contact}@example.org`);
    await tenants.field("Tenant Org Value").fill("first-org");
    await tenants.resetPassword.uncheck();
    await tenants.submit();

    await expect(tenants.heading).toHaveText("Report: Add a Tenant");
    await expect(
      tenants.message(`Tenant ${name} created successfully`),
    ).toBeVisible();
    await expect(tenants.results.filter({ hasText: /FAIL|ABORT/ })).toHaveCount(
      0,
    );
    expect(await exportedPortlet(logo)).toContain(
      `<title>${name} Logo</title>`,
    );
    expect(await exportedAccount(admin, contact)).toContain(
      `<value>${contact}@example.org</value>`,
    );

    // The group is imported before the account
    expect(await exportedGroup(`${name} Administrators`)).toContain(
      `<literal>${contact}</literal>`,
    );
    for (const owner of [`${fname}-lo`, `${fname}-respondr-lo`]) {
      const portlets = await portletsOf(owner);
      expect(portlets).toContain(logo);
      for (const portlet of portlets.filter((p) => !p.startsWith(fname))) {
        const file = `data/base/portlet-definition/${portlet}.portlet-definition.xml`;
        expect(existsSync(file), file).toBe(true);
      }
    }

    await tenants.done();
    const row = tenants.tenant(name);
    await expect(row).toContainText(fname);
    await expect(
      row.getByRole("link", { name: contact, exact: true }),
    ).toHaveAttribute("href", `mailto:${contact}@example.org`);

    await tenants.openDetails(name);
    await expect(tenants.heading).toHaveText(`Tenant Details: ${name}`);
    await expect(tenants.field("Admin Contact Username:")).toHaveValue(contact);
    await expect(tenants.field("Tenant Org Value")).toHaveValue("first-org");
    await tenants.field("Tenant Org Value").fill("");
    await tenants.update();
    await expect(tenants.problem(REQUIRED_ORG)).toBeVisible();
    await tenants.field("Tenant Org Value").fill("second-org");
    await tenants.update();
    const question = `Do you want to update tenant ${name}?`;
    await expect(tenants.message(question)).toBeVisible();
    await tenants.cancel();
    await expect(tenants.field("Tenant Org Value")).toHaveValue("first-org");
    await tenants.field("Tenant Org Value").fill("second-org");
    await tenants.update();
    await expect(tenants.message(question)).toBeVisible();
    await tenants.update();
    await expect(tenants.heading).toHaveText("Report: Update Attributes");
    await expect(
      tenants.message(`Tenant ${name} updated successfully`),
    ).toBeVisible();
    await expect(tenants.message("Wait five minutes")).toBeVisible();
    await tenants.done();
    await tenants.openDetails(name);
    await expect(tenants.field("Tenant Org Value")).toHaveValue("second-org");
    await tenants.cancel();

    // The template data of a second tenant would overwrite the first one's
    const group = await exportedGroup(name);
    expect(group).toContain(`<name>${name}</name>`);
    for (const taken of [name, name.toUpperCase(), `${name} `, `  ${name}`]) {
      await tenants.add();
      await tenants.field("Name:").fill(taken);
      await tenants.field("FName").fill(`other_${stamp}`);
      await tenants.field("Admin Contact Username:").fill(contact);
      await tenants.field("Tenant Org Value").fill("other-org");
      await tenants.submit();
      await expect(
        tenants.problem("Another tenant has this name. Enter a different one."),
      ).toBeVisible();
      await tenants.cancel();
    }
    expect(await exportedGroup(name)).toBe(group);

    await tenants.askToRemove(name);
    await expect(
      tenants.problem(
        `Are you sure you want to delete tenant ${name} and all its data?`,
      ),
    ).toBeVisible();
    await tenants.cancel();
    await expect(row).toBeVisible();
    await tenants.askToRemove(name);
    await tenants.confirmRemoval();
    await expect(tenants.heading).toHaveText("Report: Remove tenant");
    await expect(
      tenants.message(`Tenant ${name} was successfully removed`),
    ).toBeVisible();
    await expect(
      tenants.message("Unable to delete the following entities"),
      defect("Tenants", "expect no such message, and run this in normal runs"),
    ).toBeVisible();
    await tenants.done();
    await expect(row).toHaveCount(0);
    // The contact is a person, and the fragment needs its owner
    for (const username of [contact, `${fname}-lo`]) {
      expect(await exportedAccount(admin, username)).toContain("<attribute>");
    }
    expect(await exportedPortlet(logo)).not.toContain(
      `<title>${name} Logo</title>`,
    );
  });
});
