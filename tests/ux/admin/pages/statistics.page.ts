import { Locator, Page } from "@playwright/test";
import { config } from "../../../general-config";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";

/* Statistics (fname statistics): a list of reports, each with a form. */
export class StatisticsPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<StatisticsPage> {
    return new StatisticsPage(page, await openPortlet(page, "statistics"));
  }

  get reports(): Locator {
    return this.content.getByRole("list").first().getByRole("link");
  }

  async openReport(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name, exact: true }),
    );
  }

  /** What the page shows when a report can't be opened. */
  get error(): Locator {
    return this.page.getByText("An error occurred loading this content.");
  }

  get startDate(): Locator {
    return this.page.getByRole("textbox", { name: "Start Date" });
  }
}

/** The addresses of the data behind the reports. */
export const REPORT_DATA = {
  logins: "loginData",
  portletExecutions: "portletExecutionData",
} as const;

/**
 * The data of a report: as a table for spreadsheets or, without a format, for
 * the chart.
 */
export async function reportData(
  page: Page,
  report: keyof typeof REPORT_DATA,
  form: Record<string, string>,
  format?: "csv",
): Promise<{ status: number; text: string }> {
  const response = await page.request.get<unknown>(
    `${config.url}p/statistics/max/${REPORT_DATA[report]}.resource.uP`,
    { params: format === undefined ? form : { ...form, format } },
  );
  return { status: response.status(), text: await response.text() };
}
