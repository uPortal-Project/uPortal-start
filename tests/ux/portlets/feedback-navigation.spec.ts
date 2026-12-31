import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";

/*
 * The icon is one of Font Awesome, which the skin loads from the portal. It was
 * a font from Google, which each page with this portlet waited for.
 */
test("the feedback link has an icon from the portal", async ({ page }) => {
  const iconFonts: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("Material+Icons")) {
      iconFonts.push(request.url());
    }
  });
  await loginViaUrl(page, config.users.student);

  const link = page.getByRole("link", {
    name: "Your feedback is important to us!",
  });
  await expect(link).toBeVisible();
  const icon = link.locator("xpath=following-sibling::i");
  await expect(icon).toHaveCSS("font-family", "FontAwesome");
  // The font's file arrived too, not only its style sheet
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some(
          (font) =>
            font.family.includes("FontAwesome") && font.status === "loaded"
        )
      )
    )
    .toBe(true);
  expect(iconFonts).toEqual([]);
});
