import { test, expect, Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { config } from "../general-config";
import {
  loginViaUrl,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "../ux/utils/ux-general-utils";
import { baseline } from "./baseline";

/*
 * Accessibility ratchet (MOD-D29): axe-core on the key pages. The
 * violations 5.17 has today are recorded in baseline.json by page, rule
 * and node; a violation that is not recorded fails the test, and one that
 * is recorded but gone is reported so the baseline can be tightened.
 *
 * A node is axe's CSS selector for the element, with every run of digits
 * replaced by "#", because portlet window and layout node ids differ
 * between portals. Re-record a page by copying the "observed" JSON that a
 * failing test prints into baseline.ts (docs/browser-a11y-tests.md).
 */

interface KeyPage {
  name: string;
  user?: keyof typeof config.users;
  path: string;
}

const KEY_PAGES: KeyPage[] = [
  { name: "guest-welcome", path: "f/welcome/normal/render.uP" },
  { name: "student-home", user: "student", path: "" },
  { name: "staff-home", user: "staff", path: "" },
  { name: "faculty-home", user: "faculty", path: "" },
  { name: "admin-home", user: "admin", path: "" },
  {
    name: "admin-portlet-manager",
    user: "admin",
    path: "p/portlet-admin/max/render.uP",
  },
  {
    name: "admin-permissions",
    user: "admin",
    path: "p/permissionsmanager/max/render.uP",
  },
  {
    name: "admin-groups",
    user: "admin",
    path: "p/groupsmanager/max/render.uP",
  },
  {
    name: "admin-users",
    user: "admin",
    path: "p/user-administration/max/render.uP",
  },
  {
    name: "admin-users-find",
    user: "admin",
    path: "admin/user-administration/find?q=student",
  },
  {
    name: "admin-users-user",
    user: "admin",
    path: "admin/user-administration/user?username=student",
  },
  {
    name: "admin-users-edit",
    user: "admin",
    path: "admin/user-administration/user/edit?username=student",
  },
  {
    name: "admin-users-permissions",
    user: "admin",
    path: "admin/user-administration/user/permissions?username=student",
  },
  {
    name: "admin-users-layout",
    user: "admin",
    path: "admin/user-administration/user/layout?username=student",
  },
  {
    name: "admin-users-delete",
    user: "admin",
    path: "admin/user-administration/user/delete?username=student",
  },
  {
    // The admin pages have their own Bootstrap 6 stylesheet
    name: "admin-toggle-resources-aggregation",
    user: "admin",
    path: "admin/toggle-resources-aggregation",
  },
  {
    name: "admin-cache-manager",
    user: "admin",
    path: "admin/cache-manager",
  },
  {
    name: "admin-cache-manager-statistics",
    user: "admin",
    path: "admin/cache-manager/statistics?cache=org.apereo.portal.portlets.sqlquery.SqlQueryPortletController.queryResults",
  },
  {
    name: "admin-cache-manager-empty",
    user: "admin",
    path: "admin/cache-manager/empty?cache=org.apereo.portal.portlets.sqlquery.SqlQueryPortletController.queryResults",
  },
  {
    name: "admin-cache-manager-empty-all",
    user: "admin",
    path: "admin/cache-manager/empty-all",
  },
  {
    name: "admin-portal-administration",
    user: "admin",
    path: "admin/portal-administration",
  },
  {
    // With the values of a person who was looked up
    name: "admin-attribute-swapper",
    user: "admin",
    path: "admin/AttributeSwapper?username=student",
  },
  {
    name: "admin-person-lookup",
    user: "admin",
    path: "admin/AttributeSwapper/person?q=student",
  },
  {
    name: "admin-fragment-administration",
    user: "admin",
    path: "admin/fragment-admin",
  },
  {
    name: "admin-fragment-administration-exit",
    user: "admin",
    path: "admin/fragment-admin-exit",
  },
  {
    name: "admin-fragment-audit",
    user: "admin",
    path: "admin/fragment-audit",
  },
  {
    name: "admin-tenant-manager",
    user: "admin",
    path: "admin/tenant-manager",
  },
  {
    name: "admin-tenant-manager-add",
    user: "admin",
    path: "admin/tenant-manager/add",
  },
  {
    name: "admin-translator",
    user: "admin",
    path: "admin/translator",
  },
  {
    name: "admin-translator-portlet",
    user: "admin",
    path: "admin/translator/portlet/fr_FR/calendar",
  },
  {
    name: "admin-translator-message",
    user: "admin",
    path: "admin/translator/message/fr_FR",
  },
  {
    name: "student-maximized-portlet",
    user: "student",
    path: "p/what-is-uportal/max/render.uP",
  },
];

const normalize = (target: string): string => target.replaceAll(/\d+/g, "#");
const byText = (a: string, b: string): number => a.localeCompare(b);

async function open(page: Page, keyPage: KeyPage): Promise<void> {
  await (keyPage.user === undefined
    ? trackPortalRequests(page)
    : loginViaUrl(page, config.users[keyPage.user]));
  // The home page of a user is where the login leads
  if (keyPage.path !== "") {
    const response = await page.goto(`${config.url}${keyPage.path}`);
    // An error page has no violations either
    expect(response?.status(), keyPage.path).toBe(200);
  }
  await waitForPortalRequestsToSettle(page);
  await notificationIconRendered(page);
}

/*
 * The Notification portlet's notification-icon draws its button in its
 * own shadow DOM. The button's only text is the count of notifications,
 * and until /NotificationPortlet/api/v2/notifications answers, the count
 * is a hidden "0" and the button has no name. axe then reports
 * button-name on #dropdownMenuButton or not depending on timing. Waiting
 * for the visible count runs axe on the finished button every time. The
 * test users all have notifications. For a user without any, the count
 * stays hidden and the button never gets a name (a fault in the
 * Notification portlet).
 */
async function notificationIconRendered(page: Page): Promise<void> {
  const icon = page.locator("notification-icon");
  if ((await icon.count()) === 0) return;
  await expect(
    icon.locator("#dropdownMenuButton .count:not(.hidden)"),
    "notification-icon never showed its count: the notifications request failed, or the user has none",
  ).toBeVisible({ timeout: 30_000 });
}

async function observe(page: Page): Promise<Record<string, string[]>> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const observed: Record<string, string[]> = {};
  for (const violation of results.violations) {
    const nodes = violation.nodes.map((node) =>
      normalize(
        node.target
          .map((part) => (Array.isArray(part) ? part.join(" >>> ") : part))
          .join(" > "),
      ),
    );
    observed[violation.id] = [...new Set(nodes)].toSorted(byText);
  }
  return observed;
}

/* "rule: node" for every node in `a` that is not in `b` */
function missingFrom(
  a: Record<string, string[]>,
  b: Record<string, string[]>,
): string[] {
  const missing: string[] = [];
  for (const [rule, nodes] of Object.entries(a)) {
    const known = new Set(b[rule] ?? []);
    missing.push(
      ...nodes
        .filter((node) => !known.has(node))
        .map((node) => `${rule}: ${node}`),
    );
  }
  return missing;
}

test.describe("Accessibility ratchet", () => {
  for (const keyPage of KEY_PAGES) {
    test(keyPage.name, async ({ page }, testInfo) => {
      await open(page, keyPage);
      const observed = await observe(page);
      const recorded = baseline[keyPage.name] ?? {};
      const json = JSON.stringify({ [keyPage.name]: observed });
      await testInfo.attach("observed", {
        body: json,
        contentType: "application/json",
      });
      testInfo.annotations.push({
        type: "fixed",
        description: `No longer seen; remove from baseline.ts: ${missingFrom(recorded, observed).join("; ") || "none"}`,
      });
      expect(
        missingFrom(observed, recorded),
        `New accessibility violations on ${keyPage.name}. observed=${json}`,
      ).toEqual([]);
    });
  }
});
