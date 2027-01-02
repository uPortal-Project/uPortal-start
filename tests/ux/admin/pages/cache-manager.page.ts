import { expect, Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";

/*
 * Cache Manager (fname cache-manager): the list of caches, the statistics of
 * one, and the question before a cache is emptied.
 */
export class CacheManagerPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<CacheManagerPage> {
    return new CacheManagerPage(page, await openPortlet(page, "cache-manager"));
  }

  cache(name: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("link", { name, exact: true }),
    });
  }

  heading(name: string): Locator {
    return this.content.getByRole("heading", { name, exact: true });
  }

  text(text: string): Locator {
    return this.content.getByText(text);
  }

  /** The number that the statistics show for a property. */
  async count(property: string): Promise<number> {
    const cell = this.content
      .getByRole("row")
      .filter({
        has: this.page.getByRole("cell", { name: property, exact: true }),
      })
      .getByRole("cell")
      .nth(1);
    await expect(cell).toHaveText(/^\d+$/);
    return Number(await cell.textContent());
  }

  async openStatistics(name: string): Promise<void> {
    await this.follow(this.cache(name), name);
  }

  async askToEmpty(name: string): Promise<void> {
    await this.follow(this.cache(name), "Flush");
  }

  async askToEmptyAll(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Empty All Caches" }),
    );
  }

  private async follow(within: Locator, name: string): Promise<void> {
    await clickToLoad(
      this.page,
      within.getByRole("link", { name, exact: true }),
    );
  }

  async emptyCache(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Empty Cache", exact: true }),
    );
  }

  /** Cancel is a link in the statistics, and a button after a question. */
  async cancel(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content
        .getByRole("link", { name: "Cancel", exact: true })
        .or(this.content.getByRole("button", { name: "Cancel", exact: true })),
    );
  }
}
