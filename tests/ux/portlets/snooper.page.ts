import { Locator, Page } from "@playwright/test";
import { openPortlet } from "../utils/ux-admin-utils";

/* Snooper (fname snooper): tables of names and values about the request. */
export class SnooperPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<SnooperPage> {
    return new SnooperPage(page, await openPortlet(page, "snooper"));
  }

  get headings(): Locator {
    return this.content.getByRole("heading", { level: 3 });
  }

  /** The value in the row with that name. */
  value(name: string): Locator {
    return this.row(name).getByRole("cell").nth(1);
  }

  /** The value of a header. Its name has no fixed case, and Tomcat 11 keeps the client's. */
  header(name: string): Locator {
    return this.content
      .getByRole("row")
      .filter({
        has: this.page.getByRole("cell", {
          name: new RegExp(`^${name}$`, "i"),
        }),
      })
      .getByRole("cell")
      .nth(1);
  }

  row(name: string): Locator {
    return this.content.getByRole("row").filter({
      has: this.page.getByRole("cell", { name, exact: true }),
    });
  }
}
