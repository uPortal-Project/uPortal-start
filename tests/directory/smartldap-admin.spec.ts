/**
 * Licensed to Apereo under one or more contributor license agreements. See the NOTICE file
 * distributed with this work for additional information regarding copyright ownership. Apereo
 * licenses this file to you under the Apache License, Version 2.0 (the "License"); you may not use
 * this file except in compliance with the License. You may obtain a copy of the License at the
 * following location:
 *
 * <p>http://www.apache.org/licenses/LICENSE-2.0
 *
 * <p>Unless required by applicable law or agreed to in writing, software distributed under the
 * License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 * express or implied. See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../general-config";
import { EntityPickerPage } from "../ux/admin/pages/entity-picker.page";
import { GroupsAdministrationPage } from "../ux/admin/pages/groups-administration.page";
import { PermissionsManagerPage } from "../ux/admin/pages/permissions-manager.page";
import { PortletAdministrationPage } from "../ux/admin/pages/portlet-administration.page";
import { LAYOUT_JSON } from "../ux/utils/layout-api";
import {
  deletePortlet,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../ux/utils/published-portlets";
import {
  clickToNavigate,
  openPortlet,
  portletContent,
  selectCurrentEntity,
  selectEntityBySearch,
} from "../ux/utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";

/*
 * An administrator works with a SmartLDAP group in the admin pages: finds it, gives it a portlet and
 * a permission, and puts it into a group of the portal. The people of the group come from slapd:
 * ldapfaculty is in cn=chemists, and ldapstaff isn't.
 *
 * Needs openldap/control.mjs and a portal that configure.sh set up with a short LDAP_REFRESH, as the
 * live-change tests of smartldap-groups.spec.ts do.
 */
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.SLAPD_CONTROL_URL ?? "";
const CONTROL_REQUIRED = (process.env.SMARTLDAP_CONTROL_REQUIRED ?? "") !== "";
const CHEMISTS = "cn=chemists,ou=groups,dc=example,dc=edu";
const MEMBER = "ldapfaculty";
const OTHER = "ldapstaff";

test.skip(
  CONTROL === "" && !CONTROL_REQUIRED,
  "needs openldap/control.mjs (SLAPD_CONTROL_URL)",
);
test.describe.configure({ timeout: 120_000 });

let admin: APIRequestContext;

async function control(action: string): Promise<void> {
  const response = await admin.post<unknown>(`${CONTROL}${action}`);
  expect(response.status(), action).toBe(204);
}

test.beforeEach(async ({ page, playwright }) => {
  admin = await playwright.request.newContext();
  await control("start");
  await control("answers/pass");
  await control("member/remove");
  await loginViaApi(admin, config.users.admin);
  await loginViaUrl(page, config.users.admin);
});

test.afterEach(async () => {
  await control("start");
  await admin.dispose();
});

/** Who is signed in, and the status of the portlet's content for them. A guest gets 403 too. */
async function portletStatus(
  request: APIRequestContext,
  person: string,
  fname: string,
): Promise<string> {
  await request.get<unknown>(`${config.url}Logout`);
  await request.get<unknown>(
    `${config.url}Login?userName=${person}&password=${person}`,
  );
  const layout = await request.get<{ user: string }>(LAYOUT_JSON);
  const { user } = await layout.json();
  const response = await request.get<unknown>(
    `${config.url}api/v4-3/portlet/${fname}.html`,
  );
  return `${user}: ${response.status()}`;
}

async function expectOnlyMembersGet(
  request: APIRequestContext,
  fname: string,
): Promise<void> {
  await expect
    .poll(async () => portletStatus(request, MEMBER, fname), {
      message: "a member gets the portlet",
      timeout: 30_000,
    })
    .toBe(`${MEMBER}: 200`);
  expect(
    await portletStatus(request, OTHER, fname),
    "nobody else gets the portlet",
  ).toBe(`${OTHER}: 403`);
}

/** A portlet for administrators only. */
async function newPortlet(prefix: string): Promise<string> {
  const fname = uniqueFname(prefix);
  await publishPortlet(admin, { ...TEXT_PORTLET, fname, title: fname });
  return fname;
}

/** Add a group to those that get the portlet, in Portlet Administration. */
async function giveTo(
  page: Page,
  fname: string,
  search: string,
  name: string,
): Promise<void> {
  const portlets = await PortletAdministrationPage.open(page);
  await portlets.edit(fname);
  const picker = await portlets.editPrincipals();
  await selectEntityBySearch(
    portletContent(page, "portlet-admin"),
    search,
    name,
  );
  await picker.leave("Save");
  await portlets.save();
  await expect(portlets.success).toBeVisible();
}

test("Groups Administration finds the group and doesn't offer to change it", async ({
  page,
}) => {
  for (const search of ["chemists", CHEMISTS]) {
    const groups = await GroupsAdministrationPage.open(page);
    const picker = await groups.pickGroup();
    await picker.search(search);
    await expect(picker.result(CHEMISTS), `search: ${search}`).toBeVisible();
  }
  const content = portletContent(page, "groupsmanager");
  await selectEntityBySearch(content, "chemists", CHEMISTS);
  await clickToNavigate(
    page,
    content.getByRole("button", { name: "Next", exact: true }),
  );
  await expect(content.getByRole("heading", { name: CHEMISTS })).toBeVisible();
  await expect(content).toContainText("chemists (from the directory)");
  await expect(content.getByRole("link")).toHaveText(
    ["View Permissions", "Done"],
    { useInnerText: true },
  );
  for (const form of ["details", "members", "delete"]) {
    const response = await page.request.get<unknown>(
      `${config.url}admin/groupsmanager/group/${form}`,
      { params: { key: `smartldap.${CHEMISTS}` } },
    );
    expect(response.status(), `the form ${form}`).toBe(403);
  }
});

test("a portlet for the group reaches its members only", async ({
  page,
  request,
}) => {
  const fname = await newPortlet("ldap-group");
  try {
    expect(await portletStatus(request, MEMBER, fname)).toBe(`${MEMBER}: 403`);
    await giveTo(page, fname, "chemists", CHEMISTS);
    await expectOnlyMembersGet(request, fname);
  } finally {
    await deletePortlet(admin, fname);
  }
});

test("a portal group with the LDAP group in it gives a portlet to its members", async ({
  page,
  request,
}) => {
  const group = `E2E LDAP ${Date.now()}`;
  const fname = await newPortlet("ldap-nested");
  const content = await openPortlet(page, "groupsmanager");
  const press = async (role: "button" | "link", name: string): Promise<void> =>
    clickToNavigate(page, content.getByRole(role, { name, exact: true }));
  await press("link", "Groups of People");
  await selectCurrentEntity(content, "Everyone");
  await press("button", "Next");
  await press("link", "Create Member Group");
  await content.getByLabel("Name:").fill(group);
  await content.getByLabel("Description:").fill("Has a SmartLDAP group in it");
  await press("button", "Next");
  await selectEntityBySearch(content, "chemists", CHEMISTS);
  await press("button", "Next");
  await expect(content.locator(".group-member")).toContainText(CHEMISTS);
  await press("button", "Save");
  try {
    await giveTo(page, fname, group, group);
    await expectOnlyMembersGet(request, fname);
  } finally {
    try {
      const groups = await GroupsAdministrationPage.open(page);
      await groups.openGroup(group);
      await groups.deleteGroup();
    } finally {
      await deletePortlet(admin, fname);
    }
  }
});

test("a permission for the group shows on its page and for its members", async ({
  page,
}) => {
  const decide = async (decision: "GRANT" | "INHERIT"): Promise<void> => {
    const permissions = await PermissionsManagerPage.open(page);
    await permissions.openPermission("Users", "Impersonate users");
    await permissions.addAssignment();
    await permissions.chooseTarget("Faculty");
    if ((await permissions.decision(CHEMISTS).count()) === 0) {
      await permissions.choosePrincipal("chemists", CHEMISTS);
    }
    await permissions.decide(CHEMISTS, decision);
  };
  const onGroupPage = async (): Promise<GroupsAdministrationPage> => {
    const groups = await GroupsAdministrationPage.open(page);
    const picker: EntityPickerPage = await groups.pickGroup();
    await selectEntityBySearch(
      portletContent(page, "groupsmanager"),
      "chemists",
      CHEMISTS,
    );
    await picker.leave("Next");
    await groups.viewPermissions();
    return groups;
  };

  await decide("GRANT");
  try {
    const groups = await onGroupPage();
    const row = groups
      .assigned(CHEMISTS)
      .filter({ hasText: "Impersonate users" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Faculty");
    const permissions = await PermissionsManagerPage.open(page);
    await permissions.lookUp(MEMBER, "Fran Faculty", "Impersonate users");
    await expect(permissions.assignment("Impersonate users")).toContainText(
      "(Inherited)",
    );
  } finally {
    await decide("INHERIT");
  }
  const groups = await onGroupPage();
  await expect(
    groups.assigned(CHEMISTS).filter({ hasText: "Impersonate users" }),
  ).toHaveCount(0);
});
