import { Locator, Page } from "@playwright/test";
import { portletContent } from "../utils/ux-admin-utils";

export type Period = "NOW" | "TODAY" | "YESTERDAY";

/*
 * Portal Activity: a count of users for each period, with the groups they
 * belong to, and the most frequent searches.
 */
export class PortalActivityPortlet {
  private readonly content: Locator;

  constructor(page: Page, fname = "portal-activity") {
    this.content = portletContent(page, fname);
  }

  private box(period: Period): Locator {
    return this.content
      .locator(".box-outer")
      .filter({ hasText: new RegExp(`^\\s*${period}`) });
  }

  total(period: Period): Locator {
    return this.box(period).locator(".box-total");
  }

  /** The rows of the period's groups, with their name and count. */
  groups(period: Period): Locator {
    return this.box(period).getByRole("row");
  }

  // Both headings are links without an address, which have no role
  get usersHeading(): Locator {
    return this.content.getByText("WHO'S VIEWING", { exact: true });
  }

  get searchesHeading(): Locator {
    return this.content.getByText("PEOPLE ARE SEARCHING FOR", { exact: true });
  }
}
