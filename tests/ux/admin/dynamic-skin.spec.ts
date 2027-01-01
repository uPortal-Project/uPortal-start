import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { defect } from "../utils/known-defect";
import {
  deletePortlet,
  exportedPortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { DynamicSkinConfigPage, skinStyles } from "./pages/dynamic-skin.page";

/*
 * What the form of Dynamic Respondr Skin does today
 * (DynamicRespondrSkinConfigController): an administrator chooses a skin and,
 * with dynamic skins on, its colors. The portlet then adds the skin's style
 * sheet to the page. ADR 0012 in uPortal maps the form
 * to a server-rendered admin page.
 *
 * Known defects:
 * - The form is on the page twice. The portlet also writes it into the page's
 *   head, where the browser moves it above the portal's header.
 * - The colors are always shown. The page hides them with the class "hidden",
 *   which Bootstrap 5 doesn't have.
 * - With dynamic skins on, the page gets no style sheet at all. The portlet
 *   compiles LESS, but the skins of uPortal have no LESS now. An
 *   administrator who turns dynamic skins on for the portal's own skin portlet
 *   takes the style away from every page. The last test records it.
 *
 * The portal's own skin portlet is on every page, so each test publishes a
 * second one, which only its own page shows.
 */
const COLORS = [
  "#111111",
  "#222222",
  "#333333",
  "#444444",
  "#555555",
  "#666666",
];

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
    await expect(form.color(3)).toHaveValue(/^#428bca$/i);
  });

  test("shows the form twice, and colors that have no effect (defect)", async ({
    page,
  }) => {
    const form = await DynamicSkinConfigPage.open(page, fname);
    await expect(
      form.copies,
      defect("Skins", "expect one form, and find its fields by their labels"),
    ).toHaveCount(2);
    await expect(form.enabled).not.toBeChecked();
    await expect(
      form.color(1),
      defect("Skins", "expect hidden colors until dynamic skins are on"),
    ).toBeVisible();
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

  test("loads no style sheet with dynamic skins on (defect)", async ({
    page,
  }) => {
    // The portal's own skin portlet adds the skin's style sheet too
    const before = await skinStyles(page, fname);
    expect(before.size).toBe(2);

    const form = await DynamicSkinConfigPage.open(page, fname);
    await form.enabled.check();
    await form.save();
    const after = await skinStyles(page, fname);
    expect(
      after.size,
      defect("Skins", "expect two style sheets, one with the stored colors"),
    ).toBe(1);
  });
});
