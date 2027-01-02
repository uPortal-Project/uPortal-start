import { test, expect, Page } from "@playwright/test";
import { config } from "../general-config";
import { attributes, tabNames } from "../directory/people";
import {
  ADDED,
  ANCHOR,
  layoutAction,
  layoutTabs,
} from "../ux/utils/layout-api";
import { importXml } from "../ux/utils/local-account-utils";
import { addPerson, readFixtures, tomcatPort } from "./fixtures.mjs";
import {
  DIRECTORY,
  expectIdentityProvider,
  expectSignedIn,
  FORGED,
  loseSession,
  SECRET,
  submitPassword,
} from "./sign-in";

/*
 * A site that signs people in with Shibboleth: Apache httpd with mod_shib in
 * front of the portal's Tomcat, and a Shibboleth identity provider with
 * made-up people. httpd lets nobody through without a session, and the
 * portal takes the user from REMOTE_USER. docs/shibboleth-tests.md says how
 * to run this and what it leaves out.
 *
 * The tests tagged @core run on every push.
 */
test.skip(
  DIRECTORY === "",
  "needs the containers of start.sh and a portal that configure.sh changed",
);

/** The tab of the group "Shibboleth Chemists" (data/). */
const TAB = "Shibboleth Chemistry";

/** Open the portal, which sends the browser to the identity provider. */
async function signIn(
  page: Page,
  username: string,
  displayName: string,
): Promise<void> {
  await page.goto(config.url);
  await submitPassword(page, username, SECRET);
  await expectSignedIn(page, displayName);
  expect(page.url().startsWith(config.url), page.url()).toBe(true);
}

test(
  "a person of the portal signs in and gets their own page",
  { tag: "@core" },
  async ({ page }) => {
    const { username, password, displayName } = config.users.student;

    // Their password in the portal's database is of no use here
    await page.goto(config.url);
    await submitPassword(page, username, password);
    await expect(page.locator(".output--error")).toBeVisible();
    await submitPassword(page, username, SECRET);
    await expectSignedIn(page, displayName);

    // A tab that new people don't have
    expect(await tabNames(page.request)).toContain("LMS");
  },
);

test(
  "a link to a tab opens after the identity provider",
  { tag: "@core" },
  async ({ page }) => {
    const { username, displayName } = config.users.student;
    const link = `${config.url}f/lms/normal/render.uP`;
    await page.goto(link);
    await submitPassword(page, username, SECRET);
    await expectSignedIn(page, displayName);
    await expect(
      page.locator(".portal-navigation.active .portal-navigation-label"),
    ).toHaveText("LMS");
    expect(new URL(page.url()).pathname).toBe(new URL(link).pathname);
  },
);

test("a link with parameters opens after the identity provider", async ({
  page,
}) => {
  const { username, displayName } = config.users.student;
  const parameters = new URLSearchParams([["pP_text", "a&b=c dé学"]]);
  await page.goto(
    `${config.url}p/notification-list/max/render.uP?${parameters.toString()}`,
  );
  await submitPassword(page, username, SECRET);
  await expectSignedIn(page, displayName);
  await expect(
    page.locator(".up-portlet-wrapper.notification-list"),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("pP_text")).toBe("a&b=c dé学");
});

test(
  "a person whom the portal has never seen gets an account",
  { tag: "@core" },
  async ({ browser, page }) => {
    const username = `shib-new-${Date.now()}`;
    await addPerson(DIRECTORY, username);

    await signIn(page, username, username);
    const [welcome, ...others] = await layoutTabs(page.request);
    expect(others).toEqual([]);
    expect(welcome.portlets).not.toContain(ADDED);
    await layoutAction(page, {
      action: "addPortlet",
      fname: ADDED,
      elementID: welcome.ids[ANCHOR],
      position: "insertBefore",
    });

    // The account keeps the change for the next sign-in
    const context = await browser.newContext();
    const next = await context.newPage();
    await signIn(next, username, username);
    await expect(next.locator(`.up-portlet-wrapper.${ADDED}`)).toBeVisible();
    await context.close();
  },
);

test(
  "attributes of the identity provider reach the portal and a group",
  { tag: "@core" },
  async ({ browser, page }) => {
    const { username, displayName } = config.users.admin;
    const administrator = await browser.newContext();
    const admin = await administrator.newPage();
    await signIn(admin, username, displayName);
    for (const { name, xml } of await readFixtures()) {
      await importXml(admin.request, name, xml);
    }
    await administrator.close();

    await signIn(page, "shib-chemist", "Cleo Chemist");
    const { eduPersonAffiliation, ...others } = await attributes(page.request);
    expect(others).toEqual({
      sub: "shib-chemist",
      name: "Cleo Chemist",
      email: "cleo@example.org",
      employeeType: ["chemist"],
    });
    // The identity provider doesn't keep an order
    expect(eduPersonAffiliation).toHaveLength(2);
    expect(eduPersonAffiliation).toEqual(
      expect.arrayContaining(["staff", "member"]),
    );
    // The group "Shibboleth Chemists" takes everybody with this employeeType
    expect(await tabNames(page.request)).toContain(TAB);

    // Somebody of whom the identity provider releases only the user name
    const context = await browser.newContext();
    const other = await context.newPage();
    await signIn(other, "shib-bare", "shib-bare");
    expect(await attributes(other.request)).toEqual({
      sub: "shib-bare",
      name: "shib-bare",
    });
    expect(await tabNames(other.request)).not.toContain(TAB);
    await context.close();
  },
);

test("a name keeps its accents and scripts", async ({ page }) => {
  const name = "Zoë Müller-Łukasz 学生";
  await signIn(page, "shib-names", name);
  expect(await attributes(page.request)).toEqual({ sub: "shib-names", name });
});

test(
  "signing out ends the sessions of the portal and of both providers",
  { tag: "@core" },
  async ({ page }) => {
    const { username, displayName } = config.users.student;
    await signIn(page, username, displayName);
    await page.locator(".portal-logout").click();
    await expect(page.locator("body")).toContainText(
      "The logout operation is complete",
    );

    // With a session at either provider, the portal would open
    await page.goto(config.url);
    await expectIdentityProvider(page);
  },
);

test("a second visit doesn't ask for the password again", async ({ page }) => {
  const { username, displayName } = config.users.student;
  await signIn(page, username, displayName);
  await page.goto("about:blank");
  await loseSession(page.context(), "service provider");
  await page.context().clearCookies({ name: config.sessionCookie });

  await page.goto(config.url);
  await expectSignedIn(page, displayName);
});

test("after the service provider's session has ended, a person signs in again and goes on", async ({
  page,
}) => {
  const { username, displayName } = config.users.student;
  await signIn(page, username, displayName);
  await page.goto("about:blank");
  await loseSession(page.context(), "service provider");
  await loseSession(page.context(), "identity provider");

  await page.goto(`${config.url}f/lms/normal/render.uP`);
  await submitPassword(page, username, SECRET);
  await expectSignedIn(page, displayName);
  await expect(
    page.locator(".portal-navigation.active .portal-navigation-label"),
  ).toHaveText("LMS");
  expect(await tabNames(page.request)).toContain("LMS");
});

test(
  "at Tomcat's own port, headers of a browser don't sign anybody in",
  { tag: "@core" },
  async ({ playwright }) => {
    const portal = `http://localhost:${await tomcatPort(DIRECTORY)}/uPortal/`;
    const visitor = await playwright.request.newContext({
      extraHTTPHeaders: FORGED,
    });
    for (const address of [portal, `${portal}Login`]) {
      const response = await visitor.get<unknown>(address);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain('id="portalCASLoginLink"');
      expect(html).not.toContain("You are signed in as");
    }
    await visitor.dispose();
  },
);

test("headers of a browser don't change who a signed-in person is", async ({
  browser,
}) => {
  const context = await browser.newContext({ extraHTTPHeaders: FORGED });
  const page = await context.newPage();
  await signIn(page, "shib-bare", "shib-bare");
  expect(await attributes(page.request)).toEqual({
    sub: "shib-bare",
    name: "shib-bare",
  });
  await context.close();
});
