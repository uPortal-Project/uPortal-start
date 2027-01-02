import { expect, Locator, Page } from "@playwright/test";
import {
  clickToLoad,
  openPortlet,
  portletContent,
  selectEntityBySearch,
} from "../../utils/ux-admin-utils";

export type Decision = "GRANT" | "DENY" | "INHERIT";

/*
 * Permissions Administration (fname permissionsmanager): who has what, by the
 * permission or by the person, and the form that changes it.
 */
export class PermissionsManagerPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<PermissionsManagerPage> {
    return new PermissionsManagerPage(
      page,
      await openPortlet(page, "permissionsmanager"),
    );
  }

  /** The form that changes a permission, where another tool shows it. */
  static on(page: Page, fname: string): PermissionsManagerPage {
    return new PermissionsManagerPage(page, portletContent(page, fname));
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

  /** Open the assignments of a permission, such as View of Error Channel. */
  async openPermission(owner: string, permission: string): Promise<void> {
    await this.follow(owner);
    await this.follow(permission);
  }

  /** The table's rows that name the person or group. */
  assignment(principal: string): Locator {
    return this.content.getByRole("row").filter({ hasText: principal });
  }

  async addAssignment(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Add an Assignment" }),
    );
  }

  async chooseTarget(name: string): Promise<void> {
    await this.content
      .getByRole("searchbox", { name: "Find the target" })
      .fill(name.split(" ")[0]);
    await this.press("Search");
    await this.follow(name);
  }

  async choosePrincipal(username: string, displayName: string): Promise<void> {
    await this.press("Choose Principals");
    await selectEntityBySearch(this.content, username, displayName);
    await this.press("Next");
  }

  /**
   * The select with the decision for the person or group. The name is its label.
   */
  decision(displayName: string): Locator {
    return this.content
      .locator("label")
      .filter({ hasText: displayName })
      .getByRole("combobox")
      .first();
  }

  /** The decision that the select shows. */
  decided(displayName: string): Locator {
    return this.decision(displayName).locator("option:checked");
  }

  /** Decide, and wait until the portal has stored it. */
  async decide(displayName: string, decision: Decision): Promise<void> {
    await this.decision(displayName).selectOption({
      label: { GRANT: "Grant", DENY: "Deny", INHERIT: "Inherit" }[decision],
    });
    await this.press("Save");
    await expect(this.content.getByRole("status")).toContainText("was saved");
  }

  /**
   * Ask whether the person or group has the permission. When several match, the
   * page shows them, and the ones with the names are chosen.
   */
  async lookUp(
    username: string,
    displayName: string,
    permission: string,
  ): Promise<void> {
    await this.content
      .getByRole("searchbox", { name: "Person or group" })
      .fill(username);
    await this.content
      .getByRole("searchbox", { name: "Permission" })
      .fill(permission);
    await this.press("Show me");
    const person = this.content.getByRole("radio", { name: displayName });
    if ((await person.count()) > 0) {
      await person.check();
      await this.content.getByRole("radio", { name: permission }).check();
      await clickToLoad(
        this.page,
        this.content.getByRole("button", { name: "Show me" }).last(),
      );
    }
  }

  lookupHeading(permission: string, displayName: string): Locator {
    return this.content.getByRole("heading", {
      name: `${permission} permissions assigned to ${displayName}`,
    });
  }
}
