import { Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../utils/ux-admin-utils";

/*
 * Directory (fname directory): a search for people. Each person found has a
 * heading and a table with a row for each attribute.
 */
export class DirectoryPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<DirectoryPage> {
    return new DirectoryPage(page, await openPortlet(page, "directory"));
  }

  get terms(): Locator {
    return this.content.getByRole("textbox", { name: "Search for persons" });
  }

  get noResults(): Locator {
    return this.content.getByText("No Results", { exact: true });
  }

  get maximum(): Locator {
    return this.content.getByText("Max Search Results: 25");
  }

  /** Says that not everybody who matches is shown. */
  get more(): Locator {
    return this.content
      .getByRole("status")
      .filter({ hasText: "More people match than are shown" });
  }

  /** The names of the people found. */
  get people(): Locator {
    return this.content
      .getByRole("heading", { level: 3 })
      .filter({ hasNotText: "Search Results" });
  }

  /** The value of an attribute, by its label, when one person was found. */
  attribute(label: string): Locator {
    return this.content
      .getByRole("row")
      .filter({
        has: this.page.getByRole("cell", { name: label, exact: true }),
      })
      .getByRole("cell")
      .nth(1);
  }

  async search(terms: string): Promise<void> {
    await this.terms.fill(terms);
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Search", exact: true }),
    );
  }
}
