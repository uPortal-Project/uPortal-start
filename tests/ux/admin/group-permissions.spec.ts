import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { importXml } from "../utils/local-account-utils";
import {
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../utils/published-portlets";
import { GroupsAdministrationPage } from "./pages/groups-administration.page";
import { PermissionsManagerPage } from "./pages/permissions-manager.page";
import { PortletAdministrationPage } from "./pages/portlet-administration.page";

/** Import a group without members. */
async function importGroup(admin: APIRequestContext): Promise<string> {
  const group = `E2E Readers ${Date.now()}-${test.info().workerIndex}`;
  await importXml(
    admin,
    "readers.group-membership.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<group script="classpath://org/jasig/portal/io/import-group_membership_v3-2.crn">
    <name>${group}</name>
    <entity-type>org.apereo.portal.security.IPerson</entity-type>
    <creator>system</creator>
    <description>Imported by the Playwright group-permissions spec</description>
    <children/>
</group>`,
  );
  return group;
}

/** The group as the principal of a permission, such as 12.local.9. */
async function principalOf(
  admin: APIRequestContext,
  group: string,
): Promise<string> {
  const response = await admin.get<{
    jsonEntityBeanList: { principalString: string }[];
  }>(`${config.url}api/entities.json`, {
    params: { q: group, "entityType[]": "group" },
  });
  expect(response.status()).toBe(200);
  const { jsonEntityBeanList } = await response.json();
  return jsonEntityBeanList[0].principalString;
}

/*
 * The permissions page of a group in Groups Administration lists what the group
 * was given.
 *
 * Each test imports a group without members, so what it may do changes nothing
 * for the users of other specs.
 */
test.describe("Groups Administration: permissions of a group", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;
  let group: string;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    group = await importGroup(admin);
    await loginViaUrl(page, config.users.admin);
  });

  /*
   * A group that is deleted leaves its permissions behind. Without this, each
   * run would add some that nobody can use, and an export of a permission set
   * fails for a group that is gone.
   */
  async function removePermissions(): Promise<void> {
    const principal = await principalOf(admin, group);
    const stored = await admin.get<{
      permissionsList: { owner: string; activity: string; target: string }[];
    }>(`${config.url}api/permissionAssignments`, { params: { principal } });
    expect(stored.status()).toBe(200);
    const { permissionsList } = await stored.json();
    for (const { owner, activity, target } of permissionsList) {
      const removed = await admin.post<unknown>(
        `${config.url}api/deletePermission`,
        {
          headers: await sessionCsrfHeaders(admin),
          form: { principal, owner, activity, target },
        },
      );
      expect(removed.status()).toBe(200);
    }
  }

  test.afterEach(async ({ page }) => {
    await removePermissions();
    const groups = await GroupsAdministrationPage.open(page);
    await groups.openGroup(group);
    await groups.deleteGroup();
    await admin.dispose();
  });

  test("shows a permission that the group was given, and edits it", async ({
    page,
  }) => {
    const permissions = await PermissionsManagerPage.open(page);
    await permissions.openPermission("Error Channel", "View");
    await permissions.addAssignment();
    await permissions.chooseTarget("Stack Trace");
    await permissions.choosePrincipal(group, group);
    await permissions.decide(group, "GRANT");

    const groups = await GroupsAdministrationPage.open(page);
    await groups.openGroup(group);
    await groups.viewPermissions();
    const row = groups.assigned(group);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Error Channel");
    await expect(row).toContainText("Stack Trace");
    await expect(row).toContainText("View");

    await groups.edit(row);
    const editor = PermissionsManagerPage.on(page, "groupsmanager");
    await expect(editor.decided(group)).toHaveText("Grant");
    await editor.decide(group, "INHERIT");

    const changed = await GroupsAdministrationPage.open(page);
    await changed.openGroup(group);
    await changed.viewPermissions();
    await expect(changed.assigned(group)).toHaveCount(0);
  });

  test("shows the key of a portlet that is gone", async ({ page }) => {
    const target = "PORTLET_ID.999999999";
    await importXml(
      admin,
      "readers.permission-set.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<permission-set script="classpath://org/jasig/portal/io/import-permission_set_v3-1.crn">
    <owner>UP_PORTLET_SUBSCRIBE</owner>
    <principal-type>org.apereo.portal.groups.IEntityGroup</principal-type>
    <principal><group>${group}</group></principal>
    <activity>BROWSE</activity>
    <target permission-type="GRANT"><literal>${target}</literal></target>
</permission-set>`,
    );
    const groups = await GroupsAdministrationPage.open(page);
    await groups.openGroup(group);
    await groups.viewPermissions();
    const row = groups.assigned(group);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(target);

    await groups.edit(row);
    const editor = PermissionsManagerPage.on(page, "groupsmanager");
    await expect(editor.decided(group)).toHaveText("Grant");
  });
});

/*
 * A group that is deleted leaves its permissions behind. The form of a portlet
 * leaves out a group that the portal can't find, and a save keeps its
 * permissions, because the portal can't always tell a deleted group from one
 * whose source, such as Grouper, is away.
 */
test.describe("Portlet Administration: a group that is gone", () => {
  test.describe.configure({ timeout: 90_000 });

  test("opens and saves a portlet that the group could use", async ({
    page,
    playwright,
  }) => {
    const admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    const group = await importGroup(admin);
    const principal = await principalOf(admin, group);
    const fname = uniqueFname("gone-group");
    await publishPortlet(admin, {
      ...TEXT_PORTLET,
      fname,
      title: fname,
      group,
    });
    await loginViaUrl(page, config.users.admin);
    const groups = await GroupsAdministrationPage.open(page);
    await groups.openGroup(group);
    await groups.deleteGroup();

    for (const description of ["Saved once", "Saved twice"]) {
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.edit(fname);
      await expect(portlets.text(group)).toHaveCount(0);
      await portlets.field("Portlet Description").fill(description);
      await portlets.save();
      await expect(portlets.success).toBeVisible();

      const stored = await admin.get<unknown>(
        `${config.url}admin/permissionsmanager/activity`,
        {
          params: {
            owner: "UP_PORTLET_SUBSCRIBE",
            activity: "SUBSCRIBE",
            q: principal,
          },
        },
      );
      expect(await stored.text()).toContain(`<td>${principal}</td>`);
    }

    // The portlet's permissions go with it
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.remove(fname);
    await admin.dispose();
  });
});
