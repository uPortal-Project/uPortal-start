import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import {
  Account,
  exportedAccount,
  importLocalAccount,
} from "../utils/local-account-utils";
import { ADDED, freshTabs, LAYOUT_API, layoutTabs } from "../utils/layout-api";
import { UserAdministrationPage } from "./pages/user-administration.page";

/*
 * The paths of User Administration that user-administration.spec.ts leaves
 * out: searching without a result, a user's details, becoming the user,
 * resetting the user's layout, the user's permissions, and a form of a new user
 * that isn't accepted (the user-manager Web Flow with its subflows). ADR 0012
 * in uPortal maps the tool to a server-rendered admin page.
 *
 * Each test imports the account it looks at.
 */
test.describe("User Administration: details", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;
  let account: Account;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    account = await importLocalAccount(admin, "details", "Dora", {
      department: "Playwright Department",
    });
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("says when a search finds nobody, and goes back", async ({ page }) => {
    const users = await UserAdministrationPage.open(page);
    const lookup = await users.lookUp();
    await lookup.search(`${account.username}-nobody`);
    await expect(lookup.noResults).toBeVisible();

    // The last name of the account is its user name, the first name isn't
    await lookup.search(account.username, "First Name");
    await expect(lookup.noResults).toBeVisible();
    await lookup.search(account.username, "Last Name");
    await expect(lookup.result(account.username)).toBeVisible();

    await lookup.cancel();
    await expect(users.findUser).toBeVisible();
  });

  test("shows the user's attributes and groups", async ({ page }) => {
    const users = await UserAdministrationPage.open(page);
    await users.find(account.username);
    await expect(users.heading(account.username)).toBeVisible();
    await expect(users.attribute("Department")).toContainText(
      "Playwright Department",
    );
    await expect(users.attribute("Email")).toContainText(
      `${account.username}@example.org`,
    );
    await expect(
      users.groups.filter({ hasText: "Authenticated Users" }),
    ).toHaveCount(1);
    await expect(
      users.groups.filter({ hasText: "Portal Administrators" }),
    ).toHaveCount(0);
  });

  test("signs the administrator in as the user, and back again", async ({
    page,
  }) => {
    const users = await UserAdministrationPage.open(page);
    await users.find(account.username);
    await users.impersonate("Default Profile");
    await expect(
      page.getByText(`You are swapped as ${account.displayName}`),
    ).toBeVisible();

    await page.goto(`${config.url}Logout`);
    await expect(
      page.getByText(`You are signed in as ${config.users.admin.displayName}`),
    ).toBeVisible();
  });

  test("resets the user's layout after asking", async ({
    page,
    playwright,
  }) => {
    const newSession = (): Promise<APIRequestContext> =>
      playwright.request.newContext();
    const user = await newSession();
    await loginViaApi(user, account);
    const [welcome] = await layoutTabs(user);
    expect(welcome.portlets).not.toContain(ADDED);
    const added = await user.post<unknown>(LAYOUT_API, {
      form: { action: "addPortlet", fname: ADDED, tabName: welcome.name },
      headers: await sessionCsrfHeaders(user),
    });
    expect(added.status()).toBe(200);
    await user.dispose();
    const [changed] = await freshTabs(newSession, account);
    expect(changed.portlets).toContain(ADDED);

    const users = await UserAdministrationPage.open(page);
    await users.find(account.username);
    await users.askToResetLayout();
    await expect(
      users.text(
        `Are you sure you want to reset the layout for ${account.username}?`,
      ),
    ).toBeVisible();
    await users.cancel();
    await expect(users.heading(account.username)).toBeVisible();
    const [kept] = await freshTabs(newSession, account);
    expect(kept.portlets).toContain(ADDED);

    await users.askToResetLayout();
    await users.resetLayout();
    await expect(
      users.text(`Layout for ${account.username} has been reset`),
    ).toBeVisible();
    await users.continue();
    await expect(users.heading(account.username)).toBeVisible();
    const [reset] = await freshTabs(newSession, account);
    expect(reset.portlets).toEqual(welcome.portlets);
  });

  test("lists the user's permissions, and who has one on the user", async ({
    page,
  }) => {
    const users = await UserAdministrationPage.open(page);
    await users.find(account.username);
    await users.viewPermissions();
    const assigned = await users.permissions(
      `Permissions assigned to ${account.username}`,
    );
    await expect(assigned.first()).toContainText("Inherited");

    const on = await users.permissions(`Permissions on ${account.username}`);
    // The quickstart lets every user who is signed in see the others
    await expect(on.filter({ hasText: "Authenticated Users" })).toContainText(
      /View user\s*\(?Inherited/,
    );
  });

  test("refuses passwords that differ, and Cancel stores nothing", async ({
    page,
  }) => {
    const username = `${account.username}-new`;
    const users = await UserAdministrationPage.open(page);
    await users.create();
    await users.field("Username").fill(username);
    await users.field("Password").fill("one-Passw0rd");
    await users.field("Confirm Password").fill("other-Passw0rd");
    await users.save();
    await expect(users.text("Passwords must match")).toBeVisible();
    await expect(users.field("Username")).toHaveValue(username);

    await users.cancel();
    await expect(users.findUser).toBeVisible();
    expect(await exportedAccount(admin, username)).not.toContain("<password>");
  });

  test("asks for a user name", async ({ page }) => {
    const users = await UserAdministrationPage.open(page);
    await users.create();
    // The second time shows that the first one stored no blank name
    for (let round = 0; round < 2; round++) {
      await users.save();
      await expect(users.text("Please enter a username")).toBeVisible();
      await expect(users.text("Username is already in use")).toHaveCount(0);
      await expect(users.heading("Create a User")).toBeVisible();
    }
  });
});
