import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import {
  Account,
  exportedAccount,
  grantPortlet,
  importLocalAccount,
} from "../utils/local-account-utils";
import { portletContent } from "../utils/ux-admin-utils";
import { AttributeSwapperPage } from "./pages/attribute-swapper.page";

/*
 * What Attribute Swapper does: an administrator tries the portal with other
 * values of their own attributes. The specs passed on the portlet (a Web Flow
 * with the person-lookup subflow) before uPortal made it an admin page. The
 * page's cells for the names are row headers, and it has no column with
 * arrows, which changed the page object.
 *
 * The new values last until "Reset Attributes" or the end of the session. The
 * account itself keeps its values, and so does another session of the same
 * user.
 *
 * Each test imports two accounts, one that opens the tool and one whose
 * values are copied. Attributes without a display name of their own appear
 * under their technical name.
 */
const FIRST_NAME = "givenName";
const DISPLAY_NAME = "displayName";
const DEPARTMENT = "department";
const ANY_TEXT = "École 日本語 😀 <b>&";

async function expectSignedInAs(page: Page, name: string): Promise<void> {
  await expect(page.getByText(`You are signed in as ${name}`)).toBeVisible();
}

test.describe("Attribute Swapper", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let account: Account;
  let other: Account;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    account = await importLocalAccount(admin, "swapper", "Sven", {
      department: "Stored Department",
    });
    other = await importLocalAccount(admin, "swapped", "Oda", {
      department: "Other Department",
    });
    await grantPortlet(admin, account.username, "AttributeSwapper");
    await loginViaUrl(page, account);
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("shows each attribute's stored and current value", async ({ page }) => {
    const swapper = await AttributeSwapperPage.open(page);
    await expect(swapper.original(DEPARTMENT)).toHaveText("Stored Department");
    await expect(swapper.current(DEPARTMENT)).toHaveValue("Stored Department");
    await expect(swapper.original(FIRST_NAME)).toHaveText("Sven");
    await expect(swapper.current(FIRST_NAME)).toHaveValue("Sven");
    // An attribute that the account doesn't have
    await expect(swapper.original("telephoneNumber")).toHaveText("");
    await expect(swapper.current("telephoneNumber")).toHaveValue("");
  });

  test("changes attributes for the session and resets them", async ({
    browser,
    page,
  }) => {
    const stored = await exportedAccount(admin, account.username);
    const swapper = await AttributeSwapperPage.open(page);
    await swapper.current(DEPARTMENT).fill("Tried Department");
    await swapper.current(DISPLAY_NAME).fill("Sigrid Swapped");
    await swapper.update();

    await expect(swapper.current(DEPARTMENT)).toHaveValue("Tried Department");
    await expect(swapper.original(DEPARTMENT)).toHaveText("Stored Department");
    await expect(swapper.current(FIRST_NAME)).toHaveValue("Sven");
    await expectSignedInAs(page, "Sigrid Swapped");

    // Neither the account nor another session has the new values
    expect(await exportedAccount(admin, account.username)).toEqual(stored);
    const context = await browser.newContext();
    const elsewhere = await context.newPage();
    await loginViaUrl(elsewhere, account);
    await expectSignedInAs(elsewhere, account.displayName);
    await context.close();

    await swapper.reset();
    await expect(swapper.current(DEPARTMENT)).toHaveValue("Stored Department");
    await expect(swapper.current(DISPLAY_NAME)).toHaveValue(
      account.displayName,
    );
    await expectSignedInAs(page, account.displayName);
  });

  test("takes back a value that the next update doesn't have", async ({
    page,
  }) => {
    const swapper = await AttributeSwapperPage.open(page);
    await swapper.current(DISPLAY_NAME).fill("Sigrid Swapped");
    await swapper.update();
    await expectSignedInAs(page, "Sigrid Swapped");

    // The portlet left the name of the first update in the page's header
    await swapper.current(DISPLAY_NAME).fill("");
    await swapper.update();
    await expect(swapper.current(DISPLAY_NAME)).toHaveValue(
      account.displayName,
    );
    await expectSignedInAs(page, account.displayName);
  });

  test("keeps accents, other scripts and emoji", async ({ page }) => {
    const swapper = await AttributeSwapperPage.open(page);
    await swapper.current(DEPARTMENT).fill(ANY_TEXT);
    await swapper.update();
    await expect(swapper.notice).toHaveText("Your attributes were changed.");
    await expect(swapper.current(DEPARTMENT)).toHaveValue(ANY_TEXT);
  });

  test("copies the marked values of another person", async ({ page }) => {
    const swapper = await AttributeSwapperPage.open(page);
    const lookup = await swapper.lookUpPerson();
    await lookup.search(other.username);
    await lookup.choose(other.username);

    await expect(swapper.columnOf(other.username)).toBeVisible();
    await expect(swapper.otherValue(DEPARTMENT)).toHaveText("Other Department");
    await expect(swapper.otherValue(FIRST_NAME)).toHaveText("Oda");
    // Nothing is copied before the update
    await expect(swapper.current(DEPARTMENT)).toHaveValue("Stored Department");

    await swapper.copy(DEPARTMENT);
    await swapper.update();
    await expect(swapper.current(DEPARTMENT)).toHaveValue("Other Department");
    await expect(swapper.original(DEPARTMENT)).toHaveText("Stored Department");
    await expect(swapper.current(FIRST_NAME)).toHaveValue("Sven");

    // The reset drops the other person's column too
    await swapper.reset();
    await expect(swapper.current(DEPARTMENT)).toHaveValue("Stored Department");
    await expect(swapper.columnOf(other.username)).toHaveCount(0);
  });

  test("returns from a cancelled search without another person", async ({
    page,
  }) => {
    const swapper = await AttributeSwapperPage.open(page);
    const lookup = await swapper.lookUpPerson();
    await expect(lookup.heading).toBeVisible();
    await lookup.cancel();

    await expect(swapper.current(DEPARTMENT)).toHaveValue("Stored Department");
    await expect(swapper.columnOf(other.username)).toHaveCount(0);
  });

  test("needs the portlet's permission", async ({ page, browser }) => {
    const context = await browser.newContext();
    const elsewhere = await context.newPage();
    await loginViaUrl(elsewhere, other);
    for (const path of ["", "/person"]) {
      const response = await elsewhere.goto(
        `${config.url}admin/AttributeSwapper${path}`,
      );
      expect(response?.status()).toBe(403);
    }
    await context.close();
    // The account of the test may use it
    const response = await page.goto(`${config.url}admin/AttributeSwapper`);
    expect(response?.status()).toBe(200);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("copies a value and resets it", async ({ page }) => {
      await page.goto(`${config.url}admin/AttributeSwapper/person`);
      const content = portletContent(page, "AttributeSwapper");
      await content
        .getByRole("searchbox", { name: "Search Terms" })
        .fill(other.username);
      await content
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await content
        .getByRole("row", { name: other.username })
        .getByRole("link")
        .click();
      await content
        .getByRole("checkbox", { name: "department Other Department" })
        .check();
      await content.getByRole("button", { name: "Update Attributes" }).click();
      const current = content.getByRole("textbox", { name: DEPARTMENT });
      await expect(current).toHaveValue("Other Department");
      await content.getByRole("button", { name: "Reset Attributes" }).click();
      await expect(current).toHaveValue("Stored Department");
    });
  });
});
