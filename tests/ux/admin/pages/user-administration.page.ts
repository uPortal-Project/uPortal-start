import { expect, Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";
import { PersonLookupPage } from "./person-lookup.page";

/*
 * User Administration (fname user-administration): find or create a user, and
 * the details of one with the actions on it. It was the user-manager Web Flow
 * and is an admin page now. The methods work on both.
 */
export class UserAdministrationPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<UserAdministrationPage> {
    return new UserAdministrationPage(
      page,
      await openPortlet(page, "user-administration"),
    );
  }

  /** Follow one of the page's links. */
  private async follow(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name, exact: true }),
    );
  }

  private async press(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name, exact: true }),
    );
  }

  get findUser(): Locator {
    return this.content.getByRole("link", { name: "Find an existing user" });
  }

  async lookUp(): Promise<PersonLookupPage> {
    await clickToLoad(this.page, this.findUser);
    return new PersonLookupPage(this.page, this.content);
  }

  async find(username: string): Promise<void> {
    const lookup = await this.lookUp();
    await lookup.search(username);
    await lookup.choose(username);
  }

  heading(name: string): Locator {
    return this.content.getByRole("heading", { name, exact: true });
  }

  text(text: string | RegExp): Locator {
    return this.content.getByText(text);
  }

  // The details of a user

  /** The row of an attribute, by its display name. */
  attribute(label: string): Locator {
    return this.content
      .getByRole("row")
      .filter({ has: this.page.getByText(label, { exact: true }) });
  }

  get groups(): Locator {
    return this.content.getByRole("listitem");
  }

  /** The buttons and links of the page that do something with the user. */
  get actions(): Locator {
    return this.content
      .locator(".buttons")
      .getByRole("link")
      .or(this.content.getByRole("button"));
  }

  async impersonate(profile: string): Promise<void> {
    const profiles = this.content.getByRole("combobox", { name: "Profile" });
    if ((await profiles.count()) > 0) {
      await profiles.selectOption({ label: profile });
      await this.press("Impersonate");
      return;
    }
    await this.content.getByText("Impersonate", { exact: true }).click();
    await clickToLoad(
      this.page,
      this.content.getByRole("menuitem", { name: profile, exact: true }),
    );
  }

  async askToResetLayout(): Promise<void> {
    await this.follow("Reset User Layout");
  }

  async resetLayout(): Promise<void> {
    await this.press("Reset Layout");
  }

  async cancel(): Promise<void> {
    // A button of the flow's forms, and a link of the page
    await clickToLoad(
      this.page,
      this.content
        .getByRole("button", { name: "Cancel", exact: true })
        .or(this.content.getByRole("link", { name: "Cancel", exact: true })),
    );
  }

  /** Leave the flow's message about the reset. The page has it above the user. */
  async continue(): Promise<void> {
    const button = this.content.getByRole("button", {
      name: "Continue",
      exact: true,
    });
    if ((await button.count()) > 0) await clickToLoad(this.page, button);
  }

  async viewPermissions(): Promise<void> {
    await this.follow("View Permissions");
  }

  /**
   * The rows of the permissions table with that title. The flow has each table
   * in a tab. The page has one below the other.
   */
  async permissions(title: string): Promise<Locator> {
    const tab = this.content.getByRole("tab", { name: title });
    if ((await tab.count()) > 0) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
    }
    return this.content
      .getByRole("tabpanel", { name: title })
      .or(this.content.getByRole("table", { name: title }))
      .getByRole("row")
      .filter({ has: this.page.getByRole("link", { name: /^Edit\b/ }) });
  }

  // The form of a new user

  async create(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Create a User" }),
    );
  }

  field(label: string): Locator {
    return this.content.getByLabel(label, { exact: true });
  }

  async save(): Promise<void> {
    await this.press("Save");
  }
}
