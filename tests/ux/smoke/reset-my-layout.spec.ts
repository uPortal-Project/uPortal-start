import { test, expect, Page, Locator } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  logout,
  sessionCsrfHeaders,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { setUserLocale } from "../utils/user-locale";
import { ownUser } from "../utils/own-users";

/*
 * What the Reset My Layout channel (fname reset-my-layout) does for users.
 * The quickstart data places it in no layout, so the tests open it at
 * /p/reset-my-layout.
 *
 * The channel explains what it does and that the default layout shows the
 * next time a page loads, with a Reset Now button. Reset Now asks for
 * confirmation, naming the user; Cancel goes back without changing anything.
 * Reset Layout resets the signed-in user's own layout and says so; Continue
 * goes back to the start. Every page of the user shows the default tabs and
 * portlets at its next load. Other users' layouts do not change.
 *
 * Every test makes its own starting point: it adds a tab of its own to the
 * user's layout through the layout API, so a layout that is still customized
 * shows that tab, and a reset one does not. Tabs the tests add are removed
 * afterwards, so the users keep the quickstart's default layout.
 *
 * The locators use roles and names only, so the same tests describe the
 * portlet and any replacement that keeps its behaviour.
 */
const URL = `${config.url}p/reset-my-layout`;
const WELCOME_URL = `${config.url}f/welcome/normal/render.uP`;
const LAYOUT_API = `${config.url}api/layout`;

const STUDENT_TABS = ["Welcome", "Academics", "LMS", "Campus"];
const STUDENT_WELCOME_PORTLETS = ["Bookmarks", "Calendar", "My Drives"];
// The tabs of a user of a spec's own (own-users.ts), who is in no group
const OWN_USER_TABS = ["Welcome"];

/** The channel, which the theme marks with its fname. */
function channel(page: Page): Locator {
  return page.locator("section.up-portlet-wrapper.reset-my-layout");
}

async function openChannel(page: Page): Promise<Locator> {
  await page.goto(URL);
  await waitForPortalRequestsToSettle(page);
  const content = channel(page);
  await expect(content).toBeVisible();
  return content;
}

/** Opens the Welcome tab, a page with the user's tabs and a CSRF token. */
async function openWelcome(page: Page): Promise<void> {
  await page.goto(WELCOME_URL);
  await waitForPortalRequestsToSettle(page);
}

/** Adds a one-column tab to the signed-in user's layout; resolves to its ID. */
async function addTab(page: Page, name: string): Promise<string> {
  await openWelcome(page);
  const response = await page.request.post<{ tabId?: string }>(LAYOUT_API, {
    headers: await sessionCsrfHeaders(page.request),
    form: {
      action: "addTab",
      "widths[]": "100",
      tabName: name,
    },
  });
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.tabId, "the new tab's ID").toBeTruthy();
  return body.tabId ?? "";
}

/** Removes the tabs of that name from the signed-in user's layout. */
async function removeTabs(page: Page, name: string): Promise<void> {
  await openWelcome(page);
  const ids = await page
    .locator(".portal-navigation", {
      has: page.locator(".portal-navigation-label", { hasText: name }),
    })
    .evaluateAll((tabs) =>
      tabs.map((tab) => tab.id.replace(/^portalNavigation_/, "")),
    );
  for (const id of ids) {
    const response = await page.request.post<unknown>(LAYOUT_API, {
      headers: await sessionCsrfHeaders(page.request),
      form: {
        action: "removeElement",
        elementID: id,
      },
    });
    expect(response.status()).toBe(200);
  }
}

async function tabNames(page: Page): Promise<string[]> {
  await openWelcome(page);
  return page.locator(".portal-navigation-label").allTextContents();
}

/** Signs out and in again, which is when a reset layout shows. */
async function signInAgain(
  page: Page,
  user: Record<string, string>,
): Promise<void> {
  await logout(page);
  await loginViaUrl(page, user);
}

/** Opens the channel and goes through Reset Now to the confirmation. */
async function startReset(page: Page): Promise<Locator> {
  const content = await openChannel(page);
  await content.getByRole("button", { name: "Reset Now" }).click();
  await expect(
    content.getByRole("button", { name: "Reset Layout" }),
  ).toBeVisible();
  return content;
}

async function expectStartView(content: Locator): Promise<void> {
  await expect(content).toContainText(
    "Use this portlet to reset your portal layout to the defaults.",
  );
  await expect(content).toContainText(
    "NOTE: The default layout shows the next time a page loads.",
  );
  await expect(
    content.getByRole("button", { name: "Reset Now" }),
  ).toBeVisible();
  await expect(
    content.getByRole("button", { name: "Reset Layout" }),
  ).toHaveCount(0);
}

test.describe("Reset My Layout", () => {
  // The tests reset the student's layout: one at a time, and a retry runs
  // them all again from the first
  test.describe.configure({ mode: "serial" });

  // A student whose layout no other spec changes: another spec's sign-in as
  // the same user would let its session reload the layout in the middle
  const USER = config.users.riley;

  // Each test owns a tab name, so a test's leftovers cannot pass another test
  let tab: string;

  test.beforeEach(async ({ page }, testInfo) => {
    // Tab names hold at most 35 characters
    tab = `Reset test ${testInfo.testId.slice(-8)}`;
    await loginViaUrl(page, USER);
  });

  test.afterEach(async ({ page }) => {
    // A new session, so every test cleans up the layout as stored
    await signInAgain(page, USER);
    await removeTabs(page, tab);
    await logout(page);
  });

  test("explains the reset and offers Reset Now", async ({ page }) => {
    const content = await openChannel(page);

    await expectStartView(content);
    await expect(content.getByRole("button", { name: "Cancel" })).toHaveCount(
      0,
    );
  });

  test("asks for confirmation, naming the user", async ({ page }) => {
    const content = await startReset(page);

    await expect(
      content.getByRole("heading", { name: "Reset User Layout", exact: true }),
    ).toBeVisible();
    await expect(content).toContainText(
      "Resetting a user's layout is irreversible.",
    );
    await expect(content).toContainText(
      `Are you sure you want to reset the layout for ${USER.username}?`,
    );
    await expect(content.getByRole("button", { name: "Cancel" })).toBeVisible();
    await expect(
      content.getByRole("button", { name: "Reset Now" }),
    ).toHaveCount(0);
  });

  test("Cancel goes back and keeps the layout", async ({ page }) => {
    await addTab(page, tab);
    const content = await startReset(page);

    await content.getByRole("button", { name: "Cancel" }).click();

    await expectStartView(content);
    await signInAgain(page, USER);
    expect(await tabNames(page)).toContain(tab);
  });

  test("Reset Layout says the layout has been reset, and Continue starts over", async ({
    page,
  }) => {
    await addTab(page, tab);
    const content = await startReset(page);

    await content.getByRole("button", { name: "Reset Layout" }).click();

    await expect(content).toContainText("Success");
    await expect(content).toContainText(
      `Layout for ${USER.username} has been reset`,
    );
    await expect(
      content.getByRole("button", { name: "Reset Layout" }),
    ).toHaveCount(0);
    await content.getByRole("button", { name: "Continue" }).click();
    await expectStartView(content);
  });

  test("the default tabs and portlets come back at the next sign-in", async ({
    page,
  }) => {
    await addTab(page, tab);
    const content = await startReset(page);
    await content.getByRole("button", { name: "Reset Layout" }).click();
    await expect(content).toContainText("Success");

    // The page shows the default layout at its next load
    expect(await tabNames(page)).toEqual(STUDENT_TABS);

    await signInAgain(page, USER);
    expect(await tabNames(page)).toEqual(STUDENT_TABS);
    for (const title of STUDENT_WELCOME_PORTLETS) {
      await expect(
        page.locator(".up-portlet-titlebar").getByTitle(title),
      ).toBeVisible();
    }
  });

  // The profiles of a user share one layout, such as one for phones
  test("resets the layout for every profile of the user", async ({ page }) => {
    const signInWith = async (profile: string) => {
      await logout(page);
      await page.goto(
        `${config.url}Login?userName=${USER.username}&password=${USER.password}&profile=${profile}`,
      );
      await expect(page.locator("div.user-name")).toContainText(
        USER.displayName,
      );
    };
    await addTab(page, tab);
    await signInWith("respondr");
    expect(await tabNames(page)).toEqual([...STUDENT_TABS, tab]);

    const content = await startReset(page);
    await content.getByRole("button", { name: "Reset Layout" }).click();
    await expect(content).toContainText("Success");

    for (const profile of ["respondr", "desktop"]) {
      await signInWith(profile);
      expect(await tabNames(page), profile).toEqual(STUDENT_TABS);
    }
  });

  test("leaves other users' layouts alone", async ({ page }) => {
    // It signs in six times, which takes up to 26 s on a busy machine
    test.setTimeout(60_000);
    // Another user customizes their layout, then the student resets theirs.
    // The other user is one of this spec's own (own-users.ts), not staff,
    // whose tabs per-role-pages.spec.ts and layout/pages.spec.ts check and
    // measure in parallel.
    const other = ownUser("bystander");
    await signInAgain(page, other);
    // A run that was stopped or timed out leaves its tab, with the same name
    await removeTabs(page, tab);
    expect(await tabNames(page), "the starting point").toEqual(OWN_USER_TABS);
    try {
      await addTab(page, tab);
      await signInAgain(page, USER);
      const content = await startReset(page);
      await content.getByRole("button", { name: "Reset Layout" }).click();
      await expect(content).toContainText("Success");

      await signInAgain(page, other);
      expect(await tabNames(page)).toEqual([...OWN_USER_TABS, tab]);
    } finally {
      await signInAgain(page, other);
      await removeTabs(page, tab);
      expect(await tabNames(page)).toEqual(OWN_USER_TABS);
      await signInAgain(page, USER);
    }
  });
});

test.describe("Reset My Layout as a guest", () => {
  test("is not offered to guests", async ({ page }) => {
    // The channel is published to Authenticated Users only; the portal asks
    // guests to sign in instead of rendering it
    await page.goto(URL);

    await expect(
      page.locator(".portal-navigation-label").first(),
    ).toBeAttached();
    await expect(channel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reset Now" })).toHaveCount(
      0,
    );
  });
});

/*
 * The channel is the <up-reset-my-layout> web component (a "Web Component"
 * channel, uPortal MOD-D18) backed by /api/v6-0/layout/reset. These tests
 * cover what the component adds to the portlet's behaviour.
 */
test.describe("Reset My Layout web component", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.student);
  });

  test.afterEach(async ({ page }) => {
    await logout(page);
  });

  test("is the up-reset-my-layout element, with the portal's context", async ({
    page,
  }) => {
    const content = await openChannel(page);

    const element = content.locator("up-reset-my-layout");
    await expect(element).toHaveAttribute("fname", "reset-my-layout");
    await expect(element).toHaveAttribute("locale", /^en/);
    await expect(element).toHaveAttribute(
      "context-path",
      config.url.replace(/^https?:\/\/[^/]+/, "").replace(/\/$/, ""),
    );
    await expect(element).toHaveAttribute("csrf-header", /.+/);
    await expect(element).toHaveAttribute("csrf-token", /.+/);
    await expect(
      page.locator('script[type="module"][src*="/up-reset-my-layout-"]'),
    ).toHaveCount(1);
  });

  test("moves focus through the steps from the keyboard", async ({ page }) => {
    const content = await openChannel(page);

    await content.getByRole("button", { name: "Reset Now" }).focus();
    await page.keyboard.press("Enter");
    await expect(
      content.getByRole("heading", { name: "Reset User Layout", exact: true }),
    ).toBeFocused();

    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(content.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      content.getByRole("button", { name: "Reset Now" }),
    ).toBeFocused();
  });

  test("keeps the confirmation when the reset fails", async ({ page }) => {
    await page.route("**/api/v6-0/layout/reset", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, body: "boom" })
        : route.fallback(),
    );
    const content = await startReset(page);

    await content.getByRole("button", { name: "Reset Layout" }).click();

    await expect(content.getByRole("alert")).toHaveText(
      "Your layout could not be reset. Try again later.",
    );
    await expect(
      content.getByRole("button", { name: "Reset Layout" }),
    ).toBeEnabled();
    await expect(content).not.toContainText("Success");
  });

  test("asks the user to sign in again when the session has ended", async ({
    page,
  }) => {
    const content = await startReset(page);
    // The session ends while the confirmation is open
    await page.context().clearCookies();

    await content.getByRole("button", { name: "Reset Layout" }).click();

    await expect(content.getByRole("alert")).toHaveText(
      "Your session has expired. Sign in again to reset your layout.",
    );
  });
});

/*
 * The component in the user's language (MOD-D49): its texts come from the
 * portal's Spanish and French messages.
 */
test.describe("Reset My Layout in Spanish and French", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, config.users.developer);
  });

  test.afterEach(async ({ page }) => {
    await setUserLocale(page, "en_US");
    await logout(page);
  });

  for (const { code, language, resetNow, heading } of [
    {
      code: "es_ES",
      language: "es",
      resetNow: "Reiniciar ahora",
      heading: "Restablecer diseño de usuario",
    },
    {
      code: "fr_FR",
      language: "fr",
      resetNow: "Réinitialiser maintenant",
      heading: "Réinitialiser la mise en page de l'utilisateur",
    },
  ]) {
    test(`speaks ${language} to a user whose language is ${code}`, async ({
      page,
    }) => {
      await setUserLocale(page, code);

      const content = await openChannel(page);

      await expect(content.locator("up-reset-my-layout")).toHaveAttribute(
        "locale",
        new RegExp(`^${language}`),
      );
      await content.getByRole("button", { name: resetNow }).click();
      await expect(
        content.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
    });
  }
});
