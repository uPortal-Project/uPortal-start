import { Locator, Page } from "@playwright/test";
import { clickToLoad, isAdminPage } from "../../utils/ux-admin-utils";

/*
 * The picker of people, groups, categories and portlets that other tools open.
 * It is the entity-selector Web Flow in a portlet, and entity-selector/selector.html
 * in an admin page, where each choice loads the page again. `content` is the
 * content area of the tool.
 */
export class EntityPickerPage {
  constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  private async choose(control: Locator): Promise<void> {
    await (isAdminPage(this.page) ? clickToLoad(this.page, control) : control.click());
  }

  /** The names in "Your Selections", without the buttons beside and below them. */
  get selections(): Locator {
    // A choice is a link in the flow. On an admin page it has a Remove button.
    return this.content.locator(
      ".selection-basket li > a, .selection-basket li > span",
    );
  }

  heading(name: string): Locator {
    return this.content.getByRole("heading", { name });
  }

  /** The row of a member of the group or category that is being browsed. */
  member(name: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("link", { name, exact: true }),
    });
  }

  async addMember(name: string): Promise<void> {
    await this.choose(
      this.member(name).getByRole("button", { name: "Add to Selection" }),
    );
  }

  async removeMember(name: string): Promise<void> {
    await this.choose(
      this.member(name).getByRole("button", { name: "Remove from Selection" }),
    );
  }

  async browse(name: string): Promise<void> {
    await this.member(name).getByRole("link", { name, exact: true }).click();
  }

  async search(terms: string): Promise<void> {
    await this.content
      .getByRole("searchbox", { name: "Enter a Name" })
      .fill(terms);
    await this.content.getByRole("button", { name: "Go", exact: true }).click();
  }

  result(name: string): Locator {
    return this.content
      .locator(".search-list")
      .getByText(name, { exact: true })
      .and(this.content.locator("a, td > span"));
  }

  /** "Nothing Selected" while the list of choices is empty. */
  get nothingSelected(): Locator {
    return this.content
      .locator(".selection-basket")
      .getByText("Nothing Selected");
  }

  get noResults(): Locator {
    return this.content.getByText("No members", { exact: false }).first();
  }

  /** Take out a name in "Your Selections": a click on it, or its Remove button. */
  async takeOut(name: string): Promise<void> {
    const basket = this.content.locator(".selection-basket");
    await this.choose(
      isAdminPage(this.page)
        ? basket.getByRole("button", { name: `Remove ${name}`, exact: true })
        : basket.getByRole("link", { name, exact: true }),
    );
  }

  /** Leave with a button such as Save, Next, Back or Cancel. */
  async leave(button: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: button, exact: true }),
    );
  }
}
