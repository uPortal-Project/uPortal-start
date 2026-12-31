import AxeBuilder from "@axe-core/playwright";
import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import { openPortlet } from "../utils/ux-admin-utils";
import { loginViaUrl } from "../utils/ux-general-utils";

/*
 * The window that shows a portlet's settings (CONFIG mode) over the page
 * (modern-config-lightbox.js in uPortal), used with a keyboard only.
 *
 * configure-link.spec.ts covers how the Configure link of a portlet in a
 * region is reached.
 */
function settingsWindow(page: Page): Locator {
  return page.locator("#config-lightbox");
}

/**
 * Whether the element with the focus is the locator's or inside it, also in
 * the shadow root of an admin page.
 */
async function hasFocus(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    let current: Element | null | undefined = document.activeElement;
    while (current?.shadowRoot?.activeElement) {
      current = current.shadowRoot.activeElement;
    }
    while (current && current !== element) {
      const root = current.getRootNode();
      current =
        current.parentElement ??
        (root instanceof ShadowRoot ? root.host : undefined);
    }
    return current === element;
  });
}

/** Whether the element or one around it, also outside its shadow root, is inert. */
async function isInert(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    let current: Element | undefined = element;
    while (current) {
      if (current.closest("[inert]")) return true;
      const root = current.getRootNode();
      current = root instanceof ShadowRoot ? root.host : undefined;
    }
    return false;
  });
}

const BAR_TEXT = "rgb(255, 255, 255)";

/** Whether the X has its image, and the color it is drawn in. */
async function drawnX(
  close: Locator,
): Promise<{ image: boolean; color: string }> {
  return close.evaluate((element) => {
    const style = globalThis.getComputedStyle(element, "::before");
    return {
      image: style.maskImage.startsWith("url("),
      color: style.backgroundColor,
    };
  });
}

/** Press Tab until the element has the focus, as a keyboard user does. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 200; presses += 1) {
    if (await hasFocus(target)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the element");
}

/** The open window has a role, a name and the focus, and is all there is. */
async function expectUsable(
  page: Page,
  name: string,
  link: Locator,
): Promise<void> {
  const window = page.getByRole("dialog", { name, exact: true });
  await expect(window).toHaveAttribute("aria-modal", "true");
  await expect.poll(async () => hasFocus(window)).toBe(true);
  expect(await isInert(link)).toBe(true);
  for (let presses = 0; presses < 30; presses += 1) {
    await page.keyboard.press("Tab");
    expect(await hasFocus(window), `after ${presses + 1} times Tab`).toBe(true);
  }
}

test.describe("The window with a portlet's settings", () => {
  test("opens, keeps the focus and gives it back", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const content = await openPortlet(page, "portal-administration");
    const link = content.getByRole("link", { name: "Manage This Skin" });
    const window = settingsWindow(page);
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/action.uP")) {
        posts.push(request.url());
      }
    });

    await tabTo(page, link);
    await page.keyboard.press("Enter");
    const cancel = window.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeVisible();
    await expectUsable(page, "Manage This Skin", link);
    const results = await new AxeBuilder({ page })
      .include("#config-lightbox")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);

    await tabTo(page, cancel);
    await page.keyboard.press("Enter");
    await expect(window).toBeHidden();
    await expect(link).toBeFocused();
    expect(posts).toEqual([]);

    // The page works again, and so does the window
    await page.keyboard.press("Enter");
    await expect(cancel).toBeVisible();
    await expect.poll(async () => hasFocus(window)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(window).toBeHidden();
    await expect(link).toBeFocused();
    await expect(page.locator("[inert]")).toHaveCount(0);
  });

  test("works for a portlet whose Cancel submits a form", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const portlet = page.locator("section.up-portlet-wrapper.legal-footer");
    const link = portlet.locator("a.configure");
    await tabTo(page, link);
    await page.keyboard.press("Enter");

    const window = settingsWindow(page);
    await expect(window.locator("form").first()).toBeVisible();
    await expectUsable(page, "Configure: Legal Footer", link);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Escape");
    await expect(window).toBeHidden();
    await expect(link).toBeFocused();

    await page.keyboard.press("Enter");
    const cancel = window.locator("button[name='cancel']");
    // The window takes the focus once it has faded in, also from its button
    await expect.poll(async () => hasFocus(window)).toBe(true);
    await tabTo(page, cancel);
    await Promise.all([
      page.waitForEvent("load"),
      page.keyboard.press("Enter"),
    ]);
    await expect(window).toBeHidden();
    await expect(portlet).toBeVisible();
  });

  // The order holds after a script with src. In Firefox it isn't sure after one
  // without src that imports a file (theme-and-skins.md in uPortal).
  test("runs the module scripts of a form in their order, each time", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const portlet = page.locator("section.up-portlet-wrapper.legal-footer");
    const link = portlet.locator("a.configure");
    const address = (await link.getAttribute("data-lightbox-url")) ?? "";
    await page.route(
      (url) => url.pathname === new URL(address, page.url()).pathname,
      (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<form><output></output></form>
            <script type="module" src="${config.url}first.js"></script>
            <script type="module" nonce="n1">
              const script = document.querySelector("#config-lightbox script[nonce]");
              const {dataset} = document.body;
              dataset.runs = Number(dataset.runs ?? 0) + 1;
              document.querySelector("#config-lightbox output").value =
                [dataset.first, script.nonce, dataset.runs].join(" ");
            </script>
            <script>document.body.dataset.classic = "ran";</script>`,
        }),
    );
    await page.route("**/first.js", async (route) => {
      // Later than the second script, unless that one waits
      await new Promise((resolve) => {
        globalThis.setTimeout(resolve, 300);
      });
      await route.fulfill({
        contentType: "text/javascript",
        body: 'document.body.dataset.first = "first";',
      });
    });

    const window = settingsWindow(page);
    await link.focus();
    for (const opening of [1, 2]) {
      await page.keyboard.press("Enter");
      await expect(window.locator("output")).toHaveText(`first n1 ${opening}`);
      await expect.poll(async () => hasFocus(window)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(window).toBeHidden();
      await expect(link).toBeFocused();
    }
    await expect(page.locator("body")).not.toHaveAttribute("data-classic");
  });

  test("gives the focus to the portlet when the link is gone", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const portlet = page.locator("section.up-portlet-wrapper.legal-footer");
    const link = portlet.locator("a.configure");
    await tabTo(page, link);
    await page.keyboard.press("Enter");
    const window = settingsWindow(page);
    await expect(window.locator("form").first()).toBeVisible();
    // Escape does nothing until the window has faded in and has the focus
    await expect.poll(async () => hasFocus(window)).toBe(true);
    await link.evaluate((element) => {
      element.remove();
    });
    await page.keyboard.press("Escape");
    await expect(window).toBeHidden();
    await expect(portlet).toBeFocused();
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 320, height: 568 } });

    for (const fname of [
      "dynamic-respondr-skin",
      "portal-logo",
      "legal-footer",
    ]) {
      test(`fits the screen for ${fname}`, async ({ page }) => {
        await loginViaUrl(page, config.users.admin);
        const portlet = page.locator(`section.up-portlet-wrapper.${fname}`);
        await tabTo(page, portlet.locator("a.configure"));
        await page.keyboard.press("Enter");
        const window = settingsWindow(page);
        await expect(window.locator("form").first()).toBeVisible();

        await expect.poll(async () => hasFocus(window)).toBe(true);
        const close = window.getByRole("button", { name: "Close" });
        // The title bar of a site's own skin
        await window.locator(".modal-header").evaluate((element, color) => {
          element.style.color = color;
        }, BAR_TEXT);
        for (const direction of ["ltr", "rtl"]) {
          await page.evaluate((value) => {
            document.documentElement.dir = value;
          }, direction);
          await expect(close).toBeInViewport({ ratio: 1 });
          expect(await drawnX(close)).toEqual({ image: true, color: BAR_TEXT });
          await expect(window.locator(".modal-title")).toBeInViewport({
            ratio: 1,
          });
          expect(
            await window.evaluate(
              (element) => element.scrollWidth - element.clientWidth,
            ),
          ).toBe(0);
          // The X is at the end of the title bar
          const distance = await close.evaluate((element, atRight) => {
            const box = element.getBoundingClientRect();
            return atRight
              ? document.documentElement.clientWidth - box.right
              : box.left;
          }, direction === "ltr");
          expect(distance).toBeLessThan(20);
        }
        await close.click();
        await expect(window).toBeHidden();
      });
    }
  });
});
