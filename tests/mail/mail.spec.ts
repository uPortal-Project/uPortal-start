import {
  test,
  expect,
  APIRequestContext,
  Browser,
  Page,
} from "@playwright/test";
import { config } from "../general-config";
import { TenantManagerPage } from "../ux/admin/pages/tenant-manager.page";
import {
  Account,
  importLocalAccount,
  importNamedAccount,
} from "../ux/utils/local-account-utils";
import {
  expectLoginRefused,
  loginViaApi,
  loginViaPage,
  loginViaUrl,
  openLoginForm,
  submitLoginForm,
  waitForPortalRequestsToSettle,
} from "../ux/utils/ux-general-utils";
import { MAIL_API, Mail, mailHtml, mailsTo, onlyMailTo } from "./mailbox";

/*
 * The mails with a link to set a password, from the form that asks for one to the sign-in with the
 * new password. The portal sends them to a real mail server (start.sh), and the tests open the
 * link that they find there.
 *
 * Needs a portal that configure.sh pointed at the mail server, and MAIL_API. Without MAIL_API the
 * tests are skipped. The test of the tenant leaves fragments and groups in the database, so CI
 * runs this file after all others.
 */
test.skip(MAIL_API === "", "needs a mail server (MAIL_API)");

const NEW_PASSWORD = "Mailed-Passw0rd";
const MINUTE = 60_000;

let admin: APIRequestContext;

test.beforeEach(async ({ playwright }) => {
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
});

test.afterEach(async () => {
  await admin.dispose();
});

/** Fills in Forgot Password, and returns the text of the page that follows. */
async function requestReset(
  page: Page,
  username: string,
): Promise<string | null> {
  await page.goto(`${config.url}p/forgot-password/max/render.uP`);
  await waitForPortalRequestsToSettle(page);
  await page
    .getByRole("textbox", { name: "Username", exact: true })
    .fill(username);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  const heading = page.getByRole("heading", { name: "Check your email" });
  await expect(heading).toBeVisible();
  return page.locator("div.card.portlet", { has: heading }).textContent();
}

/** Opens the mail in a browser of its own, as its reader does, and follows the link. */
async function openLinkIn(mail: Mail, browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setContent(mailHtml(mail));
  await page.getByRole("link", { name: "use this secure URL" }).click();
  await page.waitForURL(`${config.url}**`);
  await waitForPortalRequestsToSettle(page);
  return page;
}

async function setPassword(page: Page): Promise<void> {
  await expect(
    page.getByRole("heading", { name: "Set new account password" }),
  ).toBeVisible();
  for (const name of ["password", "confirmPassword"]) {
    await page
      .locator(`input[type="password"][name="${name}"]`)
      .fill(NEW_PASSWORD);
  }
  await page
    .getByRole("button", { name: "Update Password", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Success" })).toBeVisible();
}

/** The link shows this page, without a form for a password. */
async function expectLinkRefused(page: Page, reason: string): Promise<void> {
  await expect(
    page.getByRole("heading", { name: "Invalid password reset URL" }),
  ).toBeVisible();
  await expect(page.getByText(reason)).toBeVisible();
  await expect(page.locator('input[name="confirmPassword"]')).toHaveCount(0);
}

test("a reset by mail ends in a sign-in, and the link works once", async ({
  browser,
  page,
}) => {
  const account: Account = await importLocalAccount(admin, "mail", "Mia");
  await requestReset(page, account.username);
  const mail = await onlyMailTo(admin, `${account.username}@example.org`);
  expect(mail.subject).toBe("Reset your password");

  const reader = await openLinkIn(mail, browser);
  await setPassword(reader);
  await reader.context().close();

  await page.goto(config.url);
  await openLoginForm(page);
  await submitLoginForm(page, account.username, account.password);
  await expectLoginRefused(page);
  await loginViaPage(page, { ...account, password: NEW_PASSWORD });

  const again = await openLinkIn(mail, browser);
  await expectLinkRefused(
    again,
    "We were unable to validate your password reset URL",
  );
  await again.context().close();
});

test("the link works for an hour", async ({ browser, page }) => {
  const account = await importLocalAccount(admin, "mail", "Mia");
  await requestReset(page, account.username);
  const mail = await onlyMailTo(admin, `${account.username}@example.org`);
  const token = /pP_loginToken=(\w+)/.exec(mailHtml(mail))?.[1] ?? "";

  /** Makes the portal believe that it sent the mail that long ago. */
  async function sentAgo(milliseconds: number): Promise<void> {
    await importNamedAccount(admin, account.username, "Mia", {
      loginToken: token,
      loginTokenIssued: new Date(Date.now() - milliseconds).toISOString(),
    });
  }

  await sentAgo(55 * MINUTE);
  const inTime = await openLinkIn(mail, browser);
  await expect(
    inTime.getByRole("heading", { name: "Set new account password" }),
  ).toBeVisible();
  await inTime.context().close();

  await sentAgo(61 * MINUTE);
  const late = await openLinkIn(mail, browser);
  await expectLinkRefused(late, "This password reset URL has expired.");
  await late.context().close();
});

test("an unknown address gets the same page and no mail", async ({ page }) => {
  const account = await importLocalAccount(admin, "mail", "Mia");
  const known = await requestReset(page, account.username);
  // The portal sends the mail before it shows the page
  await onlyMailTo(admin, `${account.username}@example.org`);

  const unknown = `${account.username}-unknown@example.org`;
  expect(await requestReset(page, unknown)).toBe(known);
  expect(await mailsTo(admin, unknown)).toHaveLength(0);
});

test("the contact of a new tenant sets a password and signs in", async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = `${Date.now()}`.slice(-9);
  const contact = `mail-tenant-admin-${stamp}`;

  await loginViaUrl(page, config.users.admin);
  const tenants = await TenantManagerPage.open(page);
  await tenants.add();
  await tenants.field("Name:").fill(`Mail Tenant ${stamp}`);
  await tenants.field("Admin Contact Username:").fill(contact);
  await tenants.field("Admin Contact Email:").fill(`${contact}@example.org`);
  await tenants.field("Tenant Org Value").fill("mail-org");
  await tenants.submit();
  await expect(tenants.heading).toHaveText("Report: Add a Tenant");
  await expect(tenants.results.filter({ hasText: /FAIL|ABORT/ })).toHaveCount(
    0,
  );

  const mail = await onlyMailTo(admin, `${contact}@example.org`);
  expect(mail.subject).toBe("New tenant account");
  const reader = await openLinkIn(mail, browser);
  await setPassword(reader);
  await loginViaUrl(reader, {
    username: contact,
    password: NEW_PASSWORD,
    displayName: contact,
  });
  await reader.context().close();
});
