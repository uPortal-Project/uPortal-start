import { Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  clickToLoad,
  openPortlet,
  portletContent,
} from "../utils/ux-admin-utils";
import { waitForPortalRequestsToSettle } from "../utils/ux-general-utils";

const FNAME = "portletmarketplace";

/*
 * Portlet Marketplace (fname portletmarketplace): the list of portlets that a
 * user may add to their pages.
 */
export class MarketplacePage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<MarketplacePage> {
    return new MarketplacePage(page, await openPortlet(page, FNAME));
  }

  /** The titles of the portlets on the list's current page. */
  get titles(): Locator {
    return this.content.getByRole("rowheader");
  }

  entry(title: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("link", { name: title }),
    });
  }

  get noMatch(): Locator {
    return this.content.getByText("No matching records found");
  }

  get search(): Locator {
    return this.content.getByRole("searchbox", { name: "Search Portlets" });
  }

  async clear(): Promise<void> {
    await this.content.getByRole("button", { name: "Clear" }).click();
  }

  /** Show the portlets of a category only. */
  async browse(category: string): Promise<void> {
    await this.content.getByRole("button", { name: "Categories" }).click();
    // The categories are links without an address, which have no role
    await this.content.getByText(category, { exact: true }).click();
  }

  async openDetails(title: string): Promise<MarketplaceEntryPage> {
    await clickToLoad(
      this.page,
      this.entry(title).getByRole("link", { name: "Details" }),
    );
    return new MarketplaceEntryPage(this.page, this.content);
  }
}

/* The details of one portlet, with the ratings and the Options menu. */
export class MarketplaceEntryPage {
  constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page, fname: string): Promise<MarketplaceEntryPage> {
    await waitForPortalRequestsToSettle(page);
    await page.goto(
      `${config.url}p/${FNAME}/max/render.uP?pP_action=view&pP_fName=${fname}`,
    );
    return new MarketplaceEntryPage(page, portletContent(page, FNAME));
  }

  get title(): Locator {
    return this.content.getByRole("heading", { level: 1 }).first();
  }

  text(text: string): Locator {
    return this.content.getByText(text);
  }

  get go(): Locator {
    return this.content.getByRole("button", { name: "Go", exact: true });
  }

  async goBack(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Back to List" }),
    );
  }

  /** The user's own rating. The group before it shows the average. */
  ownStars(name: string): Locator {
    return this.content.getByRole("group").nth(1).getByRole("radio", { name });
  }

  get review(): Locator {
    return this.content.getByRole("textbox", {
      name: "Leave a review for this portlet",
    });
  }

  /** Choose the stars with the keyboard: a drawn star covers each button. */
  async rate(name: string): Promise<void> {
    await this.ownStars(name).focus();
    await this.page.keyboard.press("Space");
  }

  async submitRating(): Promise<void> {
    await this.content
      .getByRole("button", { name: "Submit", exact: true })
      .click();
  }

  /** A message that the page shows outside the portlet for a moment. */
  notice(text: string): Locator {
    return this.page.getByText(text);
  }

  /**
   * Open the Options menu and choose an entry. The page also shows a random
   * choice of related portlets, which can have the same name as an entry.
   */
  async choose(option: string): Promise<void> {
    await this.content.getByRole("button", { name: "Options" }).click();
    await this.content
      .getByRole("menu", { name: "Options" })
      .getByText(option, { exact: true })
      .click();
  }

  get link(): Locator {
    return this.page.getByRole("textbox", { name: "Link", exact: true });
  }
}
