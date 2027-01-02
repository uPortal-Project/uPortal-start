import { Locator, Page } from "@playwright/test";
import { openPortlet } from "../../utils/ux-admin-utils";

/*
 * Fragment Audit (fname fragment-audit): one section for each fragment, with its
 * name as the heading.
 */
export class FragmentAuditPage {
  private constructor(private readonly content: Locator) {}

  static async open(page: Page): Promise<FragmentAuditPage> {
    return new FragmentAuditPage(await openPortlet(page, "fragment-audit"));
  }

  get introduction(): Locator {
    return this.content.getByText(
      "The following DLM fragments are currently active in the portal",
    );
  }

  /** What a user who isn't an administrator sees in place of the list. */
  get administratorsOnly(): Locator {
    return this.content.getByText(
      "Only a portal administrator can see the fragments.",
    );
  }

  get names(): Locator {
    return this.content.getByRole("heading", { level: 3 });
  }

  fragment(name: string): FragmentCard {
    return new FragmentCard(
      this.content.getByRole("region", { name, exact: true }),
    );
  }
}

export class FragmentCard {
  constructor(readonly card: Locator) {}

  /** The audience's rules, one for each entry. */
  get audience(): Locator {
    return this.card
      .getByRole("list", { name: "Audience" })
      .getByRole("listitem");
  }

  /** The titles of the portlets in the fragment's layout. */
  get portlets(): Locator {
    return this.card
      .getByRole("list", { name: "Portlets" })
      .getByRole("listitem");
  }
}
