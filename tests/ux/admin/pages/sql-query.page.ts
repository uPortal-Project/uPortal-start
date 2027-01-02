import { Locator, Page } from "@playwright/test";
import { config } from "../../../general-config";
import {
  clickToLoad,
  openPortlet,
  portletContent,
} from "../../utils/ux-admin-utils";
import { waitForPortalRequestsToSettle } from "../../utils/ux-general-utils";

/*
 * A portlet of the SQL Query type, by its fname: the results of its query as a
 * table, and the form that configures it.
 */
export class SqlQueryPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page, fname: string): Promise<SqlQueryPage> {
    return new SqlQueryPage(page, await openPortlet(page, fname));
  }

  /**
   * Open a portlet whose query fails. An administrator gets the cause with
   * the portal's error.
   */
  static async openFailing(page: Page, fname: string): Promise<Locator> {
    await waitForPortalRequestsToSettle(page);
    await page.goto(`${config.url}p/${fname}/max/render.uP`);
    return page.getByText("Exception root cause message:");
  }

  get headers(): Locator {
    return this.content.getByRole("columnheader");
  }

  /** The cells of the result's rows, row after row. */
  get cells(): Locator {
    return this.content.getByRole("cell");
  }

  /** Show only the rows that have the value in that column, counted from 0. */
  async filter(column: number, value: string): Promise<void> {
    await this.content.getByRole("combobox").nth(column).selectOption(value);
  }
}

export class SqlQueryConfigPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page, fname: string): Promise<SqlQueryConfigPage> {
    await waitForPortalRequestsToSettle(page);
    await page.goto(`${config.url}p/${fname}/max/render.uP?pCm=config`);
    return new SqlQueryConfigPage(page, portletContent(page, fname));
  }

  // The form's labels aren't tied to its fields
  get query(): Locator {
    return this.content.locator("[name='sqlQuery']");
  }

  get dataSource(): Locator {
    return this.content.locator("[name='dataSource']");
  }

  get cacheName(): Locator {
    return this.content.locator("[name='cacheName']");
  }

  async save(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Save" }),
    );
  }

  async cancel(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Cancel" }),
    );
  }
}
