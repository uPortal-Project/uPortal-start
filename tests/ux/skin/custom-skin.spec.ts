import { test, expect } from "@playwright/test";
import { config } from "../../general-config";

/*
 * A skin from `./gradlew skinGenerate` is plain CSS on top of uPortal's. The
 * same fixture task writes one from the templates in etc/skin/. Here it takes
 * the place of uPortal's skin on a page, and a color is set as a site would.
 */
for (const suffix of ["", "-rtl"]) {
  test(`scaffolded skin in plain CSS works (skin${suffix}.css)`, async ({
    page,
  }) => {
    await page.goto(config.url);
    const header = page.locator(".portal-header");
    await expect(header).toHaveCSS("background-color", "rgb(64, 101, 176)");

    await page.evaluate(async (file) => {
      const link = document.querySelector<HTMLLinkElement>(
        'link[href*="/media/skins/respondr/defaultSkin"]',
      );
      if (link === null) throw new Error("The page has no skin");
      const loaded = new Promise<void>((resolve, reject) => {
        link.addEventListener("load", () => resolve());
        link.addEventListener("error", () => reject(new Error(`No ${file}`)));
      });
      link.href = link.href.replace(/defaultSkin.*$/, file);
      await loaded;
    }, `playwrightCssSkin${suffix}.css`);
    await expect(header, "uPortal's own rules apply").toHaveCSS(
      "background-color",
      "rgb(64, 101, 176)",
    );

    await page.addStyleTag({ content: ":root { --up-color1: #7a1f2b; }" });
    await expect(header).toHaveCSS("background-color", "rgb(122, 31, 43)");
  });
}
