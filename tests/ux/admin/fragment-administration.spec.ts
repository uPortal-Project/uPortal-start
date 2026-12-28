import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  expectSignedOut,
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import {
  Account,
  grantPortlet,
  grantUsersPermission,
  importLocalAccount,
} from "../utils/local-account-utils";
import { clickToLoad, portletContent } from "../utils/ux-admin-utils";
import {
  FragmentAdministrationPage,
  FragmentBanner,
} from "./pages/fragment-administration.page";

/*
 * What Fragment Administration and Exit Fragment Administration do. The spec
 * passed on the two portlets (Web Flows) before uPortal made them admin pages.
 *
 * The list offers the fragments whose owner the user may impersonate (the
 * IMPERSONATE activity of UP_USERS). Choosing one signs the user in as the
 * fragment's owner, whose pages carry a banner with an Exit button. Exit
 * signs the user in as before.
 *
 * What the pages do besides: "Go" without a choice asks for one. A fragment
 * that the list doesn't offer gets the same answer. Exit does nothing for
 * somebody who never entered.
 *
 * Each test imports its own account, which may impersonate the owners of the
 * Tenant Admin and Admin fragments. Only the owner of Tenant Admin is ever
 * signed in: no user of another spec sees that fragment. Nothing changes its
 * layout.
 */
const TENANT_ADMIN = { name: "Tenant Admin", owner: "tenant-admin-lo" };
const ADMIN = { name: "Admin", owner: "admin-lo" };
const NOT_ALLOWED = { name: "Staff", owner: "staff-lo" };

const EXIT = `${config.url}admin/fragment-admin-exit`;

async function expectSignedInAs(page: Page, account: Account): Promise<void> {
  await expect(
    page.getByText(`You are signed in as ${account.displayName}`),
  ).toBeVisible();
}

test.describe("Fragment Administration", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let account: Account;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    account = await importLocalAccount(admin, "fragments", "Frida");
    await grantPortlet(admin, account.username, "fragment-admin");
    await grantUsersPermission(admin, account.username, "IMPERSONATE", [
      TENANT_ADMIN.owner,
      ADMIN.owner,
    ]);
    await loginViaUrl(page, account);
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("offers only the fragments whose owner the user may impersonate", async ({
    page,
  }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    // Nothing is chosen yet
    await expect(fragments.fragments).toHaveValue("");
    expect(await fragments.fragmentNames()).toEqual([
      ADMIN.name,
      TENANT_ADMIN.name,
    ]);
  });

  test("offers an administrator every fragment", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginViaUrl(page, config.users.admin);
    const fragments = await FragmentAdministrationPage.open(page);
    expect(await fragments.fragmentNames()).toEqual(
      expect.arrayContaining([
        "Academics",
        ADMIN.name,
        "All",
        "Authenticated",
        "Campus",
        "Developer",
        "Guests",
        "Non-Tenants",
        NOT_ALLOWED.name,
        TENANT_ADMIN.name,
        "Welcome",
      ]),
    );
    await context.close();
  });

  test("signs the user in as the fragment's owner, and Exit back again", async ({
    page,
  }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.edit(TENANT_ADMIN.name);

    const banner = new FragmentBanner(page);
    await expect(banner.editingAs(TENANT_ADMIN.owner)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Tenant Tools" }),
    ).toBeVisible();

    await banner.exit();
    await expectSignedInAs(page, account);
    await expect(banner.exitButton).toHaveCount(0);
    // The user's permissions are the ones from before
    const again = await FragmentAdministrationPage.open(page);
    expect(await again.fragmentNames()).toEqual([
      ADMIN.name,
      TENANT_ADMIN.name,
    ]);
  });

  test("refuses a fragment that the list doesn't offer", async ({ page }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.editUnlisted(NOT_ALLOWED.owner);

    await expect(fragments.refusal).toBeVisible();
    await expectSignedInAs(page, account);
    await expect(new FragmentBanner(page).exitButton).toHaveCount(0);
  });

  test("asks for a fragment when nothing was chosen", async ({
    page,
    browser,
  }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.go();
    await expect(fragments.refusal).toBeVisible();
    await expect(fragments.fragments).toBeFocused();
    await expectSignedInAs(page, account);

    // Somebody who may impersonate everyone, also a user called NONE
    const context = await browser.newContext();
    const adminPage = await context.newPage();
    await loginViaUrl(adminPage, config.users.admin);
    const all = await FragmentAdministrationPage.open(adminPage);
    await all.go();
    await expect(all.refusal).toBeVisible();
    await all.editUnlisted("NONE");
    await expect(all.refusal).toBeVisible();
    await expect(adminPage.locator("div.user-name")).toContainText(
      config.users.admin.displayName,
    );
    await context.close();
  });

  test("the exit page returns the user as well", async ({ page }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.edit(TENANT_ADMIN.name);
    await page.goto(`${config.url}p/fragment-admin-exit`);
    await expect(page).toHaveURL(EXIT);
    await clickToLoad(
      page,
      page
        .locator(".up-admin-page")
        .last()
        .getByRole("button", { name: "Exit", exact: true }),
    );
    await expectSignedInAs(page, account);
  });

  test("a fragment's owner can't go on to another fragment", async ({
    page,
  }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.edit(TENANT_ADMIN.name);
    const asOwner = await FragmentAdministrationPage.open(page);
    await expect(asOwner.returnFirst).toBeVisible();
    await expect(asOwner.fragments).toHaveCount(0);
    await new FragmentBanner(page).exit();
    await expectSignedInAs(page, account);
  });

  test("Exit after the session has ended signs nobody in", async ({ page }) => {
    const fragments = await FragmentAdministrationPage.open(page);
    await fragments.edit(TENANT_ADMIN.name);
    const banner = new FragmentBanner(page);
    await expect(banner.exitButton).toBeVisible();

    // The server has forgotten the session, as after a timeout
    await page.context().clearCookies();
    await banner.exit();
    await page.goto(config.url);
    await expectSignedOut(page);
    await expect(banner.exitButton).toHaveCount(0);

    // The next sign-in is the user's own, and Exit has nothing to return from
    await loginViaUrl(page, account);
    await expect(banner.exitButton).toHaveCount(0);
  });

  test("Exit does nothing for a user who never entered", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginViaUrl(page, config.users.admin);
    await page.goto(EXIT);
    const content = portletContent(page, "fragment-admin-exit");
    await expect(content).toContainText("there is nothing to exit");
    await expect(content.getByRole("button")).toHaveCount(0);

    // A form post without the page
    const response = await page.request.post<unknown>(EXIT, {
      headers: await sessionCsrfHeaders(page.request),
    });
    expect(response.url()).toBe(EXIT);
    await page.goto(config.url);
    await expect(page.locator("div.user-name")).toContainText(
      config.users.admin.displayName,
    );
    await context.close();
  });

  test("the pages need the portlets' permissions and the CSRF token", async ({
    page,
    browser,
  }) => {
    const context = await browser.newContext();
    const student = await context.newPage();
    await loginViaUrl(student, config.users.student);
    for (const path of ["admin/fragment-admin", "admin/fragment-admin-exit"]) {
      const response = await student.goto(`${config.url}${path}`);
      expect(response?.status()).toBe(403);
    }
    await context.close();

    const response = await page.request.post<unknown>(
      `${config.url}admin/fragment-admin`,
      { form: { owner: TENANT_ADMIN.owner } },
    );
    expect(response.status()).toBe(403);
    // The session isn't prepared for a sign-in as the owner either
    await page.goto(`${config.url}Login`);
    await expect(new FragmentBanner(page).exitButton).toHaveCount(0);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("goes to a fragment and back", async ({ page }) => {
      await page.goto(`${config.url}admin/fragment-admin`);
      const content = portletContent(page, "fragment-admin");
      const go = content.getByRole("button", { name: "Go", exact: true });
      await go.click();
      await expect(
        content.getByText("Choose a fragment from the list."),
      ).toBeVisible();
      await content
        .getByRole("combobox", { name: "Choose a fragment to edit" })
        .selectOption({ label: TENANT_ADMIN.name });
      await go.click();
      const banner = new FragmentBanner(page);
      await expect(banner.editingAs(TENANT_ADMIN.owner)).toBeVisible();
      await banner.exitButton.click();
      await expectSignedInAs(page, account);
    });
  });
});
