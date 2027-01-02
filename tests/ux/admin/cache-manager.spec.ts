import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { portletContent } from "../utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { importLocalAccount } from "../utils/local-account-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { CacheManagerPage } from "./pages/cache-manager.page";
import { SqlQueryPage } from "./pages/sql-query.page";

/*
 * What Cache Manager does: it lists the portal's caches with their use, shows
 * the statistics of one, and empties one or all after a question. It was the
 * cache-manager Web Flow, and is an admin page since uPortal 6 (ADR 0012 in
 * uPortal). admin-pages.spec.ts covers what the admin pages share.
 *
 * The cache that the spec empties holds the rows of SQL Query portlets. No
 * other spec depends on it. The spec asks to empty all caches and cancels,
 * because that would slow down the specs that run next to it.
 */
const SQL_CACHE =
  "org.apereo.portal.portlets.sqlquery.SqlQueryPortletController.queryResults";

/* Emptying this one doesn't disturb a spec, and user-administration.spec.ts empties it too */
const USER_INFO_CACHE = "org.apereo.services.persondir.USER_INFO.merged";

test.describe("Cache Manager", () => {
  test.describe.configure({ timeout: 90_000 });

  let admin: APIRequestContext;
  /** The portlets that the test published. */
  let published: string[];

  test.beforeEach(async ({ page, playwright }) => {
    published = [];
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    for (const fname of published) await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("keeps the rows of a SQL Query portlet until its cache is emptied", async ({
    page,
  }) => {
    const fname = uniqueFname("sql");
    const prefix = `sqlrow-${Date.now()}`;
    // A range, because LIKE can't use the index on PostgreSQL and G-index reports that
    const sql = `select user_name from up_person_dir where user_name between '${prefix}' and '${prefix}z' order by user_name`;
    const first = await importLocalAccount(admin, prefix, "Rowan");
    const portlet = { fname, title: fname, portletName: "SqlQuery" };
    published.push(fname);
    await publishPortlet(admin, {
      ...portlet,
      preferences: { sql, cacheName: SQL_CACHE },
    });
    let results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText([first.username]);
    const second = await importLocalAccount(admin, prefix, "Rowena");
    results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText([first.username]);

    let caches = await CacheManagerPage.open(page);
    await caches.askToEmpty(SQL_CACHE);
    await expect(
      caches.text(
        `Are you sure you want to remove all elements from ${SQL_CACHE}?`,
      ),
    ).toBeVisible();
    await caches.cancel();
    results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText([first.username]);

    caches = await CacheManagerPage.open(page);
    await caches.askToEmpty(SQL_CACHE);
    await caches.emptyCache();
    await expect(caches.cache(SQL_CACHE)).toBeVisible();
    results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText([first.username, second.username]);

    // Without a cache name, every view runs the query
    await publishPortlet(admin, {
      ...portlet,
      preferences: { sql, cacheName: "" },
    });
    const third = await importLocalAccount(admin, prefix, "Roxy");
    results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText([
      first.username,
      second.username,
      third.username,
    ]);
  });

  test("counts the use of a cache", async ({ page }) => {
    const fname = uniqueFname("sql");
    published.push(fname);
    await publishPortlet(admin, {
      fname,
      title: fname,
      portletName: "SqlQuery",
      preferences: {
        sql: `select user_name from up_person_dir where user_name = '${fname}'`,
        cacheName: SQL_CACHE,
      },
    });

    let caches = await CacheManagerPage.open(page);
    await expect(caches.cache(SQL_CACHE)).toContainText("hits");
    await caches.openStatistics(SQL_CACHE);
    await expect(caches.heading("Cache Statistics")).toBeVisible();
    await expect(caches.heading(SQL_CACHE)).toBeVisible();
    const hits = await caches.count("Cache hits");
    const misses = await caches.count("Cache misses");

    // The first view runs the query, and the second one finds its rows
    await SqlQueryPage.open(page, fname);
    await SqlQueryPage.open(page, fname);
    caches = await CacheManagerPage.open(page);
    await caches.openStatistics(SQL_CACHE);
    expect(await caches.count("Cache hits")).toBeGreaterThan(hits);
    expect(await caches.count("Cache misses")).toBeGreaterThan(misses);

    await caches.cancel();
    await expect(caches.cache(SQL_CACHE)).toBeVisible();
  });

  test("asks before it empties all caches", async ({ page }) => {
    const caches = await CacheManagerPage.open(page);
    await caches.askToEmptyAll();
    await expect(
      caches.text(
        "Are you sure you want to remove all elements from all caches?",
      ),
    ).toBeVisible();
    await caches.cancel();
    await expect(caches.cache(SQL_CACHE)).toBeVisible();
  });
});

test.describe("Cache Manager for other users", () => {
  for (const role of ["student", "staff", "faculty"] as const) {
    test(`${role} can't open any of its pages`, async ({ playwright }) => {
      const user = await playwright.request.newContext();
      try {
        await loginViaApi(user, config.users[role]);
        for (const path of [
          "",
          `/statistics?cache=${SQL_CACHE}`,
          `/empty?cache=${SQL_CACHE}`,
          "/empty-all",
        ]) {
          const response = await user.get<unknown>(
            `${config.url}admin/cache-manager${path}`,
          );
          expect(response.status(), path).toBe(403);
        }
      } finally {
        await user.dispose();
      }
    });
  }
});

test.describe("Cache Manager without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("shows the statistics, asks, and empties a cache", async ({ page }) => {
    const { username, password } = config.users.admin;
    await page.goto(
      `${config.url}Login?userName=${username}&password=${password}`,
    );
    await page.goto(`${config.url}admin/cache-manager`);
    const content = portletContent(page, "cache-manager");
    await content
      .getByRole("link", { name: USER_INFO_CACHE, exact: true })
      .click();
    await expect(
      content.getByRole("heading", { name: "Cache Statistics" }),
    ).toBeVisible();
    await content.getByRole("link", { name: "Empty Cache" }).click();
    await content.getByRole("button", { name: "Empty Cache" }).click();
    await expect(content.getByRole("status")).toHaveText(
      `${USER_INFO_CACHE} was emptied.`,
    );
    await expect(page).toHaveURL(`${config.url}admin/cache-manager`);
  });
});
