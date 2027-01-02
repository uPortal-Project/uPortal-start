import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { openPortlet } from "../utils/ux-admin-utils";
import {
  deletePortlet,
  exportedPortlet,
  FIXED_TEXT,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../utils/published-portlets";
import { PortletAdministrationPage } from "./pages/portlet-administration.page";

/*
 * The paths of Portlet Administration that portlet-manager.spec.ts leaves out:
 * editing a published portlet, its lifecycle states, a form that isn't
 * accepted, the way to the portlet's own configuration, and Cancel. The tool
 * was the portlet-manager Web Flow with the edit-portlet subflow, and is an
 * admin page now (ADR 0012 in uPortal). This spec passes on both.
 *
 * Each test publishes the portlet it edits, one with a fixed text or a SQL Query.
 */
test.describe("Portlet Administration: editing", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;
  let fname: string;
  let title: string;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("edit");
    title = `Title of ${fname}`;
    await publishPortlet(admin, { fname, title, ...TEXT_PORTLET });
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("changes a published portlet", async ({ page }) => {
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await expect(portlets.field("Portlet Title")).toHaveValue(title);
    await expect(portlets.field("Portlet Functional Name")).toHaveValue(fname);
    await expect(portlets.state("Published")).toBeChecked();

    await portlets.field("Portlet Description").fill("Changed description");
    await portlets.save();
    // The registry comes back without a message
    await expect(portlets.registry).toBeVisible();
    const stored = await exportedPortlet(admin, fname);
    expect(stored).toContain("<desc>Changed description</desc>");
    // The rest of the definition is as it was
    expect(stored).toContain(`<title>${title}</title>`);
    expect(stored).toContain("<category>Development</category>");
    expect(stored).toContain("<group>Portal Administrators</group>");
  });

  test("stores nothing after Cancel", async ({ page }) => {
    const before = await exportedPortlet(admin, fname);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.field("Portlet Description").fill("Changed description");
    await portlets.cancel();
    await expect(portlets.registry).toBeVisible();
    expect(await exportedPortlet(admin, fname)).toEqual(before);
  });

  test("asks for a title and a name", async ({ page }) => {
    const before = await exportedPortlet(admin, fname);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.field("Portlet Title").fill("");
    await portlets.field("Portlet Name").fill("");
    await portlets.save();
    await expect(portlets.text("Please enter a title")).toBeVisible();
    await expect(portlets.text("Please enter a name")).toBeVisible();
    expect(await exportedPortlet(admin, fname)).toEqual(before);
  });

  test("takes a portlet out of service and back", async ({ page }) => {
    let portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.state("Maintenance").check();
    await portlets.save();

    portlets = await PortletAdministrationPage.open(page);
    await portlets.search(title);
    await expect(portlets.portlet(title)).toContainText(/maintenance/i);
    let content = await openPortlet(page, fname);
    await expect(content).toContainText("Out of Service");
    await expect(content).not.toContainText(FIXED_TEXT);

    portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await expect(portlets.state("Maintenance")).toBeChecked();
    await portlets.state("Published").check();
    await portlets.save();
    content = await openPortlet(page, fname);
    await expect(content).toContainText(FIXED_TEXT);
  });

  test("goes on to the portlet's own configuration", async ({ page }) => {
    // Only a portlet with a config mode offers it
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "SqlQuery",
      preferences: { sql: "select user_name from up_person_dir" },
    });
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.saveAndConfigure();
    await expect(
      portlets
        .configuration(fname)
        .getByText("SQL Query Portlet Configuration"),
    ).toBeVisible();
  });

  test("removes nothing after Cancel", async ({ page }) => {
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.askToRemove(title);
    await expect(
      portlets.text(`Remove Portlet ${title}`).first(),
    ).toBeVisible();
    await portlets.cancel();
    expect(await exportedPortlet(admin, fname)).toContain(
      `<title>${title}</title>`,
    );
  });
});
