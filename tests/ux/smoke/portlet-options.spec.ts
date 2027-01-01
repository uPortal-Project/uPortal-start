import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  logout,
  openDropdown,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";

test.describe("Portlet Options menu", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("Options dropdown shows expected items for unlocked portlet", async ({
    page,
  }) => {
    // Calendar is an unlocked (movable) portlet
    const calendarWrapper = page.locator(
      ".up-portlet-wrapper:has(.portlet-title a[title='Calendar'])",
    );
    await openDropdown(
      calendarWrapper.locator(".portlet-options-menu .dropdown-toggle").first(),
    );

    const menu = calendarWrapper.locator(
      ".portlet-options-menu .dropdown-menu",
    );
    await expect(menu).toBeVisible();

    // Verify all expected menu items
    await expect(menu.locator(".up-portlet-options-item.rate")).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.favorite"),
    ).toBeVisible();
    await expect(menu.locator(".up-portlet-options-item.move")).toBeVisible();
    await expect(menu.locator(".up-portlet-options-item.remove")).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.maximize"),
    ).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.minimize"),
    ).toBeVisible();
    await expect(menu.locator(".up-portlet-options-item.edit")).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.directUrl"),
    ).toBeVisible();
  });

  test("Options dropdown shows expected items for locked portlet", async ({
    page,
  }) => {
    // Bookmarks is a locked portlet — should NOT have move/remove
    const bookmarksWrapper = page.locator(
      ".up-portlet-wrapper:has(.portlet-title a[title='Bookmarks'])",
    );
    await openDropdown(
      bookmarksWrapper
        .locator(".portlet-options-menu .dropdown-toggle")
        .first(),
    );

    const menu = bookmarksWrapper.locator(
      ".portlet-options-menu .dropdown-menu",
    );
    await expect(menu).toBeVisible();

    // Locked portlets should have rate, favorite, maximize, minimize, edit, directUrl
    await expect(menu.locator(".up-portlet-options-item.rate")).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.favorite"),
    ).toBeVisible();
    await expect(
      menu.locator(".up-portlet-options-item.maximize"),
    ).toBeVisible();

    // Locked portlets should NOT have move or remove
    await expect(
      menu.locator(".up-portlet-options-item.move"),
    ).not.toBeAttached();
    await expect(
      menu.locator(".up-portlet-options-item.remove"),
    ).not.toBeAttached();
  });
});

/*
 * Favoriting changes the user's layout, so this test signs in as a user of
 * its own (own-users.ts). As the shared student, it changed the layout
 * that favorites.spec.ts changed at the same time, and that the student's
 * other specs loaded at sign-in (MOD-I380).
 */
test.describe("Portlet Options menu favorite item", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, ownUser("options"));
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("Favorite and unfavorite from the menu send the CSRF token", async ({
    page,
  }) => {
    // modern-favorite.js posts to /api/layout, which needs the page's CSRF
    // token (MOD-I130). Toggling twice leaves the layout as it was.
    const calendarWrapper = page.locator(
      ".up-portlet-wrapper:has(.portlet-title a[title='Calendar'])",
    );
    for (let toggle = 0; toggle < 2; toggle++) {
      await openDropdown(
        calendarWrapper
          .locator(".portlet-options-menu .dropdown-toggle")
          .first(),
      );
      const [response] = await Promise.all([
        page.waitForResponse(
          (candidate) =>
            candidate.url().includes("/api/layout?action=") &&
            candidate.request().method() === "POST",
        ),
        calendarWrapper.locator(".up-portlet-options-item.favorite a").click(),
      ]);
      expect(response.request().headers()["x-csrf-token"]).toBeTruthy();
      expect(response.status()).toBe(200);
      await waitForPortalRequestsToSettle(page);
      await page.reload();
    }
  });
});

test.describe("Portlet maximized view", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("Bookmarks portlet opens in maximized mode", async ({ page }) => {
    // Navigate to maximized view via direct URL
    await page.goto(`${config.url}p/bookmarks`);

    // Portlet title should be visible
    await expect(
      page.locator(".up-portlet-titlebar .portlet-title"),
    ).toContainText("Bookmarks");

    // Options dropdown should be available in maximized view
    await expect(
      page.locator(".portlet-options-menu .dropdown-toggle"),
    ).toBeVisible();

    // Portlet content is rendered by JavaScript; wait for it to load
    await expect(page.locator(".bookmarksPortlet")).toBeVisible();
  });

  test("Calendar portlet opens in maximized mode with expanded content", async ({
    page,
  }) => {
    await page.goto(`${config.url}p/calendar`);

    await expect(
      page.locator(".up-portlet-titlebar .portlet-title"),
    ).toContainText("Calendar");

    // Maximized Calendar shows "My Calendars" section
    await expect(page.getByText("My Calendars")).toBeVisible();
    // And a Preferences link
    await expect(page.getByText("Preferences")).toBeVisible();
  });

  test("maximized portlet Options has Return to dashboard", async ({
    page,
  }) => {
    await page.goto(`${config.url}p/calendar`);

    // Open Options in maximized mode
    await openDropdown(
      page.locator(".portlet-options-menu .dropdown-toggle").first(),
    );

    // Should have "Return to dashboard" instead of Maximize
    await expect(
      page.locator(".up-portlet-options-item.dashboard"),
    ).toBeVisible();
    await expect(
      page.locator(".up-portlet-options-item.dashboard a"),
    ).toContainText("Return to dashboard");
  });
});

test.describe("Portlet Options menu while the page finishes loading", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  /*
   * MOD-I320: about 100 ms after the load event, portal-analytics.js sets up
   * the menus of portlets. It used to set aria-expanded="false" on the theme's
   * own menus too, so one that was open was announced as closed.
   */
  test("a menu opened before the page's dropdown setup stays announced as open", async ({
    page,
  }) => {
    // Open the first Options menu on the load event, before the setup's timer runs
    await page.addInitScript(() => {
      window.addEventListener("load", () => {
        document
          .querySelector<HTMLElement>(".portlet-options-menu .dropdown-toggle")
          ?.click();
      });
    });
    await page.goto(`${config.url}p/calendar`);
    const toggle = page
      .locator(".portlet-options-menu .dropdown-toggle")
      .first();
    const menu = page.locator(".portlet-options-menu .dropdown-menu").first();

    // The setup has run by then
    await page.waitForTimeout(500);
    await expect(menu).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // and the menu still closes with the keyboard
    await toggle.focus();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

/* The theme's own menus and dialogs, without the scripts of Bootstrap */
test.describe("The dialogs in the Options menu", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
    await page.goto(`${config.url}p/calendar`);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("Direct URL opens and closes with the keyboard", async ({ page }) => {
    const toggle = page
      .locator(".portlet-options-menu .dropdown-toggle")
      .first();
    const dialog = page.getByRole("dialog", { name: "Direct URL" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    const entry = page.getByRole("link", { name: "Direct URL" });
    await expect(entry).toBeVisible();
    for (let presses = 0; presses < 15; presses += 1) {
      await page.keyboard.press("ArrowDown");
      if (await entry.evaluate((element) => element.matches(":focus"))) break;
    }
    await page.keyboard.press("Enter");

    await expect(dialog).toContainText(`${config.url}p/calendar`);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test("Rate this portlet opens with the title, and a click beside it closes it", async ({
    page,
  }) => {
    await openDropdown(
      page.locator(".portlet-options-menu .dropdown-toggle").first(),
    );
    await page.getByRole("link", { name: "Rate this portlet" }).click();
    const dialog = page.getByRole("dialog", { name: /Calendar/ });
    await expect(dialog.locator(".star")).toHaveCount(5);
    await page.mouse.click(5, 300);
    await expect(dialog).toBeHidden();
  });
});

test.describe("Portlet edit mode", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("Bookmarks edit mode shows action buttons", async ({ page }) => {
    // Navigate to Bookmarks in maximized + edit mode via Options menu
    await page.goto(`${config.url}p/bookmarks`);

    // Click Edit in Options
    await openDropdown(
      page.locator(".portlet-options-menu .dropdown-toggle").first(),
    );
    await page.locator(".up-portlet-options-item.edit a").click();

    // Wait for edit mode content to load
    await expect(
      page.getByRole("button", { name: "Add Bookmark" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add Folder" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Stop editing" }),
    ).toBeVisible();
  });

  test("Announcements portlet has My Subscriptions and Archives links", async ({
    page,
  }) => {
    await page.goto(`${config.url}p/announcements`);

    await expect(page.getByText("My Subscriptions")).toBeVisible();
    await expect(page.getByText("Archives")).toBeVisible();
  });
});

test.describe("Portlet direct URL", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("direct URL navigates to portlet in maximized view", async ({
    page,
  }) => {
    // /p/fname is the direct URL pattern
    await page.goto(`${config.url}p/bookmarks`);

    // Should render in maximized mode
    await expect(
      page.locator(".up-portlet-titlebar .portlet-title"),
    ).toContainText("Bookmarks");

    // URL should contain the portlet path
    expect(page.url()).toContain("/p/bookmarks");
  });

  test("direct URL for calendar works", async ({ page }) => {
    await page.goto(`${config.url}p/calendar`);

    await expect(
      page.locator(".up-portlet-titlebar .portlet-title"),
    ).toContainText("Calendar");
  });

  test("direct URL for courses works", async ({ page }) => {
    await page.goto(`${config.url}p/courses`);

    await expect(
      page.locator(".up-portlet-titlebar .portlet-title"),
    ).toContainText("Courses");
    // Course content should be present
    await expect(page.getByText("Design Awareness")).toBeVisible();
  });
});
