import { Locator, Page } from "@playwright/test";
import { clickToLoad, openPortlet } from "../../utils/ux-admin-utils";

/*
 * Translator (fname translator): two selects for what to translate and into
 * which language, a link for each portlet or message, and a page with its form.
 */
export class TranslatorPage {
  private constructor(
    private readonly page: Page,
    private readonly content: Locator,
  ) {}

  static async open(page: Page): Promise<TranslatorPage> {
    return new TranslatorPage(page, await openPortlet(page, "translator"));
  }

  get kind(): Locator {
    return this.content.getByRole("combobox", { name: "Portlet or Message" });
  }

  get language(): Locator {
    return this.content.getByRole("combobox", { name: "Language" });
  }

  /** List the portlets or the messages, to be translated into that language. */
  async show(kind: "Portlet" | "Message", language: string): Promise<void> {
    await this.kind.selectOption({ label: kind });
    await this.language.selectOption({ label: language });
    await this.press(
      this.content.getByRole("button", { name: "Show", exact: true }),
    );
  }

  /** What the page says to a user who may not manage any portlet. */
  get noPortlets(): Locator {
    return this.content.getByText(
      "The list is empty because you have no right to manage a portlet.",
    );
  }

  /** The link that opens the form of a portlet or a message. */
  entry(name: string): Locator {
    return this.content.getByRole("link", { name, exact: true });
  }

  async press(control: Locator): Promise<void> {
    await clickToLoad(this.page, control);
  }

  get heading(): Locator {
    return this.content.getByRole("heading", { level: 3 });
  }

  /** The original text of a field, above the translation. */
  original(field: string): Locator {
    return this.content.locator(`#${field.toLowerCase()}-original`);
  }

  translation(field: string): Locator {
    return this.content.getByRole("textbox", { name: field, exact: true });
  }

  get addMessage(): Locator {
    return this.content.getByRole("link", { name: "Add Message" });
  }

  get submit(): Locator {
    return this.content.getByRole("button", { name: "Submit", exact: true });
  }

  /** What the form says about a message without a text. */
  get missingText(): Locator {
    return this.content.getByText("Enter the text of the message.");
  }

  get saved(): Locator {
    return this.content.getByText(/has been succes?sfully saved/i);
  }
}
