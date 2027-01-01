import { test, expect } from "@playwright/test";
import { config } from "../../general-config";

/*
 * Regression test for uPortal PR #2982 (https://github.com/uPortal-Project/uPortal/pull/2982).
 *
 * Pre-fix, common.less imported "../../../../webjars/bootstrap/less/bootstrap.less",
 * a path that no longer exists in the Bootstrap 5 webjar. Any custom skin
 * scaffolded via `./gradlew skinGenerate` therefore failed to compile,
 * producing no CSS file (or an empty one) under
 * /uPortal/media/skins/respondr/{skin}.css.
 *
 * The :overlays:uPortal:playwrightSkinFixture gradle task regenerates the
 * playwrightSkin scaffold from etc/skin/ on every playwrightRun, and
 * tomcatDeploy compiles its LESS into the deployed webapp. If common.less
 * regresses to a broken import path, this test fails before any browser
 * navigation happens.
 */
test("scaffolded custom skin compiles and is served", async ({ request }) => {
  const response = await request.get<unknown>(
    `${config.url}media/skins/respondr/playwrightSkin.css`,
  );
  expect(response.status(), "playwrightSkin.css must be served").toEqual(200);

  const body = await response.text();
  expect(body.length, "compiled CSS should not be empty").toBeGreaterThan(500);

  expect(
    body,
    "compiled CSS should reflect the common.less Bootstrap import (inlined selectors or pass-through @import)",
  ).toMatch(/--bs-|\.btn|@import\s+(?:url\()?["'][^"')]*bootstrap/);
});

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
