import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { defect } from "../utils/known-defect";
import {
  deletePortlet,
  exportedPortlet,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../utils/published-portlets";
import { isAdminPage } from "../utils/ux-admin-utils";
import { GroupsAdministrationPage } from "./pages/groups-administration.page";
import { PortletAdministrationPage } from "./pages/portlet-administration.page";

/*
 * The picker of people, groups and categories that Groups, Permissions and
 * Portlet Administration share: the entity-selector Web Flow in a portlet, and
 * entity-selector/selector.html in an admin page. The specs of
 * these tools use it to pick one entry. This one adds taking an entry out,
 * browsing, a search without a result, Back and Cancel.
 *
 * The changes are to a portlet that the test publishes. In Groups
 * Administration the tests only pick, and store nothing.
 */
test.describe("Entity picker", () => {
  test.describe.configure({ timeout: 90_000 });

  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
  });

  test.describe("with several choices", () => {
    let admin: APIRequestContext;
    let fname: string;
    let title: string;

    test.beforeEach(async ({ playwright }) => {
      admin = await playwright.request.newContext();
      await loginViaApi(admin, config.users.admin);
      fname = uniqueFname("pick");
      title = `Title of ${fname}`;
      await publishPortlet(admin, { fname, title, ...TEXT_PORTLET });
    });

    test.afterEach(async () => {
      await deletePortlet(admin, fname);
      await admin.dispose();
    });

    test("starts with the stored choice, and stores the changed one", async ({
      page,
    }) => {
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.edit(title);
      const picker = await portlets.editPrincipals();
      await expect(picker.selections).toHaveText(["Portal Administrators"]);

      await picker.addMember("Faculty");
      await picker.removeMember("Faculty");
      await expect(picker.selections).toHaveText(["Portal Administrators"]);
      // A click on a name in the list of choices takes it out too
      await picker.addMember("Faculty");
      await picker.takeOut("Faculty");
      await expect(picker.selections).toHaveText(["Portal Administrators"]);

      await picker.addMember("Staff");
      await expect(picker.selections).toHaveText([
        "Portal Administrators",
        "Staff",
      ]);
      await picker.leave("Save");
      await portlets.save();
      await expect(portlets.registry).toBeVisible();
      const stored = await exportedPortlet(admin, fname);
      expect(stored).toContain("<group>Portal Administrators</group>");
      expect(stored).toContain("<group>Staff</group>");
      expect(stored).not.toContain("<group>Faculty</group>");
    });

    test("takes out a choice that was stored", async ({ page }) => {
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.edit(title);
      const picker = await portlets.editPrincipals();
      await expect(picker.selections).toHaveText(["Portal Administrators"]);
      await picker.takeOut("Portal Administrators");
      await expect(
        picker.selections,
        defect("Entity picker", "expect the stored choice to be gone"),
      ).toHaveText(isAdminPage(page) ? [] : ["Portal Administrators"]);
    });

    test("stores another category", async ({ page }) => {
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.edit(title);
      const picker = await portlets.editCategories();
      await expect(picker.selections).toHaveText(["Development"]);
      await picker.removeMember("Development");
      await picker.addMember("Library");
      await expect(picker.selections).toHaveText(["Library"]);
      await picker.leave("Save");
      await portlets.save();
      await expect(portlets.registry).toBeVisible();
      const stored = await exportedPortlet(admin, fname);
      expect(stored).toContain("<category>Library</category>");
      expect(stored).not.toContain("<category>Development</category>");
    });

    test("keeps the stored choice after Cancel", async ({ page }) => {
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.edit(title);
      const picker = await portlets.editPrincipals();
      await expect(picker.selections).toHaveText(["Portal Administrators"]);
      await picker.addMember("Staff");
      await picker.leave("Cancel");
      // The form comes back, and saving it changes no group
      await expect(portlets.field("Portlet Title")).toHaveValue(title);
      await portlets.save();
      await expect(portlets.registry).toBeVisible();
      const stored = await exportedPortlet(admin, fname);
      expect(stored).toContain("<group>Portal Administrators</group>");
      expect(stored).not.toContain("<group>Staff</group>");
    });
  });

  test("browses into a group and searches by name", async ({ page }) => {
    const groups = await GroupsAdministrationPage.open(page);
    const picker = await groups.pickGroup();
    await expect(picker.member("Portal System")).toBeVisible();
    await expect(picker.member("Portal Administrators")).toHaveCount(0);
    await picker.browse("Portal System");
    await expect(picker.member("Portal Administrators")).toBeVisible();

    await picker.search("no-such-group");
    await expect(picker.noResults).toBeVisible();
    await picker.search("Facul");
    await expect(picker.result("Faculty")).toBeVisible();
  });

  test("goes back without a choice", async ({ page }) => {
    const groups = await GroupsAdministrationPage.open(page);
    for (const button of ["Back", "Cancel"]) {
      const picker = await groups.pickGroup();
      await picker.addMember("Staff");
      await picker.leave(button);
      await expect(groups.people, button).toBeVisible();
    }
  });

  test("takes one group where one is asked for", async ({ page }) => {
    const groups = await GroupsAdministrationPage.open(page);
    const picker = await groups.pickGroup();
    await expect(picker.nothingSelected).toBeVisible();
    await picker.addMember("Staff");
    await expect(picker.selections).toHaveText(["Staff"]);
    await picker.addMember("Faculty");
    await expect(picker.selections).toHaveText(["Faculty"]);
  });

  test("asks for a choice when no group was chosen", async ({ page }) => {
    const groups = await GroupsAdministrationPage.open(page);
    const picker = await groups.pickGroup();
    await picker.leave("Next");
    await expect(groups.message).toContainText("Choose one first");
    await expect(picker.nothingSelected).toBeVisible();
  });
});
