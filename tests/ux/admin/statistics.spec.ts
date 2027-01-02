import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";
import { reportData, StatisticsPage } from "./pages/statistics.page";

/*
 * What Statistics does today (StatisticsPortletController and a controller for
 * each report): it lists the reports, and a report counts events of the portal
 * for each interval between two dates. ADR 0012 in uPortal maps it to a
 * server-rendered admin page.
 *
 * Not covered: the charts, which Google's chart library draws, and the
 * columns for each group.
 *
 * A new portal knows the groups only once it has counted its events, which it
 * does about once a minute. Until then a table answers HTTP 503, so the tests
 * of the tables wait for the first count.
 */
const REPORTS = [
  "Concurrent Users",
  "Login Totals",
  "Portlets Added to Layouts",
  "Portlets Deleted from Layouts",
  "Total Portlet Execution Invocations",
  "Portlets Moved to Layouts",
  "Total Tab Renders",
];
// A new database knows the days from the start of the current year on
const YEAR = new Date().getFullYear();
const THREE_DAYS = {
  start: `01/01/${YEAR}`,
  end: `01/03/${YEAR}`,
  interval: "DAY",
};
const LOGINS = { ...THREE_DAYS, totalLogins: "true", uniqueLogins: "true" };

/** The first column of a CSV table: its heading, and then the days. */
function days(csv: string): string[] {
  return csv
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(",")[0]);
}
/** The counts of the first day in the CSV table of Login Totals. */
function firstDay(csv: string): { users: number; signIns: number } {
  const [, users, signIns] = (csv.split(/\r?\n/)[1] ?? "").split(",");
  return { users: Number(users), signIns: Number(signIns) };
}
/** The number of rows in the data for the chart. */
function chartRows(json: string): number {
  const data = JSON.parse(json) as { table: { rows: unknown[] } };
  return data.table.rows.length;
}
const ONE_ROW_A_DAY = [
  '"Date"',
  `${YEAR}-01-01`,
  `${YEAR}-01-02`,
  `${YEAR}-01-03`,
];

test.describe("Statistics", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
  });

  test("lists the reports", async ({ page }) => {
    const statistics = await StatisticsPage.open(page);
    await expect(statistics.reports).toHaveText(REPORTS);
  });

  test("opens every report with its form", async ({ page }) => {
    test.setTimeout(90_000);
    for (const report of REPORTS) {
      const statistics = await StatisticsPage.open(page);
      await statistics.openReport(report);
      await expect(statistics.startDate, report).toHaveValue(
        /^(?:\d{1,2}\/){2}\d{4}$/,
      );
      await expect(statistics.error, report).toHaveCount(0);
    }
  });

  test.describe("tables", () => {
    test.describe.configure({ timeout: 240_000 });
    const FIRST_COUNT = { timeout: 180_000, intervals: [1000, 5000] };

    test("gives the logins of each day", async ({ page }) => {
      await expect
        .poll(async () => {
          const { text } = await reportData(page, "logins", LOGINS, "csv");
          return days(text);
        }, FIRST_COUNT)
        .toEqual(ONE_ROW_A_DAY);
    });

    test("counts today's sign-ins", async ({ page }) => {
      let day = { users: 0, signIns: 0 };
      await expect
        .poll(async () => {
          const today = new Date().toLocaleDateString("en-US");
          const form = { ...LOGINS, start: today, end: today };
          const { text } = await reportData(page, "logins", form, "csv");
          day = firstDay(text);
          return day.users;
        }, FIRST_COUNT)
        .toBeGreaterThan(0);
      expect(day.signIns).toBeGreaterThanOrEqual(day.users);
    });

    test("gives the executions of a portlet", async ({ page }) => {
      const form = {
        ...THREE_DAYS,
        portlets: "calendar",
        executionTypeNames: "RENDER",
      };
      await expect
        .poll(async () => {
          const { text } = await reportData(
            page,
            "portletExecutions",
            form,
            "csv",
          );
          return days(text);
        }, FIRST_COUNT)
        .toEqual(ONE_ROW_A_DAY);
    });

    test("gives the logins of each day to the chart", async ({ page }) => {
      await expect
        .poll(async () => {
          const { status, text } = await reportData(page, "logins", LOGINS);
          return status === 200 ? chartRows(text) : status;
        }, FIRST_COUNT)
        .toBe(3);
    });
  });
});
