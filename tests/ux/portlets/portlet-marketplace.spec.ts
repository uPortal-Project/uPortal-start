import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import {
  Account,
  grantPortlet,
  importLocalAccount,
} from "../utils/local-account-utils";
import {
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../utils/published-portlets";
import { layoutTabs } from "../utils/layout-api";
import { PortletAdministrationPage } from "../admin/pages/portlet-administration.page";
import {
  MarketplaceEntryPage,
  MarketplacePage,
} from "./portlet-marketplace.page";

/*
 * What Portlet Marketplace does today (PortletMarketplaceController): it
 * lists the portlets a user may add, and shows one with its ratings and a menu
 * to add it to a page or to the favorites. ADR 0012 in uPortal maps it to a web
 * component with a REST API.
 *
 * Each test signs in as an account of its own, because it changes the user's
 * layout and ratings. The portlet it rates is one that it publishes.
 */
// The page's script contains the title and the review, so both have quotes
const REVIEW = `It's "useful"`;

test.describe("Portlet Marketplace", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let account: Account;
  /** The titles of the portlets that the test published. */
  let rated: string[];

  test.beforeEach(async ({ playwright }) => {
    rated = [];
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    account = await importLocalAccount(admin, "market", "Mia");
  });

  test.afterEach(async ({ browser }) => {
    // The API can't delete a portlet with a rating, so this uses the tool
    for (const title of rated) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await loginViaUrl(page, config.users.admin);
      const portlets = await PortletAdministrationPage.open(page);
      await portlets.remove(title);
      await context.close();
    }
    await admin.dispose();
  });

  test("lists the portlets a user may add, by title", async ({ page }) => {
    await loginViaUrl(page, account);
    const marketplace = await MarketplacePage.open(page);
    // The titles from the start of the alphabet. An administrator's list has
    // more of them, such as Attribute Swapper.
    await expect(marketplace.titles.nth(0)).toHaveText(
      "About.com College Life",
    );
    await expect(marketplace.titles.nth(1)).toHaveText("Announcements");
    await expect(marketplace.titles.nth(2)).toHaveText(
      "Basic LTI Portlet (demo)",
    );
    const bookmarks = marketplace.entry("Bookmarks");
    await expect(bookmarks).toContainText("Bookmarks portlet");
    await marketplace.browse("Demonstration");
    await expect(marketplace.entry("Demo Welcome")).toBeVisible();
    await expect(marketplace.entry("Bookmarks")).toHaveCount(0);
    await marketplace.clear();
    await expect(bookmarks).toBeVisible();
  });

  test("searches the titles and the categories", async ({ page }) => {
    await loginViaUrl(page, account);
    const marketplace = await MarketplacePage.open(page);
    await marketplace.search.pressSequentially("bookmarks");
    await expect(marketplace.entry("Bookmarks")).toBeVisible();
    await expect(marketplace.entry("Demo Welcome")).toHaveCount(0);

    await marketplace.search.fill("");
    await marketplace.search.pressSequentially("demonstration");
    await expect(marketplace.entry("Demo Welcome")).toBeVisible();
    await expect(marketplace.entry("Bookmarks")).toHaveCount(0);

    await marketplace.search.fill("");
    await marketplace.search.pressSequentially("no-such-portlet");
    await expect(marketplace.noMatch).toBeVisible();
  });

  test("shows a portlet's details and links to it", async ({ page }) => {
    await loginViaUrl(page, account);
    const marketplace = await MarketplacePage.open(page);
    const details = await marketplace.openDetails("Bookmarks");
    await expect(details.title).toHaveText("Bookmarks");
    await expect(details.text("Bookmarks portlet").first()).toBeVisible();
    await expect(details.go).toHaveAttribute("href", /\/p\/bookmarks\//);

    await details.choose("Link to ...");
    await expect(details.link).toHaveValue(/\/p\/bookmarks/);

    const again = await MarketplaceEntryPage.open(page, "bookmarks");
    await again.goBack();
    await expect(marketplace.search).toBeVisible();
  });

  test("adds a portlet to the user's page and to the favorites", async ({
    page,
  }) => {
    await loginViaUrl(page, account);
    const before = await layoutTabs(page.request);
    expect(JSON.stringify(before)).not.toContain("directory");

    const details = await MarketplaceEntryPage.open(page, "directory");
    await details.choose("Welcome");
    await expect(details.notice("has been added to tab")).toBeVisible();
    const after = await layoutTabs(page.request);
    expect(JSON.stringify(after)).toContain("directory");

    await details.choose("My Favorites");
    await expect
      .poll(async () => {
        const favorites = await page.request.get<unknown>(
          `${config.url}api/v6-0/favorites`,
        );
        return favorites.text();
      })
      .toContain("directory");
  });

  test("shows the list in place of a portlet the user may not see", async ({
    page,
  }) => {
    await loginViaUrl(page, account);
    const details = await MarketplaceEntryPage.open(page, "cache-manager");
    await expect(details.text("Browse By")).toBeVisible();
    await expect(details.go).toHaveCount(0);
  });

  test("saves a rating with its review", async ({ page }) => {
    const fname = uniqueFname("market");
    const title = `Mia's ${fname}`;
    await publishPortlet(admin, { fname, title, ...TEXT_PORTLET });
    rated.push(title);
    await grantPortlet(admin, account.username, fname, ["SUBSCRIBE", "BROWSE"]);
    await loginViaUrl(page, account);
    let details = await MarketplaceEntryPage.open(page, fname);
    await expect(details.text("(0 reviews)")).toBeVisible();
    await expect(details.ownStars("4 stars")).not.toBeChecked();

    await details.rate("4 stars");
    await expect(details.ownStars("4 stars")).toBeChecked();
    await details.review.fill(REVIEW);
    await details.submitRating();
    await expect(
      details.notice("Your rating is much appreciated"),
    ).toBeVisible();

    details = await MarketplaceEntryPage.open(page, fname);
    await expect(details.ownStars("4 stars")).toBeChecked();
    await expect(details.review).toHaveValue(REVIEW);
  });
});
