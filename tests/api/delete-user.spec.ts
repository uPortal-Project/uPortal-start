import { APIRequestContext, expect, test } from "@playwright/test";
import { config } from "../general-config";
import { loginViaApi, sessionCsrfHeaders } from "../ux/utils/ux-general-utils";
import {
  grantUsersPermission,
  importLocalAccount,
  importNamedAccount,
  importXml,
  Account,
} from "../ux/utils/local-account-utils";

/*
 * DELETE /api/entity/user/{name} removes a user from the portal: the local
 * account, and what the portal keeps under the user's name (layout, permissions
 * and memberships in the portal's groups). A person who comes back under the same
 * name starts anew. No browser: these run in the database harness too.
 */
const GIVEN_NAME = "Lee";
const TAB = "Tab of the leaver";

async function deleteUser(
  request: APIRequestContext,
  username: string,
): Promise<number> {
  const response = await request.delete<unknown>(
    `${config.url}api/entity/user/${username}`,
    { headers: await sessionCsrfHeaders(request) },
  );
  return response.status();
}

async function welcomePage(request: APIRequestContext): Promise<string> {
  const response = await request.get<unknown>(
    `${config.url}f/welcome/normal/render.uP`,
  );
  expect(response.status()).toBe(200);
  return response.text();
}

async function addTab(request: APIRequestContext): Promise<number> {
  const response = await request.post<unknown>(`${config.url}api/layout`, {
    form: { action: "addTab", "widths[]": "100", tabName: TAB },
    headers: await sessionCsrfHeaders(request),
  });
  return response.status();
}

async function signInPage(
  request: APIRequestContext,
  { username, password }: Account,
): Promise<string> {
  const response = await request.get<unknown>(
    `${config.url}Login?userName=${username}&password=${password}`,
  );
  return response.text();
}

/** The groups of the signed-in user. */
async function groupsOf(request: APIRequestContext): Promise<string> {
  const response = await request.get<unknown>(`${config.url}api/groups`);
  return response.text();
}

test.describe("DELETE /api/entity/user", () => {
  let admin: APIRequestContext;
  let user: APIRequestContext;

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    user = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
  });

  test.afterEach(async () => {
    await admin.dispose();
    await user.dispose();
  });

  test("removes a user who comes back as a new one", async ({ playwright }) => {
    const leaver = await importLocalAccount(admin, "e2e-leaver", GIVEN_NAME);
    const { username } = leaver;
    const group = `E2E group of ${username}`;
    const groupXml = (members: string): string =>
      `<group script="classpath://org/jasig/portal/io/import-group_membership_v3-2.crn">
  <name>${group}</name>
  <entity-type>org.apereo.portal.security.IPerson</entity-type>
  <creator>system</creator>
  <description>For delete-user.spec.ts</description>
  <children>${members}</children>
</group>`;
    await importXml(
      admin,
      `${username}.group-membership.xml`,
      groupXml(`<literal>${username}</literal>`),
    );
    await grantUsersPermission(admin, username, "VIEW_USER", ["student"]);
    await loginViaApi(user, leaver);
    expect(await addTab(user)).toBe(200);
    expect(await welcomePage(user)).toContain(TAB);
    expect(await groupsOf(user)).toContain(group);

    expect(await deleteUser(admin, username)).toBe(204);

    const members = await admin.get<unknown>(
      `${config.url}api/entity/group-membership/${encodeURIComponent(group)}`,
    );
    expect(await members.text()).toContain(`<name>${group}</name>`);
    expect(await members.text()).toContain("<children/>");
    // The user's open session ends, and the browser gets the guest's page
    const page = await welcomePage(user);
    expect(page).toContain('id="portalCASLoginLink"');
    expect(page).not.toContain(leaver.displayName);
    expect(await groupsOf(user)).not.toContain(group);
    const refused = await playwright.request.newContext();
    expect(await signInPage(refused, leaver)).not.toContain(leaver.displayName);
    await refused.dispose();
    expect(await deleteUser(admin, username)).toBe(404);

    await importNamedAccount(admin, username, GIVEN_NAME);
    const returning = await playwright.request.newContext();
    await loginViaApi(returning, leaver);
    expect(await welcomePage(returning)).not.toContain(TAB);
    expect(await groupsOf(returning)).not.toContain(group);
    await returning.dispose();
    expect(await deleteUser(admin, username)).toBe(204);
  });

  test("refuses users that must stay", async () => {
    for (const [name, status] of [
      ["e2e-nobody", 404],
      [config.users.admin.username, 403],
      ["guest", 400],
      ["system", 400],
      // The owner of a layout fragment
      ["staff-lo", 400],
    ] as const) {
      expect(await deleteUser(admin, name), name).toBe(status);
    }
  });

  test("permission owners can't be deleted", async () => {
    const owner = `${config.url}api/entity/permission-owner/UP_USERS`;
    const response = await admin.delete<unknown>(owner, {
      headers: await sessionCsrfHeaders(admin),
    });
    expect(response.status()).toBe(400);
    const exported = await admin.get<unknown>(owner);
    expect(await exported.text()).toContain("<fname>UP_USERS</fname>");
  });

  test("needs the right to delete users", async () => {
    await loginViaApi(user, config.users.student);

    expect(await deleteUser(user, config.users.staff.username)).toBe(401);
  });
});
