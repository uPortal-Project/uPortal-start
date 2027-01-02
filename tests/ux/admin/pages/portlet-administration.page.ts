import { expect, Locator, Page } from "@playwright/test";
import {
  clickToLoad,
  isAdminPage,
  openPortlet,
  portletContent,
} from "../../utils/ux-admin-utils";
import { EntityPickerPage } from "./entity-picker.page";

/*
 * Portlet Administration (fname portlet-admin): the registry of portlets, the
 * form of one, and the question before a removal. It was the portlet-manager
 * Web Flow with the edit-portlet subflow, and is an admin page now. This works
 * with both.
 */
export class PortletAdministrationPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<PortletAdministrationPage> {
    return new PortletAdministrationPage(
      page,
      await openPortlet(page, "portlet-admin"),
    );
  }

  private async press(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name, exact: true }),
    );
  }

  get registry(): Locator {
    return this.content.getByRole("heading", { name: "Portlet Registry" });
  }

  /** The portlet's row, once the list is filtered by its title. */
  portlet(title: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("cell", { name: title, exact: true }),
    });
  }

  private async follow(title: string, link: string): Promise<void> {
    await this.search(title);
    await clickToLoad(
      this.page,
      this.portlet(title).getByRole("link", { name: link }),
    );
  }

  /** The portlet's table filters on each key. The page has a button. */
  async search(title: string): Promise<void> {
    const field = this.content.getByLabel("Search");
    if (isAdminPage(this.page)) {
      await field.fill(title);
      await this.press("Go");
    } else {
      await field.pressSequentially(title);
    }
  }

  async edit(title: string): Promise<void> {
    await this.follow(title, "Edit");
  }

  async askToRemove(title: string): Promise<void> {
    await this.follow(title, "Delete");
  }

  /** Remove the portlet, with its ratings and permissions. */
  async remove(title: string): Promise<void> {
    await this.askToRemove(title);
    await this.press("Remove Portlet");
    await expect(this.text(`Portlet ${title} has been removed.`)).toBeVisible();
  }

  text(text: string): Locator {
    return this.content.getByText(text);
  }

  /** The message about what was just done. */
  get success(): Locator {
    return this.content.locator(".alert-success, .alert.theme-success");
  }

  // The form of a portlet

  /** Add a preference that the portlet's type doesn't describe. */
  async addPreference(name: string, value: string): Promise<void> {
    if (isAdminPage(this.page)) {
      await this.content.getByLabel("Preference Name").fill(name);
      await this.press("Add Preference");
    } else {
      await this.content.getByRole("link", { name: "Add Preference" }).click();
      const dialog = this.page.getByRole("dialog", { name: "Add Preference" });
      await dialog.locator("input[name='name']").fill(name);
      await dialog.getByRole("button", { name: "Add" }).click();
    }
    await this.content
      .locator(`[name="portletPreferences['${name}'].value"]:not([type=hidden])`)
      .fill(value);
  }

  /** The portlet's own configuration, which the flow shows inside itself. */
  configuration(fname: string): Locator {
    return this.content.or(portletContent(this.page, fname));
  }

  field(label: string): Locator {
    return this.content.getByLabel(label, { exact: true });
  }

  /** The radio button of a state such as Maintenance. */
  state(name: string): Locator {
    return this.content.getByRole("radio", { name, exact: true });
  }

  /** The date and the time of a planned change, by their heading. */
  dates(name: string): Locator {
    return this.content.getByRole("group", { name });
  }

  async editPrincipals(): Promise<EntityPickerPage> {
    return this.pick("Edit Principals");
  }

  async editCategories(): Promise<EntityPickerPage> {
    return this.pick("Edit Categories");
  }

  private async pick(button: string): Promise<EntityPickerPage> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: button }),
    );
    return new EntityPickerPage(this.page, this.content);
  }

  async save(): Promise<void> {
    await this.press("Save");
  }

  async saveAndConfigure(): Promise<void> {
    await this.press("Save and Configure");
  }

  async cancel(): Promise<void> {
    await this.press("Cancel");
  }
}
