import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { defect } from "../utils/known-defect";
import { importLocalAccount } from "../utils/local-account-utils";
import { DirectoryPage } from "./directory.page";

/*
 * What the Directory portlet does today (DirectoryPortletController): it
 * finds people whose first or last name contains the text, in any case, and
 * shows the attributes that the user may see. ADR 0012 in uPortal maps it to a
 * web component with a REST API.
 *
 * Known defect: the label says "* supported", but a search with * finds
 * nobody.
 *
 * Each test imports accounts whose first name nobody else has.
 */
test.describe("Directory", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let firstName: string;

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    firstName = `Dina${Date.now()}${test.info().workerIndex}`;
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async () => {
    await admin.dispose();
  });

  test("shows a person's attributes", async ({ page }) => {
    const person = await importLocalAccount(admin, "directory", firstName, {
      title: "Lecturer",
      department: "Cartography",
      organization: "Example University",
      telephoneNumber: "555 0100",
      postalAddress: "1 Main Street$Springfield",
    });
    const directory = await DirectoryPage.open(page);
    await expect(directory.terms).toHaveValue("");
    await expect(directory.maximum).toBeVisible();
    await expect(directory.people).toHaveCount(0);

    await directory.search(firstName);
    await expect(directory.terms).toHaveValue(firstName);
    await expect(directory.people).toHaveText([person.displayName]);
    await expect(directory.attribute("Title")).toHaveText("Lecturer");
    await expect(directory.attribute("Department")).toHaveText("Cartography");
    await expect(directory.attribute("Org")).toHaveText("Example University");
    await expect(directory.attribute("Phone")).toHaveText("555 0100");

    const mail = `${person.username}@example.org`;
    await expect(
      directory.attribute("Email").getByRole("link", { name: mail }),
    ).toHaveAttribute("href", `mailto:${mail}`);
    // The $ of an LDAP postal address separates its lines
    await expect(
      directory.attribute("Address").getByRole("link"),
    ).toHaveAttribute("href", /maps\?q=1\+Main\+Street\+Springfield$/);
  });

  test("finds part of a first or last name in any case, sorted by name", async ({
    page,
  }) => {
    const first = await importLocalAccount(admin, "directory-a", firstName);
    const second = await importLocalAccount(admin, "directory-b", firstName);
    const directory = await DirectoryPage.open(page);

    await directory.search(firstName.slice(1).toUpperCase());
    await expect(directory.people).toHaveText([
      first.displayName,
      second.displayName,
    ]);

    // The accounts' last names are their user names
    await directory.search(second.username);
    await expect(directory.people).toHaveText([second.displayName]);
  });

  test("says when nobody was found", async ({ page }) => {
    const directory = await DirectoryPage.open(page);
    await directory.search(firstName);
    await expect(directory.noResults).toBeVisible();
    await expect(directory.people).toHaveCount(0);
  });

  test("finds nobody with a * in the search (defect)", async ({ page }) => {
    await importLocalAccount(admin, "directory", firstName);
    const directory = await DirectoryPage.open(page);
    await directory.search(`${firstName}*`);
    await expect(
      directory.noResults,
      defect("Permissions, Directory", "expect the account that matches"),
    ).toBeVisible();
  });
});
