import { Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";

/*
 * Fragment Administration (fname fragment-admin) and the banner that a
 * fragment owner's pages show instead of the welcome text (fname
 * fragment-admin-exit). A rewrite of the two changes this file only.
 */
export class FragmentAdministrationPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<FragmentAdministrationPage> {
    return new FragmentAdministrationPage(
      page,
      await openPortlet(page, "fragment-admin"),
    );
  }

  get fragments(): Locator {
    return this.content.getByRole("combobox", {
      name: "Choose a fragment to edit",
    });
  }

  /** The fragments offered, without the line that asks for a choice. */
  async fragmentNames(): Promise<string[]> {
    const names = await this.fragments.getByRole("option").allInnerTexts();
    return names.map((name) => name.trim()).slice(1);
  }

  /** What the page says about a choice that it doesn't accept. */
  get refusal(): Locator {
    return this.content.getByText("Choose a fragment from the list.");
  }

  /** What the page says to somebody who acts as another user already. */
  get returnFirst(): Locator {
    return this.content.getByText(
      "Return to your own account before you choose a fragment.",
    );
  }

  async edit(fragment: string): Promise<void> {
    await this.fragments.selectOption({ label: fragment });
    await this.go();
  }

  async go(): Promise<void> {
    await clickToLoad(
      this.page,
      this.content.getByRole("button", { name: "Go", exact: true }),
    );
  }

  /** Send a fragment owner that the list doesn't offer, as a changed page would. */
  async editUnlisted(owner: string): Promise<void> {
    await this.fragments.evaluate((select, value) => {
      const option = document.createElement("option");
      option.value = value;
      option.selected = true;
      select.append(option);
    }, owner);
    await this.go();
  }
}

/** The banner on the pages of an administrator who edits a fragment. */
export class FragmentBanner {
  constructor(private readonly page: Page) {}

  editingAs(owner: string): Locator {
    return this.page.getByText(
      `You are currently logged in as ${owner} for DLM fragment administration`,
    );
  }

  get exitButton(): Locator {
    return this.page.getByRole("button", { name: "Exit", exact: true });
  }

  async exit(): Promise<void> {
    await clickToLoad(this.page, this.exitButton);
  }
}
