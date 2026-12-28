import {
  test,
  expect,
  APIRequestContext,
  Browser,
  BrowserContext,
  Page,
  PlaywrightWorkerArgs,
} from "@playwright/test";
import { config } from "../../general-config";
import {
  expectLoginForm,
  expectSignedOut,
  loginViaApi,
  loginViaPage,
  sessionCsrfHeaders,
  submitLoginForm,
} from "../utils/ux-general-utils";
import {
  ADDED,
  ANCHOR,
  layoutAction,
  layoutTabs,
  removeElement,
} from "../utils/layout-api";

/*
 * What people do with CAS every day, with real tickets of the CAS server that
 * the portal uses (docs/authentication.md). uportal-auth.spec.ts has the login
 * form, a wrong password and an administrator's deep link.
 */
const LOGIN = `${config.url}Login`;
const CAS_LOGIN = `${config.casUrl}login?service=${encodeURIComponent(LOGIN)}`;

test.skip(config.authMode !== "cas", "needs a portal with -PauthMode=cas");

async function expectSignedIn(page: Page, displayName: string): Promise<void> {
  await expect(page.locator("div.user-name")).toHaveText(
    `You are signed in as ${displayName}`,
  );
}

/** The portal's own session cookie. CAS and other applications have theirs. */
async function portalSession(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies(config.url);
  return cookies.find(({ name }) => name === config.sessionCookie)?.value ?? "";
}

/**
 * What an expired portal session leaves: CAS still knows the user. The page is
 * left first. Its own requests would start sessions while the next page loads,
 * and get in the way of the portal's cookie check.
 */
async function losePortalSession(page: Page): Promise<void> {
  expect(await portalSession(page.context())).not.toBe("");
  await page.goto("about:blank");
  await page.context().clearCookies({ name: config.sessionCookie });
}

/**
 * The address with a ticket that CAS sends a browser back to, not opened yet.
 * It signs in at CAS as a browser does, with a session of its own.
 */
async function ticketAddress(
  playwright: PlaywrightWorkerArgs["playwright"],
  username: string,
  service = LOGIN,
): Promise<string> {
  const form = `${config.casUrl}login?service=${encodeURIComponent(service)}`;
  const cas = await playwright.request.newContext();
  try {
    const loginPage = await cas.get<unknown>(form);
    const page = await loginPage.text();
    const execution = /name="execution" value="([^"]+)"/.exec(page)?.[1] ?? "";
    const response = await cas.post<unknown>(form, {
      form: { username, password: username, execution, _eventId: "submit" },
      maxRedirects: 0,
    });
    const address = response.headers().location;
    expect(address, "CAS sends the user back").toContain("ticket=ST-");
    return address;
  } finally {
    await cas.dispose();
  }
}

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

async function removeAdded(request: APIRequestContext): Promise<void> {
  for (const { portlets, ids } of await layoutTabs(request)) {
    if (portlets.includes(ADDED)) await removeElement(request, ids[ADDED]);
  }
}

test("sign in, change the page, sign out, sign in again", async ({ page }) => {
  // Only this spec changes the layout of the staff user on a portal with CAS
  const user = config.users.staff;
  await page.goto(config.url);
  const guestSession = await portalSession(page.context());

  await loginViaPage(page, user);
  const firstSession = await portalSession(page.context());
  expect(firstSession).not.toBe(guestSession);
  await removeAdded(page.request);
  const before = await layoutTabs(page.request);
  const welcome = before.find(({ portlets }) => portlets.includes(ANCHOR));
  await layoutAction(page, {
    action: "addPortlet",
    fname: ADDED,
    elementID: welcome?.ids[ANCHOR] ?? "",
    position: "insertBefore",
  });

  // The same page again, and a second page in the same browser
  await page.goto(config.url);
  await expectSignedIn(page, user.displayName);
  const second = await page.context().newPage();
  await second.goto(config.url);
  await expectSignedIn(second, user.displayName);

  await page.click(".portal-logout");
  await expectSignedOut(page);
  await second.reload();
  await expectSignedOut(second);

  await loginViaPage(page, user);
  expect(await portalSession(page.context())).not.toBe(firstSession);
  await expect(page.locator(".portal-navigation-label")).toHaveText(
    before.map(({ name }) => name),
  );
  await expect(page.locator(`.up-portlet-wrapper.${ADDED}`)).toBeVisible();
  const after = await layoutTabs(page.request);
  const tab = after.find(({ portlets }) => portlets.includes(ANCHOR));
  expect(tab?.portlets.indexOf(ADDED)).toBe(
    (tab?.portlets.indexOf(ANCHOR) ?? 0) - 1,
  );
  await removeAdded(page.request);
});

test("a user the portal has never seen signs in from four browsers at once", async ({
  browser,
  playwright,
  request,
}) => {
  const username = `cas-first-${test.info().parallelIndex}`;
  await loginViaApi(request, config.users.admin);
  await request.delete<unknown>(`${config.url}api/entity/user/${username}`, {
    headers: await sessionCsrfHeaders(request),
  });

  const pages: Page[] = [];
  const addresses: string[] = [];
  for (let index = 0; index < 4; index++) {
    pages.push(await newPage(browser));
    addresses.push(await ticketAddress(playwright, username));
  }
  await Promise.all(
    pages.map(async (page, index) => page.goto(addresses[index])),
  );

  const sessions = new Set<string>();
  for (const page of pages) {
    // CAS sends no attributes here, so the name is the user name
    await expectSignedIn(page, username);
    await page.goto(config.url);
    await expectSignedIn(page, username);
    await expect(page.locator(".portal-navigation-label")).toHaveText([
      "Welcome",
    ]);
    sessions.add(await portalSession(page.context()));
  }
  expect(sessions.size).toBe(4);
  await Promise.all(pages.map(async (page) => page.context().close()));
});

test("a deep link leads through CAS to the portlet, with its parameters", async ({
  page,
}) => {
  const user = config.users.student;
  const parameters = new URLSearchParams([
    ["pP_text", "a&b=c dé学"],
    ["pP_list", "1+1"],
    ["pP_list", "50%"],
  ]);
  const link = `${config.url}p/notification-list/max/render.uP?${parameters.toString()}`;
  const expectPortlet = async (): Promise<void> => {
    await expectSignedIn(page, user.displayName);
    await expect(
      page.locator(".up-portlet-wrapper.notification-list"),
    ).toBeVisible();
    const { searchParams } = new URL(page.url());
    expect(searchParams.getAll("pP_text")).toEqual(["a&b=c dé学"]);
    expect(searchParams.getAll("pP_list")).toEqual(["1+1", "50%"]);
  };

  await page.goto(link);
  await expectLoginForm(page);
  await submitLoginForm(page, user.username, user.password);
  await expectPortlet();

  // The portal session is over, and CAS doesn't ask for the password again
  await losePortalSession(page);
  await page.goto(link);
  await expectPortlet();
});

test("a link to a tab leads through CAS to that tab", async ({ page }) => {
  const user = config.users.student;
  // Not the tab that a sign-in opens, and one that a guest doesn't have
  const link = `${config.url}f/lms/normal/render.uP`;
  const expectTab = async (): Promise<void> => {
    await expectSignedIn(page, user.displayName);
    await expect(
      page.locator(".portal-navigation.active .portal-navigation-label"),
    ).toHaveText("LMS");
    await expect(
      page.locator(".up-portlet-wrapper.basiclti-portlet"),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(new URL(link).pathname);
  };

  await page.goto(link);
  await expectLoginForm(page);
  await submitLoginForm(page, user.username, user.password);
  await expectTab();

  // The portal session is over, and CAS doesn't ask for the password again
  await losePortalSession(page);
  await page.goto(link);
  await expectTab();
});

test("Sign In doesn't ask a user of CAS for the password again", async ({
  page,
}) => {
  await loginViaPage(page, config.users.student);
  await losePortalSession(page);
  await page.goto(`${config.url}f/welcome/normal/render.uP`);
  await expectSignedOut(page);

  await page.click("#portalCASLoginLink");
  await expectSignedIn(page, config.users.student.displayName);
});

async function expectRefused(page: Page, address: string): Promise<void> {
  const response = await page.goto(address);
  expect(response?.status()).toBe(403);
  await page.goto(config.url);
  await expectSignedOut(page);
}

test.describe("A ticket that CAS doesn't accept", () => {
  test("used twice", async ({ browser, page, playwright }) => {
    const address = await ticketAddress(
      playwright,
      config.users.student.username,
    );
    await page.goto(address);
    await expectSignedIn(page, config.users.student.displayName);

    const other = await newPage(browser);
    await expectRefused(other, address);
    await other.context().close();
  });

  test("for another service", async ({ page, playwright }) => {
    const address = await ticketAddress(
      playwright,
      config.users.student.username,
      new URL("/another/application", config.url).href,
    );
    const ticket = new URL(address).searchParams.get("ticket") ?? "";

    await expectRefused(page, `${LOGIN}?ticket=${ticket}`);
  });

  test("made up", async ({ page }) => {
    await expectRefused(page, `${LOGIN}?ticket=ST-1-madeup`);
  });

  test("made up, for somebody who is signed in", async ({ page }) => {
    await page.goto(CAS_LOGIN);
    await submitLoginForm(
      page,
      config.users.student.username,
      config.users.student.password,
    );
    await expectSignedIn(page, config.users.student.displayName);

    const response = await page.goto(`${LOGIN}?ticket=ST-1-madeup`);
    expect(response?.status()).toBe(403);
    await page.goto(config.url);
    await expectSignedIn(page, config.users.student.displayName);
  });
});
