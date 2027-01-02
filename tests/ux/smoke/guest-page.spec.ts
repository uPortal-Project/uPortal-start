import { test, expect } from "@playwright/test";
import { config } from "../../general-config";

test.describe("Guest page rendering", () => {
  test("renders the welcome page with expected portlets", async ({ page }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);

    // Header elements
    const logo = page.locator("h1.portal-logo > a");
    await expect(logo).toHaveText("uPortal");
    await expect(page.locator("#portalCASLoginLink")).toBeVisible();

    // Welcome tab is active
    await expect(
      page.locator(".portal-navigation.active .portal-navigation-label")
    ).toHaveText("Welcome");

    // Expected portlet headings are present in title bars
    await expect(
      page.locator(".up-portlet-titlebar").getByTitle("Welcome to uPortal")
    ).toBeVisible();
    await expect(
      page.locator(".up-portlet-titlebar").getByTitle("Logging in")
    ).toBeVisible();
  });

  test("search box is visible", async ({ page }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await expect(
      page.getByRole("searchbox", { name: "Search Terms" })
    ).toBeVisible();
  });

  test("guest has no waffle menu or notifications", async ({ page }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await expect(page.locator("waffle-menu")).not.toBeAttached();
    await expect(page.locator("notification-icon")).not.toBeAttached();
  });

  test("footer contains Apereo attribution", async ({ page }) => {
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await expect(
      page.locator("#region-footer-second")
    ).toContainText("Apereo");
  });

  // The button was once as wide as the page, which pushed the links into a
  // second row and over the logo. The visual suite can miss that: it changes
  // less than 1 % of the picture.
  test("the menu button on a phone leaves room for the sign-in link", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${config.url}f/welcome/normal/render.uP`);

    const menu = await page.getByRole("button", { name: "Menu" }).boundingBox();
    const signIn = await page.locator("#portalCASLoginLink").boundingBox();
    if (!menu || !signIn) throw new Error("The header isn't complete");

    expect(menu.width).toBeLessThan(80);
    // In one row: the sign-in link begins above the button's lower end
    expect(signIn.y).toBeLessThan(menu.y + menu.height);
    expect(signIn.x).toBeGreaterThan(menu.x + menu.width);
  });
});
