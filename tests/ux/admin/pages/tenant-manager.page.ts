import { Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";

/*
 * Tenant Manager (fname tenant-manager): the list of tenants, the forms that
 * add and change one, and the report that follows each change.
 */
export class TenantManagerPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<TenantManagerPage> {
    return new TenantManagerPage(
      page,
      await openPortlet(page, "tenant-manager"),
    );
  }

  /** The tenant's row in the list. */
  tenant(name: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("link", { name, exact: true }),
    });
  }

  async add(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Add a Tenant" }),
    );
  }

  async openDetails(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name, exact: true }),
    );
  }

  /** Press Remove, which leads to a page with the question. */
  async askToRemove(name: string): Promise<void> {
    await clickToLoad(
      this.page,
      this.tenant(name).getByRole("link", { name: `Remove ${name}` }),
    );
  }

  /** Answer the question with yes. */
  async confirmRemoval(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Remove", exact: true }),
    );
  }

  // The form of a new tenant, and the details of an existing one

  get heading(): Locator {
    return this.content.getByRole("heading", { level: 3 });
  }

  field(label: string): Locator {
    return this.content.getByRole("textbox", { name: label, exact: true });
  }

  /** The message below a field whose value isn't accepted. */
  problem(text: string): Locator {
    return this.content.getByText(text, { exact: true });
  }

  /** The optional step that mails the tenant's administrator a password. */
  get resetPassword(): Locator {
    return this.content.getByRole("checkbox", {
      name: "Reset Tenant Admin Password",
    });
  }

  async submit(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Submit", exact: true }),
    );
  }

  /**
   * Press Update Attributes, which leads to a page with the question. The
   * answer has the same name there, so pressing it again answers with yes.
   */
  async update(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Update Attributes" }),
    );
  }

  async cancel(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Cancel", exact: true }),
    );
  }

  // The report

  message(text: string): Locator {
    return this.content.getByText(text);
  }

  /** The result of each step: SUCCESS, FAIL or ABORT. */
  get results(): Locator {
    return this.content.getByText(/^(SUCCESS|FAIL|ABORT|IGNORE)$/);
  }

  async done(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Done", exact: true }),
    );
  }
}
