import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import { openPortlet, portletContent } from "../utils/ux-admin-utils";
import {
  expectLoginForm,
  loginViaUrl,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";

/*
 * Toggle Resources Aggregation: an administrator switches the skin between
 * one aggregated file per type and its single files. The setting belongs to
 * the whole portal and lasts until Tomcat restarts, so the tests run one
 * after another and each one leaves aggregation enabled, as it starts.
 * Specs that run in parallel meanwhile get pages with single skin files,
 * which look and work the same.
 */

const FNAME = "toggle-resources-aggregation";

const AGGREGATED_SKIN = /\.aggr\.min\.(css|js)"/;

function button(content: Locator, name: "Enable" | "Disable"): Locator {
  return content.getByRole("button", { name: `${name} Aggregation` });
}

async function expectState(
  content: Locator,
  state: "enabled" | "disabled",
): Promise<void> {
  await expect(content).toContainText(
    new RegExp(`CSS/JavaScript Aggregation is currently\\s+${state}`),
  );
}

async function toggle(
  page: Page,
  content: Locator,
  name: "Enable" | "Disable",
): Promise<void> {
  await waitForPortalRequestsToSettle(page);
  await button(content, name).click();
  await expectState(content, name === "Enable" ? "enabled" : "disabled");
}

/* The skin files that a freshly rendered portal page links to */
async function skinIsAggregated(page: Page): Promise<boolean> {
  const response = await page.request.get<unknown>(config.url);
  expect(response.status()).toEqual(200);
  return AGGREGATED_SKIN.test(await response.text());
}

test.describe("Toggle Resources Aggregation", () => {
  test.describe.configure({ mode: "serial" });

  test("an administrator disables and enables aggregation", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const content = await openPortlet(page, FNAME);
    await expectState(content, "enabled");
    await expect(button(content, "Enable")).toHaveCount(0);
    expect(await skinIsAggregated(page)).toBe(true);

    try {
      await toggle(page, content, "Disable");
      await expect(button(content, "Disable")).toHaveCount(0);
      expect(await skinIsAggregated(page)).toBe(false);

      // The setting is the portal's, so opening the page again shows it
      await openPortlet(page, FNAME);
      await expectState(content, "disabled");
    } finally {
      await openPortlet(page, FNAME);
      await toggle(page, content, "Enable");
    }
    expect(await skinIsAggregated(page)).toBe(true);
  });

  test("the permalink without a window state opens it", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(`${config.url}p/${FNAME}`);
    await expectState(portletContent(page, FNAME), "enabled");
  });

  for (const role of ["student", "staff", "faculty"] as const) {
    test(`${role} is sent to the home page instead`, async ({ page }) => {
      await loginViaUrl(page, config.users[role]);
      await page.goto(`${config.url}p/${FNAME}/max/render.uP`);
      await expect(page).toHaveURL(/redirectToDefault=true/);
      await expect(portletContent(page, FNAME)).toHaveCount(0);
    });
  }

  test("a guest gets the login form instead", async ({ page }) => {
    await trackPortalRequests(page);
    await page.goto(`${config.url}p/${FNAME}/max/render.uP`);
    await expectLoginForm(page);
    await expect(portletContent(page, FNAME)).toHaveCount(0);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the form works", async ({ page }) => {
      const { username, password } = config.users.admin;
      await page.goto(
        `${config.url}Login?userName=${username}&password=${password}`,
      );
      await page.goto(`${config.url}admin/${FNAME}`);
      const content = portletContent(page, FNAME);
      await button(content, "Disable").click();
      try {
        await expectState(content, "disabled");
        await expect(content.getByRole("status")).toContainText("was changed");
      } finally {
        await button(content, "Enable").click();
      }
      await expectState(content, "enabled");
    });
  });
});
