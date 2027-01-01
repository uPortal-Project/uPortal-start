import { test, expect, APIResponse, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl, openDropdown } from "../utils/ux-general-utils";

/*
 * uPortal's own pages have the class names of Bootstrap 6 and don't need the
 * part of the stylesheet for the names of older versions
 * (old-class-names.css). The browser gets the stylesheet without that part
 * here.
 */
const OLD_NAMES = "/* Class names of Bootstrap 3 and 5 that Bootstrap 6 has";
const NEXT_FILE = "Licensed to Apereo";

async function withoutOldNames(page: Page): Promise<void> {
  await page.route(/\/respondr\/defaultSkin[^/]*\.css/, async (route) => {
    const response: APIResponse<unknown> = await route.fetch();
    const css = await response.text();
    const start = css.indexOf(OLD_NAMES);
    const end = css.indexOf(NEXT_FILE, start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    await route.fulfill({
      response,
      // The license of the next file starts a comment before the text
      body: css.slice(0, start) + css.slice(css.lastIndexOf("/*", end)),
    });
  });
}

/** Where uPortal's own parts of the page are, from left to right */
async function places(page: Page): Promise<(string | number)[][]> {
  return page
    .locator(
      "#wrapper .container-fluid, .portal-page-column, .up-portlet-titlebar, #customizeButton, .portal-nav",
    )
    .evaluateAll((elements) =>
      elements.map((element) => {
        const { x, width } = element.getBoundingClientRect();
        return [element.getAttribute("class") ?? "", x, width];
      }),
    );
}

test.describe("uPortal without the old class names", () => {
  test.beforeEach(async ({ page }) => {
    // A phone has no Customize button
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginViaUrl(page, config.users.student);
  });

  test("the page is laid out in the same way", async ({ page }) => {
    await page.goto(`${config.url}p/calendar/max/render.uP`);
    const before = await places(page);
    await withoutOldNames(page);
    await page.reload();
    expect(await places(page)).toEqual(before);
  });

  test("the Customize panel, a menu and a dialog open", async ({ page }) => {
    await withoutOldNames(page);
    await page.goto(config.url);
    await page.locator("#customizeButton").click();
    await expect
      .poll(async () => {
        const box = await page.locator("#customizeOptions").boundingBox();
        return box?.height ?? 0;
      })
      .toBeGreaterThan(100);

    await page.goto(`${config.url}p/calendar`);
    const menu = page.locator(".portlet-options-menu .menu").first();
    await expect(menu).toBeHidden();
    await openDropdown(
      page.locator(".portlet-options-menu [data-up-menu]").first(),
    );
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.getByRole("link", { name: "Direct URL" }).click();
    await expect(
      page.getByRole("dialog", { name: "Direct URL" }),
    ).toBeInViewport({ ratio: 1 });
  });
});
