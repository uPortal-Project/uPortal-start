import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";

/*
 * The Configure link of a portlet in one of the page's regions
 * (regions.hover-menu in uPortal's regions.xsl, regions.css). It is over the
 * portlet's corner while the pointer is over the portlet, or while the link
 * has the focus.
 */
const PORTLETS = ["dynamic-respondr-skin", "portal-logo", "legal-footer"];

function configureLink(page: Page, fname: string): Locator {
  return page.locator(`section.up-portlet-wrapper.${fname} a.configure`);
}

/** Whether the link can be seen: opaque, on the screen and on top. */
async function isSeen(link: Locator): Promise<boolean> {
  return link.evaluate((element) => {
    const menu = element.closest(".hover-chrome");
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    return (
      menu !== null &&
      Number(globalThis.getComputedStyle(menu).opacity) > 0 &&
      top !== null &&
      element.contains(top)
    );
  });
}

/**
 * The same, after scrolling to the link. The browser scrolls to it when it gets the focus, but a
 * portlet above it that loads later moves it off the screen again.
 */
async function isSeenWithFocus(link: Locator): Promise<boolean> {
  await expect(link).toBeFocused();
  await link.scrollIntoViewIfNeeded();
  return isSeen(link);
}

/** Press Tab until the link has the focus. */
async function tabTo(page: Page, link: Locator): Promise<void> {
  for (let presses = 0; presses < 200; presses += 1) {
    await page.keyboard.press("Tab");
    if (await link.evaluate((element) => element === document.activeElement)) {
      return;
    }
  }
  throw new Error("Tab never reached the link");
}

const SCREENS = [
  { name: "a desktop", viewport: { width: 1280, height: 720 } },
  {
    name: "a phone",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  },
];

for (const { name, ...screen } of SCREENS) {
  test.describe(`The Configure link of a portlet in a region, on ${name}`, () => {
    test.use(screen);

    for (const fname of PORTLETS) {
      test(`can be used with a keyboard on ${fname}`, async ({ page }) => {
        await loginViaUrl(page, config.users.admin);
        const link = configureLink(page, fname);
        await expect(link).toHaveCount(1);
        expect(await isSeen(link)).toBe(false);

        await tabTo(page, link);
        await expect.poll(async () => isSeenWithFocus(link)).toBe(true);
        await page.keyboard.press("Enter");
        await expect(
          page.locator("#config-lightbox form").first(),
        ).toBeVisible();
      });
    }
  });
}

test("the Configure link shows under the pointer and goes away again", async ({
  page,
}) => {
  await loginViaUrl(page, config.users.admin);
  const portlet = page.locator("section.up-portlet-wrapper.legal-footer");
  const link = configureLink(page, "legal-footer");
  for (const time of ["first", "second"]) {
    await portlet.hover();
    await expect.poll(async () => isSeen(link), time).toBe(true);
    await page.mouse.move(640, 5);
    await expect.poll(async () => isSeen(link), time).toBe(false);
  }
  // It can still be reached after the script of the page has hidden it
  await tabTo(page, link);
  await expect.poll(async () => isSeenWithFocus(link)).toBe(true);
});
