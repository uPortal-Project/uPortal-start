import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  logout,
  sessionCsrfHeaders,
  unhidePortletOptionsMenus,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import {
  LAYOUT_API,
  LAYOUT_JSON,
  layoutAction,
  layoutTabs,
  removeElement,
} from "../utils/layout-api";

declare global {
  interface Window {
    // The skin's own scripts. The gallery is there once the panel is set up.
    up?: { gallery?: unknown };
  }
}

/*
 * Layouts in the Customize panel, with fewer columns than the tab has.
 * The page sent the new widths only, and the server refused three columns to
 * two. Two columns to one kept the second column, at a width of 0. The last
 * column must go, and its portlets move to the last one that stays.
 *
 * The tests work on a tab that they add to the layout of a user of their own,
 * and one on the Welcome tab, whose portlets come from a fragment. Those must
 * keep their node ids: the user's settings and window states are stored under
 * them.
 */
const TAB = "Fewer columns";
// One for each column of the new tab, all in the users' subscribe permissions
const PORTLETS = ["what-is-uportal", "calendar", "bookmarks"];

interface Folder {
  ID: string;
  name?: string;
  fname?: string;
  content?: Folder[];
}

/** The tab's columns, each with its id and its portlets' fnames. */
async function columns(
  page: Page,
  tabName = TAB,
): Promise<{ id: string; portlets: (string | undefined)[] }[]> {
  const response = await page.request.get<{
    layout: { navigation: { tabs: Folder[] } };
  }>(LAYOUT_JSON);
  const { layout } = await response.json();
  const tab = layout.navigation.tabs.find(({ name }) => name === tabName);
  return (tab?.content ?? []).map((column) => ({
    id: column.ID,
    portlets: (column.content ?? []).map(({ fname }) => fname),
  }));
}

async function removeTab(page: Page): Promise<void> {
  for (const tab of await layoutTabs(page.request)) {
    if (tab.name === TAB) await removeElement(page.request, tab.id);
  }
}

/** Adds the tab with three columns and a portlet in each, and opens it. */
async function openThreeColumnTab(page: Page): Promise<void> {
  const form = new URLSearchParams({ action: "addTab", tabName: TAB });
  for (const width of ["33", "34", "33"]) form.append("widths[]", width);
  const response = await page.request.post<{ tabId: string }>(LAYOUT_API, {
    data: form.toString(),
    headers: {
      ...(await sessionCsrfHeaders(page.request)),
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });
  expect(response.status(), "add the tab").toBe(200);
  const { tabId } = await response.json();
  const added = await columns(page);
  for (const [index, { id }] of added.entries()) {
    await layoutAction(page, {
      action: "addPortlet",
      fname: PORTLETS[index],
      elementID: id,
    });
  }
  await page.goto(`${config.url}f/${tabId}/normal/render.uP`);
  await waitForPortalRequestsToSettle(page);
}

function layoutThumb(page: Page, widths: string): Locator {
  return page.locator(
    `.layouts-list .layout-thumb[style*="layout_${widths}.svg"]`,
  );
}

/** Chooses a layout by its picture. */
async function clickLayout(page: Page, widths: string): Promise<void> {
  await page.locator("#customizeButton").click();
  // Until the panel has opened, a click can miss its links
  await expect(page.locator("#customizeOptions")).not.toHaveAttribute(
    "style",
    /overflow/,
  );
  await page.locator("#customizeOptions li.layout-link a").click();
  await layoutThumb(page, widths).click();
}

/** The page loads itself again when the change is saved. */
async function chooseLayout(page: Page, widths: string): Promise<void> {
  const reloaded = page.waitForEvent("load");
  await clickLayout(page, widths);
  await reloaded;
  await waitForPortalRequestsToSettle(page);
}

const WELCOME = `${config.url}f/welcome/normal/render.uP`;

async function resetLayout(page: Page): Promise<void> {
  const response = await page.request.post<unknown>(
    `${config.url}api/v6-0/layout/reset`,
    { headers: await sessionCsrfHeaders(page.request) },
  );
  expect(response.status(), "reset the layout").toBe(200);
}

/** The Minimize link of Calendar on the Welcome tab, or Return to dashboard. */
async function calendarLink(
  page: Page,
  control: "hide-content" | "show-content",
): Promise<Locator> {
  await page.goto(WELCOME);
  await waitForPortalRequestsToSettle(page);
  await unhidePortletOptionsMenus(page);
  return page.locator(
    `.up-portlet-wrapper.calendar .up-portlet-options-item.minimize a.${control}`,
  );
}

async function followLink(page: Page, link: Locator): Promise<void> {
  const href = await link.getAttribute("href");
  await page.goto(new URL(href ?? "", page.url()).href);
  await waitForPortalRequestsToSettle(page);
}

/** Opens Calendar's own settings, and returns the list of time zones. */
async function openCalendarSettings(
  page: Page,
  nodeId: string,
): Promise<Locator> {
  await page.goto(
    `${config.url}f/welcome/p/calendar.${nodeId}/max/render.uP?pCm=edit`,
  );
  return page.locator("select[name=timezone]");
}

/** Saves a time zone that isn't the saved one, and returns it. */
async function changeTimeZone(page: Page, nodeId: string): Promise<string> {
  const zones = await openCalendarSettings(page, nodeId);
  const zone = await zones.evaluate((list: HTMLSelectElement) => {
    const other = [...list.options].find((option) => !option.selected);
    // Calendar escapes the form's URL twice, and the action in it is lost
    if (list.form) {
      list.form.action = list.form.action.replaceAll("&amp;", "&");
    }
    return other?.value ?? "";
  });
  await zones.selectOption(zone);
  const saved = page.waitForEvent("load");
  await page.getByRole("button", { name: "Save Preferences" }).click();
  await saved;
  await expect(await openCalendarSettings(page, nodeId)).toHaveValue(zone);
  return zone;
}

test("the Customize panel opens with a click as soon as it is set up", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const clickOnceSetUp = (): void => {
      if (window.up?.gallery) {
        document.querySelector<HTMLElement>("#customizeButton")?.click();
      } else {
        globalThis.requestAnimationFrame(clickOnceSetUp);
      }
    };
    globalThis.requestAnimationFrame(clickOnceSetUp);
  });
  await loginViaUrl(page, ownUser("columns"));
  await page.goto(WELCOME);

  await expect(page.locator("#customizeButton")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(
    page.locator("#customizeOptions li.layout-link a"),
  ).toBeVisible();
});

test.describe("Fewer columns in the Customize panel", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaUrl(page, ownUser("columns"));
    await removeTab(page);
  });

  test.afterEach(async ({ page }) => {
    await resetLayout(page);
    await logout(page);
  });

  test("keep the portlets of the column that goes", async ({ page }) => {
    await openThreeColumnTab(page);
    const [first, second] = await columns(page);
    const shown = page.locator("#portalPageBodyColumns > [id^=column_]");
    await expect(shown).toHaveCount(3);

    await chooseLayout(page, "50-50");

    await expect(shown).toHaveCount(2);
    await expect(
      shown.last().locator(".up-portlet-wrapper.bookmarks"),
    ).toBeVisible();
    expect(await columns(page)).toEqual([
      first,
      { id: second.id, portlets: ["calendar", "bookmarks"] },
    ]);

    await chooseLayout(page, "100");

    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveClass(/md:col-12/);
    expect(await columns(page)).toEqual([{ id: first.id, portlets: PORTLETS }]);

    // The layout as the portal stored it
    await logout(page);
    await loginViaUrl(page, ownUser("columns"));
    expect(await columns(page)).toEqual([{ id: first.id, portlets: PORTLETS }]);
  });

  test("keep the settings and the window of a fragment's portlet", async ({
    page,
  }) => {
    await resetLayout(page);
    const [first, second] = await columns(page, "Welcome");
    const portlets = await layoutTabs(page.request);
    const ids = portlets.find(({ name }) => name === "Welcome")?.ids ?? {};
    const zone = await changeTimeZone(page, ids.calendar);
    await followLink(page, await calendarLink(page, "hide-content"));
    await page.goto(WELCOME);
    await waitForPortalRequestsToSettle(page);

    await chooseLayout(page, "100");

    for (const signIn of ["first", "second"]) {
      await logout(page);
      await loginViaUrl(page, ownUser("columns"));
      await expect(
        await calendarLink(page, "show-content"),
        `minimized after the ${signIn} sign-in`,
      ).toHaveCount(1);
      expect(await columns(page, "Welcome")).toEqual([
        { id: first.id, portlets: [...first.portlets, ...second.portlets] },
      ]);
      const tabs = await layoutTabs(page.request);
      expect(tabs.find(({ name }) => name === "Welcome")?.ids).toEqual(ids);
    }
    await followLink(page, await calendarLink(page, "show-content"));
    await expect(await openCalendarSettings(page, ids.calendar)).toHaveValue(
      zone,
    );
  });

  test("say so when the change isn't possible, and can be tried again", async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => pageErrors.push(error));
    await openThreeColumnTab(page);
    // As if another session had removed the tab since the page was loaded
    await removeTab(page);

    await clickLayout(page, "50-50");

    const message = page.getByRole("alert").filter({ hasText: "wasn't saved" });
    await expect(message).toBeVisible();
    await message.getByRole("button").click();
    await expect(page.locator(".layouts-list .layout.selected")).toHaveCount(1);
    await expect(
      page.locator(
        '.layout.selected .layout-thumb[style*="layout_33-34-33.svg"]',
      ),
    ).toBeVisible();

    await layoutThumb(page, "50-50").click();

    await expect(message).toBeVisible();
    expect(pageErrors, "the page handles the refusal").toEqual([]);
  });
});
