import { test, expect, Page } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";

/*
 * A page's load event waits for every style sheet, font, script and picture. A
 * link to another host makes each page wait for that host, and tells it who
 * visits the portal. Fonts from Google did that on every page, and a test timed
 * out whenever Google didn't answer.
 */
function requestsToOtherHosts(page: Page): string[] {
  const portal = new URL(config.url).host;
  const found: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.host !== portal) {
      found.push(request.url());
    }
  });
  return found;
}

test.describe("Pages load from the portal alone", () => {
  test("guest", async ({ page }) => {
    const found = requestsToOtherHosts(page);
    await page.goto(`${config.url}f/welcome/normal/render.uP`);
    await expect(page.locator("#portalCASLoginLink")).toBeVisible();
    expect(found).toEqual([]);
  });

  for (const role of ["student", "faculty", "staff", "admin"] as const) {
    test(role, async ({ page }) => {
      const found = requestsToOtherHosts(page);
      await loginViaUrl(page, config.users[role]);
      expect(found).toEqual([]);
    });
  }
});
