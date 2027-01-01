import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl, logout, openDropdown } from "../utils/ux-general-utils";

/*
 * The theme's own menus and dialogs (modern-menus.js and modern-dialogs.js in
 * uPortal) in the cases that differ between browsers and that Bootstrap's
 * scripts took care of before. portlet-options.spec.ts has the usual way
 * through them.
 */
const toggleOf = (page: Page): Locator =>
  page.locator(".portlet-options-menu .dropdown-toggle").first();

const directUrl = (page: Page): Locator =>
  page.getByRole("dialog", { name: "Direct URL" });

async function openDirectUrl(page: Page): Promise<Locator> {
  await openDropdown(toggleOf(page));
  await page.getByRole("link", { name: "Direct URL" }).click();
  const dialog = directUrl(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("The dialogs and menus of the theme", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
    await page.goto(`${config.url}p/calendar`);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("selecting text beyond the edge doesn't close a dialog", async ({
    page,
  }) => {
    const dialog = await openDirectUrl(page);
    const text = await dialog.locator("#direct-url-display").boundingBox();
    const window = await dialog.locator(".modal-content").boundingBox();
    if (!text || !window) throw new Error("The dialog has no size");
    await page.mouse.move(text.x + 5, text.y + text.height / 2);
    await page.mouse.down();
    await page.mouse.move(window.x + window.width + 40, text.y, { steps: 5 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();

    await page.mouse.click(window.x + window.width + 40, text.y);
    await expect(dialog).toBeHidden();
  });

  test("Tab stays in a dialog in both directions", async ({ page }) => {
    const dialog = await openDirectUrl(page);
    for (const key of ["Shift+Tab", "Tab"]) {
      for (const presses of [1, 2, 3, 4, 5, 6, 7, 8]) {
        await page.keyboard.press(key);
        expect(
          await dialog.evaluate((element) =>
            element.contains(document.activeElement),
          ),
          `after ${presses} times ${key}`,
        ).toBe(true);
      }
    }
  });

  test("a menu opens above its toggle where there is no room below", async ({
    page,
  }) => {
    const toggle = toggleOf(page);
    await toggle.evaluate((element) => {
      // The toggle at the lower edge of the window
      document.body.style.paddingTop = "1000px";
      document.body.style.minHeight = "3000px";
      element.scrollIntoView({ block: "end" });
    });
    await openDropdown(toggle);
    const menu = page.locator(".portlet-options-menu .dropdown-menu").first();
    await expect(menu).toBeInViewport({ ratio: 1 });
  });

  test("a tap beside a menu closes it", async ({ page }) => {
    const toggle = toggleOf(page);
    await openDropdown(toggle);
    await page.mouse.click(5, 400);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
