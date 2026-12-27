import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import {
  Account,
  exportedAccount,
  grantPortlet,
  grantUsersPermission,
  importLocalAccount,
  importXml,
} from "../utils/local-account-utils";
import { UserAdministrationPage } from "./pages/user-administration.page";

/*
 * More of what the admin page of User Administration does: the rules for a new
 * user name, any Unicode text, what it says before a deletion, use without
 * JavaScript, and the permission of each step. user-administration.spec.ts and
 * user-details.spec.ts describe finding, creating and changing users.
 */

const PAGE = `${config.url}admin/user-administration`;

const userUrl = (step: string, username: string): string =>
  `${PAGE}/user${step}?${new URLSearchParams({ username }).toString()}`;

test.describe("User Administration as an admin page", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;
  let account: Account;

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    account = await importLocalAccount(admin, "userpage", "Pia");
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("the portlet's addresses lead to the page", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    for (const path of [
      "p/user-administration",
      "p/user-administration/max/render.uP?pP_execution=e1s1&pP__eventId=createUser",
    ]) {
      await page.goto(`${config.url}${path}`);
      await expect(page).toHaveURL(PAGE);
    }
  });

  test("a new user needs a name that is new to the portal", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const users = await UserAdministrationPage.open(page);
    await users.create();
    const missing = "Please enter a username";
    const space = "A username can't start or end with a space.";
    for (const [name, message] of [
      ["", missing],
      [" ", missing],
      ["\u00A0", missing],
      [` ${account.username}-b`, space],
      [`${account.username}-b\u00A0`, space],
      ["guest", "This name is reserved."],
      ["Guest", "This name is reserved."],
      [account.username, "Username is already in use"],
      [
        account.username.toUpperCase(),
        // MariaDB, MySQL and SQL Server find the account itself by this name
        /Another account has this name with other upper and lower case letters\.|Username is already in use/,
      ],
      ["System", "This name is reserved."],
      ["\u200B", missing],
      ["guest\u200B", "A username can't have an invisible character."],
    ] satisfies [string, string | RegExp][]) {
      await users.field("Username").fill(name);
      await users.save();
      await expect(users.text(message)).toBeVisible();
      await expect(users.field("Username")).toBeFocused();
    }
  });

  test("the name of a deleted user can stay taken", async ({
    page,
    playwright,
  }) => {
    // One has signed in, and the others have a permission or a membership
    const signedIn = account;
    const user = await playwright.request.newContext();
    await loginViaApi(user, signedIn);
    await user.dispose();
    const permitted = `${account.username}-p`;
    await grantUsersPermission(admin, permitted, "VIEW_USER", ["student"]);
    const member = `${account.username}-m`;
    await importXml(
      admin,
      `${member}.group_membership.xml`,
      `<?xml version="1.0" encoding="UTF-8"?>
<group script="classpath://org/jasig/portal/io/import-group_membership_v3-2.crn">
  <name>Group of ${member}</name>
  <entity-type>org.apereo.portal.security.IPerson</entity-type>
  <creator>system</creator>
  <description>For a spec</description>
  <children><literal>${member}</literal></children>
</group>`,
    );

    await loginViaUrl(page, config.users.admin);
    const users = await UserAdministrationPage.open(page);
    await page.goto(userUrl("/delete", signedIn.username));
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(users.text("was deleted")).toBeVisible();

    await users.create();
    for (const [name, message] of [
      [signedIn.username, "The portal already knows a person with this name."],
      [permitted, "Username is already in use"],
      [member, "Username is already in use"],
    ]) {
      await users.field("Username").fill(name);
      await users.save();
      await expect(users.text(message)).toBeVisible();
    }
  });

  test("requests for one name at the same time make one account", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    await UserAdministrationPage.open(page);
    await page.goto(`${PAGE}/new`);
    const _csrf = await page
      .locator(".up-admin-page input[name=_csrf]")
      .inputValue();
    const username = `${account.username}-twice`;
    const answers = await Promise.all(
      Array.from({ length: 6 }, async (_, index) => {
        const response = await page.request.post<unknown>(`${PAGE}/new`, {
          form: {
            _csrf,
            username: index % 2 === 0 ? username : username.toUpperCase(),
          },
          maxRedirects: 0,
        });
        if (response.status() === 302) return "created";
        const html = await response.text();
        return /Username is already in use|Another account has this name/.test(
          html,
        )
          ? "taken"
          : `status ${response.status()}`;
      }),
    );
    expect(answers.filter((answer) => answer === "created")).toHaveLength(1);
    expect(answers.filter((answer) => answer === "taken")).toHaveLength(5);
  });

  test("says before a deletion what stays", async ({ page }) => {
    await grantUsersPermission(admin, account.username, "VIEW_USER", [
      "student",
      "staff",
    ]);
    await loginViaUrl(page, config.users.admin);
    const users = await UserAdministrationPage.open(page);
    await page.goto(userUrl("/delete", account.username));
    await expect(users.text("Permissions of the user: 2")).toBeVisible();
    await expect(
      users.text("Memberships in groups of the portal: 0"),
    ).toBeVisible();

    // The quickstart's student is a stored member of Students
    await page.goto(userUrl("/delete", config.users.student.username));
    await expect(
      users.text("Memberships in groups of the portal: 1"),
    ).toBeVisible();
    await page.locator('.up-admin-page a[href*="/p/groupsmanager"]').click();
    await expect(page).toHaveURL(/groupsmanager/);
  });

  test("nobody deletes their own account", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    await UserAdministrationPage.open(page);
    const { username } = config.users.admin;
    await page.goto(userUrl("", username));
    const content = page.locator(".up-admin-page");
    await expect(
      content.getByRole("link", { name: "Edit", exact: true }),
    ).toBeVisible();
    await expect(
      content.getByRole("link", { name: "Delete", exact: true }),
    ).toHaveCount(0);
    const response = await page.goto(userUrl("/delete", username));
    expect(response?.status()).toBe(403);
  });

  test("keeps any Unicode text", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const username = `Zoë 李 ${account.username}`;
    const department = "Bibliothèque Ñandú 図書館 😀 <b>&amp;";
    const users = await UserAdministrationPage.open(page);
    await users.create();
    await users.field("Username").fill(username);
    await users.field("Department").fill(department);
    await users.save();
    await expect(
      users.text(`The account ${username} was created.`),
    ).toBeVisible();

    const stored = await exportedAccount(admin, encodeURIComponent(username));
    expect(stored).toContain("Bibliothèque Ñandú 図書館 😀 &lt;b&gt;&amp;amp;");

    // An account that the directory knows already opens after a change
    await page.goto(userUrl("/edit", account.username));
    await users.field("Department").fill(department);
    await users.save();
    await expect(users.heading(account.username)).toBeVisible();
    await page.goto(userUrl("/edit", account.username));
    await expect(users.field("Department")).toHaveValue(department);
  });

  test("answers 404 for an unknown user", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const response = await page.goto(userUrl("", `${account.username}-x`));
    expect(response?.status()).toBe(404);
  });

  test("a user who may only open the page can only look", async ({ page }) => {
    const helper = await importLocalAccount(admin, "userhelp", "Hedy");
    await grantPortlet(admin, helper.username, "user-administration");
    await loginViaUrl(page, helper);
    const users = await UserAdministrationPage.open(page);
    await users.find(account.username);
    await expect(users.heading(account.username)).toBeVisible();
    await expect(users.actions).toHaveCount(0);

    // Requests that the page doesn't offer to this user
    const before = await exportedAccount(admin, account.username);
    await page.goto(`${PAGE}/new`);
    const token = await page
      .locator(".up-admin-page input[name=_csrf]")
      .inputValue();
    for (const step of ["/edit", "/delete", "/layout", "/permissions"]) {
      const response = await page.request.get<unknown>(
        userUrl(step, account.username),
      );
      expect(response.status(), `GET ${step}`).toBe(403);
    }
    for (const step of ["/edit", "/delete", "/layout", "/impersonate"]) {
      const response = await page.request.post<unknown>(
        userUrl(step, account.username),
        { form: { _csrf: token } },
      );
      expect(response.status(), `POST ${step}`).toBe(403);
    }
    const username = `${helper.username}-new`;
    const response = await page.request.post<unknown>(`${PAGE}/new`, {
      form: { _csrf: token, username },
    });
    expect(response.status()).toBe(403);
    expect(await exportedAccount(admin, account.username)).toEqual(before);
  });

  test("offers the attributes that the user may edit", async ({ page }) => {
    const helper = await importLocalAccount(admin, "useredit", "Edda");
    await grantPortlet(admin, helper.username, "user-administration");
    await grantUsersPermission(admin, helper.username, "EDIT_USER", [
      account.username,
    ]);
    await grantUsersPermission(admin, helper.username, "EDIT_USER_ATTRIBUTE", [
      "department",
    ]);
    await loginViaUrl(page, helper);
    const users = await UserAdministrationPage.open(page);
    await page.goto(userUrl("/edit", account.username));
    await expect(users.field("Department")).toBeVisible();
    await expect(users.field("Email")).toHaveCount(0);

    const token = await page
      .locator(".up-admin-page input[name=_csrf]")
      .inputValue();
    const response = await page.request.post<unknown>(
      userUrl("/edit", account.username),
      { form: { _csrf: token, "attribute.mail": "changed@example.org" } },
    );
    expect(response.status()).toBe(403);
    expect(await exportedAccount(admin, account.username)).toContain(
      `${account.username}@example.org`,
    );
  });

  test("a new password works for the next sign-in", async ({
    page,
    playwright,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const users = await UserAdministrationPage.open(page);
    await page.goto(userUrl("/edit", account.username));
    const password = `Pw-${Date.now()}`;
    await users.field("Password").fill(password);
    await users.field("Confirm Password").fill(password);
    await users.save();
    await expect(users.heading(account.username)).toBeVisible();
    const user = await playwright.request.newContext();
    await loginViaApi(user, { ...account, password });
    await user.dispose();
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("finds, changes and deletes a user", async ({ page }) => {
      const { username, password } = config.users.admin;
      await page.goto(
        `${config.url}Login?userName=${username}&password=${password}`,
      );
      await page.goto(`${PAGE}/find`);
      const content = page.locator(".up-admin-page");
      const button = (name: string) =>
        content.getByRole("button", { name, exact: true });
      const link = (name: string) =>
        content.getByRole("link", { name, exact: true });
      await content.getByRole("searchbox").fill(account.username);
      await button("Search").click();
      await link(account.displayName).click();
      await link("Edit").click();
      await content.getByLabel("Department").fill("Archive");
      await button("Save").click();
      await expect(content.getByRole("status")).toContainText("was saved");
      expect(await exportedAccount(admin, account.username)).toContain(
        "<value>Archive</value>",
      );
      await link("Delete").click();
      await button("Remove").click();
      await expect(content.getByRole("status")).toContainText(
        `The account ${account.username} was deleted.`,
      );
      expect(await exportedAccount(admin, account.username)).not.toContain(
        "<password>",
      );
    });
  });
});
