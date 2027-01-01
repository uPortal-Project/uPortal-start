import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { openPortlet } from "../utils/ux-admin-utils";
import {
  deletePortlet,
  exportedPortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import {
  DynamicSkinConfigPage,
  pageColors,
  skinStyles,
  textContrasts,
} from "./pages/dynamic-skin.page";

/*
 * The form of Dynamic Respondr Skin (DynamicRespondrSkinConfigController): an
 * administrator chooses a skin and, with dynamic skins on, its colors. The
 * portlet links the skin's style sheet and writes the colors into the page as
 * CSS variables. ADR 0012 in uPortal maps the form to a server-rendered admin
 * page.
 *
 * The portal's own skin portlet is on every page, so each test publishes a
 * second one, which only its own page shows.
 */
const MAROON = [
  "#7a0019",
  "#ffcc33",
  "#0a4d8c",
  "#eeeeee",
  "#1b1b1b",
  "#cccccc",
];
const LIGHT = [
  "#ffe066",
  "#f0f0f0",
  "#88bbff",
  "#444444",
  "#f5f5f5",
  "#cccccc",
];
// Neither white nor black can be read on all of its shades
const GREEN = [
  "#2e8b57",
  "#4d7fc4",
  "#005aa9",
  "#adadad",
  "#555555",
  "#e5e5e5",
];
const STANDARD = [
  "#4065b0",
  "#f68923",
  "#005aa9",
  "#adadad",
  "#333333",
  "#e5e5e5",
];
const COLORS = [
  "#111111",
  "#222222",
  "#333333",
  "#444444",
  "#555555",
  "#666666",
];

/** The text in the header, the page tabs and the footers has enough contrast. */
async function expectReadable(page: Page, state: string): Promise<void> {
  const texts = await textContrasts(page, [
    ".portal-header a, .portal-header .user-name, .portal-logo",
    "#portalNavigationList a.portal-navigation-link",
    "#region-footer-first a, #region-footer-second",
  ]);
  expect(
    texts.filter(({ contrast }) => contrast < 4.5),
    state,
  ).toEqual([]);
  // Otherwise nothing was measured
  expect(texts.length, state).toBeGreaterThan(8);
}

test.describe("Dynamic Respondr Skin", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let fname: string;

  /** The value that the portlet's definition has for a preference. */
  async function stored(preference: string): Promise<string | undefined> {
    const xml = await exportedPortlet(admin, fname);
    return new RegExp(
      `<name>${preference}</name>[\\S\\s]*?<value>([^<]*)</value>`,
    ).exec(xml)?.[1];
  }

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("skin");
    await publishPortlet(admin, {
      fname,
      title: "Skin of a spec",
      portletName: "DynamicRespondrSkin",
    });
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("shows the settings", async ({ page }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await expect(form.enabled).not.toBeChecked();
    await expect(form.skin).toHaveValue("defaultSkin");
    await expect(form.color(1)).toHaveValue(/^#4065b0$/i);
    await expect(form.color(3)).toHaveValue(/^#005aa9$/i);
  });

  test("shows the form once, with the skin", async ({ page }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await expect(form.copies).toHaveCount(1);
    expect(await pageColors(page)).toHaveProperty(
      "header",
      "rgb(64, 101, 176)",
    );
  });

  test("shows the colors while they are on", async ({ page }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await expect(form.color(1)).toBeHidden();
    await form.enabled.check();
    await expect(form.color(1)).toBeVisible();
    await form.enabled.uncheck();
    await expect(form.color(1)).toBeHidden();
  });

  test("stores the settings", async ({ page }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await form.enabled.check();
    for (const [index, color] of COLORS.entries())
      await form.color(index + 1).fill(color);
    await form.save();

    expect(await stored("PREFdynamicSkinEnabled")).toBe("true");
    for (const [index, color] of COLORS.entries())
      expect(await stored(`PREFcolor${index + 1}`)).toBe(color);

    const again = await DynamicSkinConfigPage.open(page, fname);
    await expect(again.enabled).toBeChecked();
    for (const [index, color] of COLORS.entries())
      await expect(again.color(index + 1)).toHaveValue(color);
  });

  test("stores nothing after Cancel", async ({ page }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await form.enabled.check();
    await form.color(1).fill("#123456");
    await form.cancel();

    expect(await stored("PREFdynamicSkinEnabled")).not.toBe("true");
    const again = await DynamicSkinConfigPage.open(page, fname);
    await expect(again.enabled).not.toBeChecked();
  });

  async function choose(page: Page, colors: string[]): Promise<void> {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await form.enabled.check();
    for (const [index, color] of colors.entries())
      await form.color(index + 1).fill(color);
    await form.save();
  }

  test("a page has the stored colors", async ({ page }) => {
    // The portal's own skin portlet adds the skin's style sheet too
    expect(await skinStyles(page, fname)).toHaveProperty("size", 2);
    const before = await pageColors(page);

    await choose(page, MAROON);
    expect(await skinStyles(page, fname)).toHaveProperty("size", 2);
    expect(await pageColors(page)).toEqual({
      header: "rgb(122, 0, 25)",
      tabs: "rgb(96, 0, 20)",
      link: "rgb(10, 77, 140)",
      footer: "rgb(27, 27, 27)",
    });

    // The colors of the form before anybody changed them
    await choose(page, STANDARD);
    await openPortlet(page, fname);
    expect(await pageColors(page)).toEqual(before);

    await choose(page, MAROON);
    const form = await DynamicSkinConfigPage.open(page, fname);
    await form.enabled.uncheck();
    await form.save();
    await openPortlet(page, fname);
    expect(await pageColors(page)).toEqual(before);
  });

  test("text on dark, light and other colors is readable", async ({ page }) => {
    test.slow();
    for (const colors of [MAROON, LIGHT, STANDARD, GREEN]) {
      await choose(page, colors);
      await page.goto(`${config.url}p/${fname}/max/render.uP`);
      const tabs = page.locator(".portal-nav a.portal-navigation-link");
      await expectReadable(page, `${colors.join(" ")}, at rest`);
      for (const [name, tab] of [
        ["the first tab", tabs.first()],
        ["the last tab", tabs.last()],
      ] as const) {
        await tab.hover();
        await expectReadable(page, `${colors.join(" ")}, pointer on ${name}`);
        await page.mouse.move(0, 700);
        await tab.focus();
        await expectReadable(page, `${colors.join(" ")}, focus on ${name}`);
      }
    }
  });

  test("warns about links that are hard to read", async ({ page }) => {
    const warning = "hard to read on a white background";
    await choose(page, LIGHT);
    const light = await DynamicSkinConfigPage.open(page, fname);
    await expect(light.color(3).locator("xpath=..")).toContainText(warning);
    await choose(page, STANDARD);
    const standard = await DynamicSkinConfigPage.open(page, fname);
    await expect(standard.color(3).locator("xpath=..")).not.toContainText(
      warning,
    );
  });
});
