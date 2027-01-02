import {
  APIRequestContext,
  expect,
  Locator,
  Page,
  test,
} from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { clickToNavigate, openPortlet } from "../utils/ux-admin-utils";
import {
  Account,
  exportedAccount,
  grantPermission,
  grantPortlet,
  grantUsersPermission,
  importLocalAccount,
} from "../utils/local-account-utils";
import { UserAdministrationPage } from "./pages/user-administration.page";

/*
 * What needs a browser of the removal of a user: the Delete page of the
 * Import/Export portlet, and administrators who act as someone else.
 * tests/api/delete-user.spec.ts has the rest.
 */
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

async function openDeletePage(page: Page): Promise<Locator> {
  const content = await openPortlet(page, "ImportExportPortlet");
  await clickToNavigate(page, content.getByRole("link", { name: "Delete" }));
  return content;
}

/** Asks the page to delete a user, and answers its question. */
async function askToDelete(
  page: Page,
  content: Locator,
  username: string,
  answer: "accept" | "dismiss",
): Promise<void> {
  await content.getByLabel("Type:").selectOption("user");
  await content.getByLabel("id:").fill(username);
  const [dialog] = await Promise.all([
    page.waitForEvent("dialog").then(async (question) => {
      await question[answer]();
      return question;
    }),
    content.getByRole("button", { name: "Delete" }).click(),
  ]);
  expect(dialog.message()).toContain(`user ${username}`);
}

/** An account that may act as the user and delete users. */
async function importHelper(
  admin: APIRequestContext,
  username: string,
): Promise<Account> {
  const helper = await importLocalAccount(admin, "e2e-helper", "Hal");
  for (const activity of ["IMPERSONATE", "VIEW_USER"]) {
    await grantUsersPermission(admin, helper.username, activity, [username]);
  }
  await grantPermission(admin, helper.username, "UP_SYSTEM", "DELETE_ENTITY", [
    "user",
  ]);
  await grantPortlet(admin, helper.username, "user-administration");
  return helper;
}

async function impersonate(page: Page, username: string): Promise<void> {
  const users = await UserAdministrationPage.open(page);
  await users.find(username);
  await users.impersonate("Default Profile");
}

test.describe("Removal of a user", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("the Delete page asks first and shows the answer", async ({ page }) => {
    const { username } = await importLocalAccount(admin, "e2e-leaver", "Lee");
    await loginViaUrl(page, config.users.admin);
    const content = await openDeletePage(page);
    const result = content.getByRole("status");

    await askToDelete(page, content, username, "dismiss");
    await expect(result).toBeEmpty();
    expect(await exportedAccount(admin, username)).toContain("<password>");

    await askToDelete(page, content, username, "accept");
    await expect(result).toHaveText(`user ${username}: Deleted.`);

    for (const [name, answer] of [
      [username, "It doesn't exist."],
      ["admin", "Not deleted. You can't delete your own user"],
      ["staff-lo", "Not deleted. The user staff-lo owns the fragment"],
    ] as const) {
      await askToDelete(page, content, name, "accept");
      await expect(result).toContainText(`user ${name}: ${answer}`);
    }
  });

  test("ends the session of a user who acts as someone else", async ({
    page,
  }) => {
    const other = await importLocalAccount(admin, "e2e-other", "Olga");
    const helper = await importHelper(admin, other.username);
    await loginViaUrl(page, helper);
    await impersonate(page, other.username);
    await expect(page.locator("body")).toContainText(other.displayName);

    expect(await deleteUser(admin, helper.username)).toBe(204);

    await page.goto(config.url);
    await expect(page.locator("#portalCASLoginLink")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(other.displayName);
  });

  test("users can't delete their own account while they act as someone else", async ({
    page,
  }) => {
    const other = await importLocalAccount(admin, "e2e-other", "Olga");
    const helper = await importHelper(admin, other.username);
    await grantPermission(admin, other.username, "UP_SYSTEM", "DELETE_ENTITY", [
      "user",
    ]);
    await loginViaUrl(page, helper);
    await impersonate(page, other.username);

    for (const { username } of [helper, other]) {
      expect(await deleteUser(page.request, username)).toBe(403);
    }
  });
});
