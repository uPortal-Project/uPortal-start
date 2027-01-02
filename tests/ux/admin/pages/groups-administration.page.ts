import { Locator, Page } from "@playwright/test";
import {
  clickToLoad,
  openPortlet,
  selectEntityBySearch,
} from "../../utils/ux-admin-utils";
import { EntityPickerPage } from "./entity-picker.page";

/* The first page of Groups Administration (fname groupsmanager). */
export class GroupsAdministrationPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<GroupsAdministrationPage> {
    return new GroupsAdministrationPage(
      page,
      await openPortlet(page, "groupsmanager"),
    );
  }

  get people(): Locator {
    return this.content.getByRole("link", { name: "Groups of People" });
  }

  async pickGroup(): Promise<EntityPickerPage> {
    await clickToLoad(this.page, this.people);
    return new EntityPickerPage(this.page, this.content);
  }

  /** Find a group of people by its name, and open its page. */
  async openGroup(name: string): Promise<void> {
    await clickToLoad(this.page, this.people);
    await selectEntityBySearch(this.content, name);
    await this.press("Next");
  }

  async viewPermissions(): Promise<void> {
    await this.follow("View Permissions");
  }

  /** The rows of what the group may do, on its permissions page. */
  assigned(name: string): Locator {
    return this.content
      .locator("h4", { hasText: `Permissions assigned to ${name}` })
      .locator("xpath=following-sibling::*[1]")
      .locator("tbody")
      .getByRole("row");
  }

  /** Follow the Edit link of such a row to the form that changes it. */
  async edit(row: Locator): Promise<void> {
    await clickToLoad(this.page, row.getByRole("link", { name: /^Edit\b/ }));
  }

  async deleteGroup(): Promise<void> {
    await this.follow("Delete");
    await this.press("Remove");
  }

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

  get message(): Locator {
    return this.content.getByRole("alert");
  }
}
