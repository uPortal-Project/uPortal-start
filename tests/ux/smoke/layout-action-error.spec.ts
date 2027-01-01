import { test, expect } from "@playwright/test";
import {
  loginViaUrl,
  logout,
  openDropdown,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import { LAYOUT_API } from "../utils/layout-api";
import { setUserLocale } from "../utils/user-locale";

/*
 * What the page shows when it can't save a layout change (MOD-I534). The
 * page has already made the change by then, or is about to, so without a
 * message the user can take it for saved. The test answers the layout API's
 * POST itself, so the user's layout stays as it is. The first test covers a
 * failed remove in each of the user's languages; the second covers a failed
 * add from the gallery. It changes the user's language, so it signs in as a
 * user of its own. A failed move is covered by layout-change-refused.spec.ts.
 */
const FAILED = { status: 500, json: { error: "from the test" } };
// A session that has ended can get the sign-in page with a 200
const SIGN_IN_PAGE = { contentType: "text/html", body: "<p>Sign in</p>" };
// A portlet the user may not subscribe to is one reason an add is refused
const REFUSED = { status: 403, json: { error: "from the test" } };
const NOT_SAVED_EN =
  "Your change to the page wasn't saved. Reload the page to see your saved layout.";

const LANGUAGES = [
  {
    code: "en_US",
    message: NOT_SAVED_EN,
    close: "Close",
    answer: FAILED,
  },
  {
    code: "es_ES",
    message:
      "No se guardó el cambio en la página. Vuelva a cargar la página para ver el diseño guardado.",
    close: "Cerrar",
    answer: SIGN_IN_PAGE,
  },
  {
    code: "fr_FR",
    message:
      "La modification de la page n'a pas été enregistrée. Rechargez la page pour voir la mise en page enregistrée.",
    close: "Fermer",
    answer: FAILED,
  },
];

test.describe("A layout change that isn't saved", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, ownUser("layouterror"));
  });

  test.afterEach(async ({ page }) => {
    await setUserLocale(page, "en_US");
    await logout(page);
  });

  test("tells the user, in the user's language", async ({ page }) => {
    for (const { code, message, close, answer } of LANGUAGES) {
      await test.step(code, async () => {
        await page.unroute(LAYOUT_API);
        await page.route(LAYOUT_API, async (route) =>
          route.request().method() === "POST"
            ? route.fulfill(answer)
            : route.continue(),
        );
        await setUserLocale(page, code);
        await page.reload();
        await waitForPortalRequestsToSettle(page);

        const removable = page.locator(
          ".up-portlet-wrapper:has(.up-portlet-options-item.remove)",
        );
        const before = await removable.count();
        const portlet = removable.first();
        await openDropdown(
          portlet.locator(".portlet-options-menu [data-up-menu]").first(),
        );
        await portlet.locator(".up-portlet-options-item.remove a").click();
        await page.getByRole("button", { name: "OK", exact: true }).click();

        const alert = page.getByRole("alert").filter({ hasText: message });
        await expect(alert).toBeVisible();
        await expect(removable).toHaveCount(before - 1);
        // Below the header, with the button's name in plain sight
        const top = await alert.evaluate(
          (element) => element.getBoundingClientRect().top / window.innerHeight,
        );
        expect(top, "in the lower half of the window").toBeGreaterThan(0.5);
        const button = alert.getByRole("button", { name: close });
        await expect(button).toHaveText(close);
        await button.click();
        await expect(alert).toHaveCount(0);
        // The portlet that had the focus is gone from the page
        await expect(page.locator("#portalPageBody")).toBeFocused();
      });
    }
  });

  test("tells the user when a portlet it adds can't be saved", async ({
    page,
  }) => {
    await page.unroute(LAYOUT_API);
    await page.route(LAYOUT_API, async (route) =>
      route.request().method() === "POST"
        ? route.fulfill(REFUSED)
        : route.continue(),
    );
    await page.reload();
    await waitForPortalRequestsToSettle(page);

    const portlets = page.locator("#portalPageBodyColumns .up-portlet-wrapper");
    const before = await portlets.count();
    await page.locator("#customizeButton").click();
    const item = page
      .locator("#addContentPortletList .result-item.portlet")
      .first();
    await expect(item).toBeVisible();
    // The add link shows on hover; dispatch the click its handler listens for
    await item.locator(".portlet-thumb-link").dispatchEvent("click");

    const alert = page.getByRole("alert").filter({ hasText: NOT_SAVED_EN });
    await expect(alert).toBeVisible();
    // The add isn't on the page: it reloads only on a saved add
    await expect(portlets).toHaveCount(before);
    await alert.getByRole("button", { name: "Close" }).click();
    await expect(alert).toHaveCount(0);
  });
});
