import { Locator, Page } from "@playwright/test";
import { config } from "../../../general-config";
import {
  clickToLoad,
  openPortlet,
  portletContent,
} from "../../utils/ux-admin-utils";
import { waitForPortalRequestsToSettle } from "../../utils/ux-general-utils";

/* The form that configures a portlet of the Dynamic Respondr Skin type. */
export class DynamicSkinConfigPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page, fname: string): Promise<DynamicSkinConfigPage> {
    await waitForPortalRequestsToSettle(page);
    await page.goto(`${config.url}p/${fname}/max/render.uP?pCm=config`);
    return new DynamicSkinConfigPage(page, portletContent(page, fname));
  }

  private field(name: string): Locator {
    return this.content.locator(`[name="PREF${name}"]`);
  }

  get enabled(): Locator {
    return this.field("dynamicSkinEnabled");
  }

  get skin(): Locator {
    return this.field("dynamicSkinName");
  }

  /** One of the six colors. The first is the primary one, the third the links. */
  color(number: number): Locator {
    return this.field(`color${number}`);
  }

  /** Every copy of the form on the page. */
  get copies(): Locator {
    return this.page.locator('form:has([name="PREFdynamicSkinName"])');
  }

  async save(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Save" }),
    );
  }

  async cancel(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Cancel" }),
    );
  }
}

/**
 * The skins' style sheets that a page with the portlet loads, by address. The
 * portlet adds its own to the page's head.
 */
export async function skinStyles(
  page: Page,
  fname: string,
): Promise<Map<string, string>> {
  await openPortlet(page, fname);
  const addresses = await page
    .locator("head link[rel='stylesheet'][href*='/skins/respondr/']")
    .evaluateAll((links: HTMLLinkElement[]) => links.map((link) => link.href));
  const styles = new Map<string, string>();
  for (const [index, address] of addresses.entries()) {
    const response = await page.request.get<unknown>(address);
    if (response.ok())
      styles.set(`${index}: ${address}`, await response.text());
  }
  return styles;
}

/** The colors of the page, wherever the skin has them from. */
export async function pageColors(page: Page): Promise<Record<string, string>> {
  // Drawn, because the browser reports a shade as color(srgb ...)
  const css = (selector: string, property: string): Promise<string> =>
    page
      .locator(selector)
      .first()
      .evaluate((element, name) => {
        const canvas = document.createElement("canvas").getContext("2d");
        if (canvas === null) throw new Error("No canvas");
        canvas.fillStyle = globalThis
          .getComputedStyle(element)
          .getPropertyValue(name);
        canvas.fillRect(0, 0, 1, 1);
        const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
        return `rgb(${red}, ${green}, ${blue})`;
      }, property);
  return {
    header: await css(".portal-header", "background-color"),
    tabs: await css(".portal-nav", "background-color"),
    link: await page.evaluate(() => {
      const link = document.createElement("a");
      link.href = "#";
      document.querySelector("#portalPageBody")?.append(link);
      const { color } = globalThis.getComputedStyle(link);
      link.remove();
      return color;
    }),
    footer: await css("#region-footer-first", "background-color"),
  };
}

/**
 * The contrast of each visible text with the color behind it, as WCAG 2 has
 * it. axe leaves out the page tabs, which overlap each other.
 */
export async function textContrasts(
  page: Page,
  selectors: string[],
): Promise<{ text: string; contrast: number }[]> {
  return page.locator(selectors.join(", ")).evaluateAll((elements) => {
    const canvas = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    if (canvas === null) throw new Error("No canvas");
    // Draws the colors from the page to the element over each other
    const luminance = (colors: string[]): number => {
      canvas.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue] = Array.from(
        canvas.getImageData(0, 0, 1, 1).data,
        (value) => {
          const part = value / 255;
          return part <= 0.040_45
            ? part / 12.92
            : ((part + 0.055) / 1.055) ** 2.4;
        },
      );
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    return elements
      .filter((element) => element.checkVisibility())
      .map((element) => {
        const backgrounds: string[] = [];
        for (
          let behind: Element | null = element;
          behind !== null;
          behind = behind.parentElement
        )
          backgrounds.unshift(
            globalThis.getComputedStyle(behind).backgroundColor,
          );
        const { color } = globalThis.getComputedStyle(element);
        const [dark, light] = [
          luminance(["white", ...backgrounds]),
          luminance(["white", ...backgrounds, color]),
        ].toSorted((one, other) => one - other);
        return {
          text: (element.textContent ?? "").trim(),
          contrast: (light + 0.05) / (dark + 0.05),
        };
      });
  });
}
