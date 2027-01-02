import { test, expect, Page } from "@playwright/test";
import { config } from "../general-config";
import {
  loginViaUrl,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "../ux/utils/ux-general-utils";
import { baseline } from "./baseline";
import { WIDTHS, expectLayoutAsRecorded } from "./layout-checks";

/*
 * The layout checks of layout-checks.ts (MOD-D52) on every tab of each
 * quickstart user, the login page, each web component maximized and the
 * main admin pages, at the six standard widths. Each problem the pages have
 * today is in baseline.ts under "<page> <width>"; a problem that isn't
 * recorded fails the test. Re-record a page by copying the "observed" JSON
 * that the test attaches into baseline.ts (docs/layout-tests.md).
 */

/* A height that goes with each width: phone, phone, tablet, laptop, laptop, desktop */
const HEIGHTS: Record<(typeof WIDTHS)[number], number> = {
  320: 568,
  390: 844,
  768: 1024,
  1024: 768,
  1366: 768,
  1920: 1080,
};

interface Visitor {
  name: string;
  user?: keyof typeof config.users;
  /* pages besides the tabs: name -> path under the portal */
  pages: Record<string, string>;
}

const VISITORS: Visitor[] = [
  { name: "guest", pages: { login: "p/login" } },
  {
    name: "student",
    user: "student",
    pages: {
      "favorites max": "p/favorites/max/render.uP",
      "popular-portlets max": "p/popular-portlets/max/render.uP",
    },
  },
  { name: "staff", user: "staff", pages: {} },
  { name: "faculty", user: "faculty", pages: {} },
  {
    name: "admin",
    user: "admin",
    pages: {
      "portlet-admin": "p/portlet-admin/max/render.uP",
      permissionsmanager: "p/permissionsmanager/max/render.uP",
      groupsmanager: "p/groupsmanager/max/render.uP",
      "user-administration": "admin/user-administration",
      "user-administration find": "admin/user-administration/find?q=student",
      "user-administration user":
        "admin/user-administration/user?username=student",
      "user-administration edit":
        "admin/user-administration/user/edit?username=student",
      "user-administration delete":
        "admin/user-administration/user/delete?username=student",
      "user-administration permissions":
        "admin/user-administration/user/permissions?username=student",
      "toggle-resources-aggregation": "admin/toggle-resources-aggregation",
      "cache-manager": "admin/cache-manager",
      "cache-manager statistics":
        "admin/cache-manager/statistics?cache=org.apereo.portal.portlets.sqlquery.SqlQueryPortletController.queryResults",
      "cache-manager empty":
        "admin/cache-manager/empty?cache=org.apereo.portal.portlets.sqlquery.SqlQueryPortletController.queryResults",
      "cache-manager empty-all": "admin/cache-manager/empty-all",
      "portal-administration": "admin/portal-administration",
      "attribute-swapper": "admin/AttributeSwapper?username=student",
      "person-lookup": "admin/AttributeSwapper/person?q=student",
      "fragment-admin": "admin/fragment-admin",
      "fragment-admin-exit": "admin/fragment-admin-exit",
      "fragment-audit": "admin/fragment-audit",
      "tenant-manager": "admin/tenant-manager",
      "tenant-manager-add": "admin/tenant-manager/add",
      translator: "admin/translator",
      "translator-portlet": "admin/translator/portlet/fr_FR/calendar",
      "translator-message": "admin/translator/message/fr_FR",
    },
  },
];

/* The visitor's tabs as name -> URL, read from the tab bar */
async function tabs(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const result: Record<string, string> = {};
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      "#portalNavigationList a.portal-navigation-link",
    )) {
      const name = (link.getAttribute("title") ?? link.textContent ?? "")
        .trim()
        .toLowerCase()
        .replaceAll(/\s+/g, "-");
      result[`tab ${name}`] = link.href;
    }
    return result;
  });
}

/*
 * The calendar's mini view fetches its events after the page has loaded, from
 * feeds on the internet. Where they answer (CI) its event list spills at phone
 * widths; where they don't, the list says "No events". The feed is fixed here
 * so the list is the same in every run: one all-day event tomorrow, as the
 * quickstart's US holidays calendar gave in CI.
 */
const CALENDAR_EVENTS = {
  dateMap: {
    tomorrow: [
      { event: { allDay: true, summary: "Columbus Day" }, colorIndex: 0 },
    ],
  },
  dateNames: { tomorrow: "Tomorrow" },
  errors: [],
};

async function serveCalendarEvents(page: Page): Promise<void> {
  await page.route(/\/p\/calendar\.[^/?]+\/[^?]*\.resource\.uP/, (route) =>
    route.fulfill({ json: CALENDAR_EVENTS }),
  );
}

async function open(page: Page, url: string): Promise<void> {
  const response = await page.goto(url);
  // An error page has no layout problems either
  expect(response?.status(), url).toBe(200);
  await waitForPortalRequestsToSettle(page);
}

/* Signs the visitor in (a guest just opens the portal) */
async function arrive(page: Page, visitor: Visitor): Promise<void> {
  if (visitor.user === undefined) {
    await trackPortalRequests(page);
    await open(page, config.url);
  } else {
    await loginViaUrl(page, config.users[visitor.user]);
  }
}

for (const width of WIDTHS) {
  test.describe(`Layout at ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHTS[width] } });

    for (const visitor of VISITORS) {
      test(visitor.name, async ({ page }, testInfo) => {
        test.setTimeout(300_000);
        await serveCalendarEvents(page);
        await arrive(page, visitor);
        const urls: Record<string, string> = { ...(await tabs(page)) };
        for (const [name, path] of Object.entries(visitor.pages)) {
          urls[name] = `${config.url}${path}`;
        }
        for (const [name, url] of Object.entries(urls)) {
          await open(page, url);
          await expectLayoutAsRecorded(
            page,
            `${visitor.name} ${name} ${width}`,
            baseline,
            testInfo,
          );
        }
      });
    }
  });
}
