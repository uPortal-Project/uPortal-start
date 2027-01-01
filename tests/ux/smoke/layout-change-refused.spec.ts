import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  logout,
  openDropdown,
  unhidePortletOptionsMenus,
} from "../utils/ux-general-utils";

/*
 * The layout API answers 409 to a user with changes to a fragment that is
 * missing. The page has moved or removed the portlet by then, so it loads
 * again and says why the change isn't there. The answer is a stub here: the
 * layout stays as it is, and uPortal's store tests cover the real one.
 */
const MESSAGE = "Not saved: part of your page isn't available";

function portlet(page: Page, title: string): Locator {
  return page.locator(
    `.up-portlet-wrapper:has(.portlet-title a[title='${title}'])`,
  );
}

async function order(page: Page): Promise<string[]> {
  return page
    .locator("#portalPageBodyColumns .up-portlet-wrapper")
    .evaluateAll((wrappers) => wrappers.map((wrapper) => wrapper.id));
}

async function chooseOption(wrapper: Locator, option: string): Promise<void> {
  await unhidePortletOptionsMenus(wrapper.page());
  await openDropdown(
    wrapper.locator(".portlet-options-menu [data-up-menu]").first(),
  );
  await wrapper.locator(`.up-portlet-options-item.${option} a`).click();
}

test.describe("A layout change that the portal refuses", () => {
  let refused: string[];

  test.beforeEach(async ({ page }) => {
    refused = [];
    await page.route(`${config.url}api/layout`, async (route) => {
      const form = new URLSearchParams(route.request().postData() ?? "");
      refused.push(form.get("action") ?? "");
      await route.fulfill({ status: 409, json: { error: MESSAGE } });
    });
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  async function expectSavedLayout(
    page: Page,
    before: string[],
    action: string,
  ): Promise<void> {
    const alert = page.getByRole("alert").filter({ hasText: MESSAGE });
    await expect(alert).toBeVisible();
    expect(refused).toEqual([action]);
    expect(await order(page)).toEqual(before);
    await alert.getByRole("button").click();
    await expect(alert).toBeHidden();
    await page.reload();
    await page.waitForLoadState("load");
    await expect(alert).toBeHidden();
  }

  test("a removed portlet is back, with the reason", async ({ page }) => {
    const before = await order(page);

    await chooseOption(portlet(page, "Calendar"), "remove");
    await page.getByRole("button", { name: "OK" }).click();

    await expectSavedLayout(page, before, "removeElement");
  });

  test("a moved portlet is back in its place, with the reason", async ({
    page,
  }) => {
    const before = await order(page);
    const calendar = portlet(page, "Calendar");

    await chooseOption(calendar, "move");
    // jQuery UI's draggable needs real mouse moves
    await calendar.locator(".grab-handle").first().hover();
    await page.mouse.down();
    // Firefox doesn't move the mouse out of the window, so the target is a portlet that fits in it
    const target = await portlet(page, "Bookmarks").boundingBox();
    if (!target) throw new Error("Bookmarks isn't on the page");
    await page.mouse.move(target.x + 40, target.y + target.height - 10, {
      steps: 20,
    });
    await page.mouse.up();

    await expectSavedLayout(page, before, "movePortlet");
  });
});
