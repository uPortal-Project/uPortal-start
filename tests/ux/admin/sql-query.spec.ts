import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import {
  deletePortlet,
  exportedPortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { SqlQueryConfigPage, SqlQueryPage } from "./pages/sql-query.page";

/*
 * What the SQL Query portlet does today (SqlQueryPortletController and
 * SqlQueryConfigurationController): it shows the rows of a configured query,
 * in which ${...} is an expression that the portal evaluates.
 * ADR 0012 in uPortal maps it to a server-rendered admin page.
 *
 * The quickstart doesn't publish it, so each test publishes a portlet of its
 * own to the administrators and deletes it afterwards. The queries read the
 * local accounts of the quickstart. Databases differ in the case of column
 * names, so the tests ignore it.
 *
 * cache-manager.spec.ts covers the cache of the rows. Not covered: the two
 * chart views, which load Google's chart library.
 */
const USER_COLUMN = /^user_name/i;
const ADMIN_AND_STUDENT =
  "select user_name from up_person_dir where user_name in ('student', 'admin') order by user_name";

test.describe("SQL Query", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let fname: string;

  async function publish(preferences: Record<string, string>): Promise<void> {
    await publishPortlet(admin, {
      fname,
      title: fname,
      portletName: "SqlQuery",
      preferences,
    });
  }

  /** The query that the portlet's definition contains. */
  async function storedQuery(): Promise<string | undefined> {
    const xml = await exportedPortlet(admin, fname);
    return /<name>sql<\/name>[\S\s]*?<value>([^<]*)<\/value>/.exec(xml)?.[1];
  }

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("sql");
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("shows the rows of the query and filters them", async ({ page }) => {
    await publish({ sql: ADMIN_AND_STUDENT });
    const results = await SqlQueryPage.open(page, fname);
    await expect(results.headers).toHaveText([USER_COLUMN]);
    await expect(results.cells).toHaveText(["admin", "student"]);

    await results.filter(0, "student");
    await expect(results.cells).toHaveText(["student"]);
  });

  test("evaluates an expression in the query", async ({ page }) => {
    await publish({
      sql: "select user_name from up_person_dir where user_name = '${'fac'.concat('ulty')}'",
    });
    const results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText(["faculty"]);
  });

  test("shows the portal's error for a query that fails", async ({ page }) => {
    await publish({ sql: "select nothing from no_such_table" });
    const cause = await SqlQueryPage.openFailing(page, fname);
    await expect(cause).toBeVisible();
  });

  test("an administrator changes the query", async ({ page }) => {
    await publish({ sql: ADMIN_AND_STUDENT });
    const changed =
      "select user_name from up_person_dir where user_name = 'faculty'";

    let form = await SqlQueryConfigPage.open(page, fname);
    await expect(form.query).toHaveValue(ADMIN_AND_STUDENT);
    await expect(form.dataSource).toHaveValue("PortalDb");
    await expect(form.cacheName).toHaveValue("");

    await form.query.fill(changed);
    await form.cancel();
    expect(await storedQuery()).toBe(ADMIN_AND_STUDENT);

    form = await SqlQueryConfigPage.open(page, fname);
    await form.query.fill(changed);
    await form.save();
    expect(await storedQuery()).toBe(changed);
    const results = await SqlQueryPage.open(page, fname);
    await expect(results.cells).toHaveText(["faculty"]);
  });
});
