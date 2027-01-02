import { Locator, Page } from "@playwright/test";
import { clickToLoad } from "../../utils/ux-admin-utils";

/*
 * The search for a person that other tools open: the person-lookup Web Flow, or
 * the person lookup of uPortal's admin pages (person-lookup/lookup.html).
 * `content` is the content area of the tool that opened it.
 */
export class PersonLookupPage {
  constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  get heading(): Locator {
    return this.content.getByRole("heading", { name: "Search for Users" });
  }

  get noResults(): Locator {
    // The table says it in other words when the search found nothing at all
    return this.content.getByText(
      /No matching records found|No data available in table|^No Results$/,
    );
  }

  /** The result for that user name. */
  result(username: string): Locator {
    const table = this.content.getByRole("table");
    // The admin pages link the display name, with the user name beside it
    const row = this.content
      .locator("table.person-list")
      .getByRole("row")
      .filter({
        has: this.page.getByRole("cell", { name: username, exact: true }),
      });
    return table
      .getByRole("link", { name: username, exact: true })
      .or(row.getByRole("link"));
  }

  /** Search the default attributes, or the one with that label. */
  async search(terms: string, attribute?: string): Promise<void> {
    if (attribute !== undefined) {
      await this.content
        .getByRole("combobox", { name: "Type" })
        .selectOption({ label: attribute });
    }
    await this.content
      .getByRole("searchbox", { name: "Search Terms" })
      .fill(terms);
    await this.content
      .getByRole("button", { name: "Search", exact: true })
      .click();
  }

  async choose(username: string): Promise<void> {
    await clickToLoad(this.page, this.result(username));
  }

  async cancel(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Cancel", exact: true }),
    );
  }
}
