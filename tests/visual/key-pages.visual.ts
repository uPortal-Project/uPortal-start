import { test, expect, Page } from "@playwright/test";
import { config } from "../general-config";
import {
  loginViaUrl,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "../ux/utils/ux-general-utils";

/*
 * Visual snapshots of the key pages (MOD-D29), compared with the images in
 * snapshots/<project>/ within the tolerance in visual-pw.config.ts. The
 * portal chrome (header, navigation, layout, portlet title bars) is
 * compared everywhere; on the dashboards the portlet bodies are masked,
 * because they show live data (news feeds, dates, who is online). The
 * maximised portlet is static content and compared whole.
 *
 * Re-baseline after an intended change: see docs/browser-a11y-tests.md.
 */

/*
 * The Calendar lists the events of the coming days, so its height follows the
 * date and moves what is below it. This is its height in the snapshots.
 */
const CALENDAR_STYLE = `.up-portlet-wrapper:has(.portlet-title a[title="Calendar"])
  .up-portlet-content-wrapper { height: 238px; overflow: hidden; }`;

interface KeyPage {
  name: string;
  user?: keyof typeof config.users;
  path: string;
  maskPortletContent: boolean;
  /** Shows late, and the page's height depends on it */
  content?: string;
}

const KEY_PAGES: KeyPage[] = [
  {
    name: "guest-welcome",
    path: "f/welcome/normal/render.uP",
    maskPortletContent: true,
  },
  { name: "student-home", user: "student", path: "", maskPortletContent: true },
  {
    name: "admin-home",
    user: "admin",
    path: "",
    maskPortletContent: true,
    content: "esco-content-grid .portlet-card-title",
  },
  {
    name: "admin-portlet-manager",
    user: "admin",
    path: "p/portlet-admin/max/render.uP",
    maskPortletContent: true,
  },
  {
    name: "student-maximized-portlet",
    user: "student",
    path: "p/what-is-uportal/max/render.uP",
    maskPortletContent: false,
  },
];

async function open(page: Page, keyPage: KeyPage): Promise<void> {
  if (keyPage.user === undefined) {
    await trackPortalRequests(page);
    await page.goto(`${config.url}${keyPage.path}`);
  } else {
    await loginViaUrl(page, config.users[keyPage.user]);
    // The sign-in leads to the home page
    if (keyPage.path !== "") await page.goto(`${config.url}${keyPage.path}`);
    // The web components load their data from the REST API after the page
    await expect(page.locator("notification-icon .count")).toBeVisible();
  }
  await waitForPortalRequestsToSettle(page);
  if (keyPage.content) {
    await expect(page.locator(keyPage.content).first()).toBeVisible();
  }
  await page.evaluate(async () => document.fonts.ready);
}

test.describe("Visual snapshots", () => {
  for (const keyPage of KEY_PAGES) {
    test(keyPage.name, async ({ page }) => {
      await open(page, keyPage);
      await page.addStyleTag({ content: CALENDAR_STYLE });
      const mask = keyPage.maskPortletContent
        ? [page.locator(".up-portlet-content-wrapper")]
        : [];
      await expect(page).toHaveScreenshot(`${keyPage.name}.png`, {
        mask,
        animations: "disabled",
        caret: "hide",
      });
    });
  }
});
