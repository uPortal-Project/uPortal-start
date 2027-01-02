import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { openPortlet } from "../utils/ux-admin-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { Period, PortalActivityPortlet } from "./portal-activity.page";

/*
 * What Portal Activity does today (ActivityController): the guest page shows
 * how many users are there now, and came today and yesterday, by group, and
 * what people search for. ADR 0012 in uPortal maps it to a server-rendered
 * page.
 *
 * The numbers depend on when the portal last counted its events, about once a
 * minute, so the tests check that they add up, not their values. Not covered:
 * the list of searches, which a new database fills only after that count.
 */
const PERIODS: Period[] = ["NOW", "TODAY", "YESTERDAY"];

test.describe("Portal Activity", () => {
  let admin: APIRequestContext;
  /** The portlets that the test published. */
  let published: string[];

  test.beforeEach(async ({ playwright }) => {
    published = [];
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
  });

  test.afterEach(async () => {
    for (const fname of published) await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("shows guests a count for each period that its groups don't exceed", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const activity = new PortalActivityPortlet(page);
    // The sign-in before the test appears after the next count
    await expect
      .poll(
        async () => {
          await page.goto(config.url);
          return activity.groups("TODAY").count();
        },
        { timeout: 180_000, intervals: [1000, 5000] },
      )
      .toBeGreaterThan(0);
    for (const period of PERIODS) {
      await expect(activity.total(period)).toHaveText(/^\d+$/);
      const total = Number(await activity.total(period).textContent());
      for (const row of await activity.groups(period).allInnerTexts()) {
        const count = /^\D+(\d+)$/.exec(row.trim())?.[1];
        expect(count, `${period}: ${row}`).toBeDefined();
        expect(Number(count)).toBeLessThanOrEqual(total);
      }
    }
    await expect(activity.searchesHeading).toBeVisible();
  });

  test("hides the counts and shows them again", async ({ page }) => {
    await page.goto(config.url);
    await waitForPortalRequestsToSettle(page);
    const activity = new PortalActivityPortlet(page);
    await expect(activity.total("TODAY")).toBeVisible();
    await activity.usersHeading.click();
    await expect(activity.total("TODAY")).toBeHidden();
    await activity.usersHeading.click();
    await expect(activity.total("TODAY")).toBeVisible();
  });

  test("leaves out the searches when it is set to", async ({ page }) => {
    const fname = uniqueFname("activity");
    published.push(fname);
    await publishPortlet(admin, {
      fname,
      title: "Activity without searches",
      portletName: "PortalActivity",
      preferences: {
        "PortalActivity.ActivityController.showSearches": "false",
      },
    });
    await loginViaUrl(page, config.users.admin);
    await openPortlet(page, fname);
    const activity = new PortalActivityPortlet(page, fname);
    await expect(activity.total("TODAY")).toBeVisible();
    await expect(activity.searchesHeading).toHaveCount(0);
  });
});
