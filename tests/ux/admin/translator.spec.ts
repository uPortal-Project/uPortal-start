import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { portletContent } from "../utils/ux-admin-utils";
import {
  grantPortlet,
  importLocalAccount,
  importXml,
} from "../utils/local-account-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { TranslatorPage } from "./pages/translator.page";

/*
 * What the Translator does: it lists the portlets or the stored messages, and
 * opens a form with the text in the chosen language. The spec passed on the
 * portlet before uPortal made it an admin page.
 *
 * The page has a Show button in place of a script that followed the two
 * selects.
 *
 * A portlet is translated by those who may manage it, and a message by an
 * administrator. Each test publishes a portlet of its own to translate.
 */
const ANY_TEXT = "École 日本語 😀 <b>&";

/** Lets the user manage every portlet of the portal. */
async function grantManage(
  admin: APIRequestContext,
  username: string,
): Promise<void> {
  await importXml(
    admin,
    `${username}-MANAGE.permission-set.xml`,
    `<?xml version="1.0" encoding="UTF-8"?>
<permission-set script="classpath://org/jasig/portal/io/import-permission_set_v3-1.crn">
    <owner>UP_PORTLET_PUBLISH</owner>
    <principal-type>org.apereo.portal.security.IPerson</principal-type>
    <principal><literal>${username}</literal></principal>
    <activity>MANAGE</activity>
    <target permission-type="GRANT"><literal>ALL_PORTLETS</literal></target>
</permission-set>`,
  );
}

/** The region tells apart two languages with the same name. */
const FRENCH = "French (France)";

test.describe("Translator", () => {
  let admin: APIRequestContext;
  let portlet: { fname: string; title: string; description: string };

  test.beforeEach(async ({ page, playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    const fname = uniqueFname("translate");
    portlet = {
      fname,
      title: `Title of ${fname}`,
      description: `Description of ${fname}`,
    };
    await publishPortlet(admin, { ...portlet, portletName: "Snooper" });
    await loginViaUrl(page, config.users.admin);
  });

  test.afterEach(async () => {
    await deletePortlet(admin, portlet.fname);
    await admin.dispose();
  });

  test("offers the portal's languages and every portlet", async ({ page }) => {
    const translator = await TranslatorPage.open(page);
    await expect(translator.kind.getByRole("option")).toHaveText([
      "Portlet",
      "Message",
    ]);
    for (const name of ["English (United States)", FRENCH, "Spanish (Spain)"]) {
      await expect(
        translator.language.getByRole("option", { name, exact: true }),
      ).toHaveCount(1);
    }
    await expect(translator.entry("Calendar")).toBeVisible();
    await expect(translator.entry(portlet.title)).toBeVisible();
    await expect(translator.submit).toHaveCount(0);
  });

  test("shows a portlet's texts, the original where none is translated", async ({
    page,
  }) => {
    const translator = await TranslatorPage.open(page);
    await translator.show("Portlet", FRENCH);
    await translator.press(translator.entry(portlet.title));

    await expect(translator.heading).toHaveText(
      `Translating portlet definition: ${portlet.title}`,
    );
    for (const field of ["Title", "Name"]) {
      await expect(translator.original(field)).toContainText(portlet.title);
      await expect(translator.translation(field)).toHaveValue(portlet.title);
    }
    await expect(translator.original("Description")).toContainText(
      portlet.description,
    );
    await expect(translator.translation("Description")).toHaveValue(
      portlet.description,
    );
  });

  test("saves a portlet's translation, and takes it back", async ({ page }) => {
    const translator = await TranslatorPage.open(page);
    await translator.show("Portlet", FRENCH);
    await translator.press(translator.entry(portlet.title));
    await translator.translation("Title").fill(ANY_TEXT);
    await translator.press(translator.submit);
    await expect(translator.saved).toBeVisible();

    // The language is still chosen, and the list has the original titles
    await translator.press(translator.entry(portlet.title));
    await expect(translator.translation("Title")).toHaveValue(ANY_TEXT);
    await expect(translator.original("Title")).toContainText(portlet.title);
    // Another language still has the original
    await TranslatorPage.open(page);
    await translator.show("Portlet", "Spanish (Spain)");
    await translator.press(translator.entry(portlet.title));
    await expect(translator.translation("Title")).toHaveValue(portlet.title);

    await TranslatorPage.open(page);
    await translator.show("Portlet", FRENCH);
    await translator.press(translator.entry(portlet.title));
    await translator.translation("Title").fill("");
    await translator.press(translator.submit);
    await translator.press(translator.entry(portlet.title));
    await expect(translator.translation("Title")).toHaveValue(portlet.title);

    // Saving without a translation, and then with one again
    await translator.press(translator.submit);
    await expect(translator.saved).toBeVisible();
    await translator.press(translator.entry(portlet.title));
    await translator.translation("Title").fill("Titre");
    await translator.press(translator.submit);
    await expect(translator.saved).toBeVisible();
    await translator.press(translator.entry(portlet.title));
    await expect(translator.translation("Title")).toHaveValue("Titre");
  });

  test("keeps what another administrator changed in the meantime", async ({
    page,
    browser,
  }) => {
    const form = `${config.url}admin/translator/portlet/fr_FR/${portlet.fname}`;
    const first = await TranslatorPage.open(page);
    await page.goto(form);

    const context = await browser.newContext();
    const otherPage = await context.newPage();
    await loginViaUrl(otherPage, config.users.admin);
    const second = await TranslatorPage.open(otherPage);
    await otherPage.goto(form);
    await second.translation("Title").fill("Titre");
    await second.press(second.submit);
    await context.close();

    await first.translation("Name").fill("Nom");
    await first.press(first.submit);
    await page.goto(form);
    await expect(first.translation("Title")).toHaveValue("Titre");
    await expect(first.translation("Name")).toHaveValue("Nom");
  });

  test("saves texts of the same moment", async () => {
    const form = `${config.url}admin/translator/portlet/fr_FR/${portlet.fname}`;
    const headers = await sessionCsrfHeaders(admin);
    const responses = await Promise.all(
      ["title", "name", "description", "title", "name", "description"].map(
        (field) =>
          admin.post<unknown>(form, {
            headers,
            form: {
              title: "",
              shownTitle: "",
              name: "",
              shownName: "",
              description: "",
              shownDescription: "",
              [field]: `Nouveau ${field}`,
            },
          }),
      ),
    );
    expect(responses.map((response) => response.status())).toEqual(
      responses.map(() => 200),
    );
    const reloaded = await admin.get<unknown>(form);
    const saved = await reloaded.text();
    for (const field of ["title", "name", "description"]) {
      expect(saved).toContain(`Nouveau ${field}`);
    }
  });

  test("saves a new message, but not a blank one, and changes it", async ({
    page,
  }) => {
    const code = `${portlet.fname}.message`;
    const translator = await TranslatorPage.open(page);
    await translator.show("Message", FRENCH);
    await translator.press(translator.addMessage);
    await translator.translation("Code").fill(code);
    await translator.translation("Value").fill(" ");
    await translator.press(translator.submit);
    await expect(translator.missingText).toBeVisible();
    await translator.translation("Value").fill("Hi {name");
    await translator.press(translator.submit);
    await expect(translator.translation("Value")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await translator.translation("Value").fill(ANY_TEXT);
    await translator.press(translator.submit);
    await expect(translator.saved).toBeVisible();

    await translator.press(translator.entry(code));
    await expect(translator.heading).toHaveText(`Translating message: ${code}`);
    await expect(translator.translation("Value")).toHaveValue(ANY_TEXT);
    await translator.translation("Value").fill("Valeur");
    await translator.press(translator.submit);
    await translator.press(translator.entry(code));
    await expect(translator.translation("Value")).toHaveValue("Valeur");
  });

  test("lets a user translate the portlets that they manage, and no messages", async ({
    browser,
  }) => {
    const manager = await importLocalAccount(admin, "manager", "Mona");
    const reader = await importLocalAccount(admin, "reader", "Rita");
    for (const account of [manager, reader]) {
      await grantPortlet(admin, account.username, "translator");
    }
    await grantManage(admin, manager.username);
    const form = `${config.url}admin/translator/portlet/fr_FR/${portlet.fname}`;
    const message = `${config.url}admin/translator/message/fr_FR`;

    for (const [account, status] of [
      [manager, 200],
      [reader, 403],
    ] as const) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await loginViaUrl(page, account);
      const translator = await TranslatorPage.open(page);
      await expect(translator.kind.getByRole("option")).toHaveText(["Portlet"]);
      await expect(translator.entry(portlet.title)).toHaveCount(
        status === 200 ? 1 : 0,
      );
      await expect(translator.noPortlets).toHaveCount(status === 200 ? 0 : 1);
      const opened = await page.goto(form);
      expect(opened?.status()).toBe(status);
      const messages = await page.goto(message);
      expect(messages?.status()).toBe(403);
      const headers = await sessionCsrfHeaders(page.request);
      const saved = await page.request.post<unknown>(form, {
        headers,
        form: { title: `By ${account.username}` },
      });
      expect(saved.status()).toBe(status);
      const refused = await page.request.post<unknown>(message, {
        headers,
        form: { code: "refused.message", value: "x" },
      });
      expect(refused.status()).toBe(403);
      await context.close();
    }
    // What was stored, in the form of an administrator
    const adminPage = await browser.newPage();
    await loginViaUrl(adminPage, config.users.admin);
    await adminPage.goto(form);
    await expect(
      portletContent(adminPage, "translator").getByRole("textbox", {
        name: "Title",
        exact: true,
      }),
    ).toHaveValue(`By ${manager.username}`);
    await adminPage.close();
  });

  test("needs the portlet's permission", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginViaUrl(page, config.users.staff);
    const response = await page.goto(`${config.url}admin/translator`);
    expect(response?.status()).toBe(403);
    await context.close();
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("opens the form of a portlet", async ({ page }) => {
      await page.goto(`${config.url}admin/translator`);
      const content = portletContent(page, "translator");
      await content
        .getByRole("combobox", { name: "Language" })
        .selectOption({ label: FRENCH });
      await content.getByRole("button", { name: "Show" }).click();
      await content
        .getByRole("link", { name: portlet.title, exact: true })
        .click();
      await expect(
        content.getByRole("textbox", { name: "Title", exact: true }),
      ).toHaveValue(portlet.title);
    });
  });
});
