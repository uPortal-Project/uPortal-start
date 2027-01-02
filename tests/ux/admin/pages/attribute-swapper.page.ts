import { Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";
import { PersonLookupPage } from "./person-lookup.page";

/*
 * Attribute Swapper (fname AttributeSwapper): a table with one row for each
 * attribute, which holds its stored value, its current value in a text field
 * and, once a person has been looked up, that person's value.
 */
export class AttributeSwapperPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<AttributeSwapperPage> {
    return new AttributeSwapperPage(
      page,
      await openPortlet(page, "AttributeSwapper"),
    );
  }

  private row(attribute: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("rowheader", { name: attribute, exact: true }),
    });
  }

  original(attribute: string): Locator {
    return this.row(attribute).getByRole("cell").nth(0);
  }

  current(attribute: string): Locator {
    return this.row(attribute).getByRole("textbox");
  }

  /** The column with the values of the person who was looked up. */
  columnOf(username: string): Locator {
    return this.content.getByRole("columnheader", {
      name: `Value for ${username}`,
    });
  }

  otherValue(attribute: string): Locator {
    return this.row(attribute).getByRole("cell").nth(2);
  }

  /** What the page says after a change. */
  get notice(): Locator {
    return this.content.getByRole("status");
  }

  /** Marks the other person's value to be copied by update(). */
  async copy(attribute: string): Promise<void> {
    await this.row(attribute).getByRole("checkbox").check();
  }

  async update(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Update Attributes" }),
    );
  }

  async reset(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Reset Attributes" }),
    );
  }

  async lookUpPerson(): Promise<PersonLookupPage> {
    await clickToLoad(
      this.page,
      this.content.getByRole("link", { name: "Lookup Person" }),
    );
    return new PersonLookupPage(this.page, this.content);
  }
}
