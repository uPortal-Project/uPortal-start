import {
  test,
  expect,
  APIRequestContext,
  Locator,
  Page,
} from "@playwright/test";
import { config } from "../../general-config";
import {
  answerForCartoonSite,
  loginViaUrl,
  logout,
  openDropdown,
  sessionCsrfHeaders,
  unhidePortletOptionsMenus,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import { freshTabs, layoutTabs, Tab } from "../utils/layout-api";
import { setUserLocale } from "../utils/user-locale";

/*
 * A user changes their own layout in the page: adds a portlet from the
 * Customize panel, moves and removes portlets, and adds and removes a tab.
 * The portal saves each change. The tests check the page after a reload, and
 * the layout that a new sign-in gets.
 */
// Tall enough for every portlet of the tab, since a drag doesn't scroll the page
test.use({ viewport: { width: 1280, height: 1600 } });

const WELCOME = `${config.url}f/welcome/normal/render.uP`;
const CARTOON = "daily-business-cartoon";

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await waitForPortalRequestsToSettle(page);
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await waitForPortalRequestsToSettle(page);
}

function onPage(page: Page, fname: string): Locator {
  return page.locator(`#portalPageBodyColumns .up-portlet-wrapper.${fname}`);
}

function column(page: Page, number: number): Locator {
  return page.locator(
    `#portalPageBodyColumns .portal-page-column.column-${number} .portal-page-column-inner`,
  );
}

/** Does something in the page that saves the layout, and waits until it is saved. */
async function saved(page: Page, change: () => Promise<void>): Promise<void> {
  const answer = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith("/api/layout") &&
      candidate.request().method() === "POST",
  );
  await change();
  const response = await answer;
  expect(response.status()).toBe(200);
}

/** As saved(), for a change after which the page loads again. */
async function savedAndLoaded(
  page: Page,
  change: () => Promise<void>,
): Promise<void> {
  const loaded = page.waitForEvent("load");
  await saved(page, change);
  await loaded;
  await waitForPortalRequestsToSettle(page);
}

/** Opens the Customize panel and returns its list of portlets to add. */
async function openPanel(page: Page): Promise<Locator> {
  await page.locator("#customizeButton").click();
  // Until the panel has opened, its content moves
  await expect(page.locator("#customizeOptions")).not.toHaveAttribute(
    "style",
    /overflow/,
  );
  const portlets = page.locator("#addContentPortletList .portlet");
  await expect(portlets).toHaveCount(6);
  return portlets;
}

/** Opens the panel and finds the cartoon in it. */
async function findCartoon(page: Page): Promise<Locator> {
  const portlets = await openPanel(page);
  await page.locator(".add-content .portlet-search-input").fill("cartoon");
  await expect(portlets).toHaveCount(1);
  return portlets;
}

/** Drags a portlet of the panel to the place that the column offers for it. */
async function dragFromPanel(
  page: Page,
  portlet: Locator,
  target: Locator,
): Promise<void> {
  const gripper = portlet.locator(".portlet-thumb-gripper");
  // The panel draws its list twice after a search. This waits for the second.
  await gripper.hover();
  const box = await gripper.boundingBox();
  if (!box) throw new Error("The panel doesn't show the portlet");
  await page.mouse.down();
  // The columns offer a place once the drag has started. The gripper is a link,
  // and WebKit starts to drag a link only after a longer way than other elements.
  await page.mouse.move(box.x + 60, box.y + 60, { steps: 5 });
  await target.locator(".layout-draggable-drop-target").hover();
  await page.mouse.up();
}

async function chooseOption(portlet: Locator, option: string): Promise<void> {
  await unhidePortletOptionsMenus(portlet.page());
  await openDropdown(
    portlet.locator(".portlet-options-menu .dropdown-toggle").first(),
  );
  await portlet.locator(`.up-portlet-options-item.${option} a`).click();
}

/** Drags a portlet by its handle to the upper part of another one. */
async function moveBefore(
  page: Page,
  portlet: Locator,
  target: Locator,
): Promise<void> {
  await chooseOption(portlet, "move");
  await portlet.locator(".grab-handle").first().hover();
  await page.mouse.down();
  const box = await target.boundingBox();
  if (!box) throw new Error("The target isn't on the page");
  await page.mouse.move(box.x + 40, box.y + 5, { steps: 20 });
  await page.mouse.up();
}

/** The tab as a new sign-in gets it, or undefined if there is none of that name. */
async function storedTab(
  playwright: { request: { newContext: () => Promise<APIRequestContext> } },
  name: string,
): Promise<Tab | undefined> {
  const tabs = await freshTabs(
    () => playwright.request.newContext(),
    ownUser("customize"),
  );
  return tabs.find((tab) => tab.name === name);
}

test.describe("A user changes their layout in the page", () => {
  test.beforeEach(async ({ page }) => {
    await answerForCartoonSite(page);
    await loginViaUrl(page, ownUser("customize"));
    await open(page, WELCOME);
  });

  test.afterEach(async ({ page }) => {
    const response = await page.request.post<unknown>(
      `${config.url}api/v6-0/layout/reset`,
      { headers: await sessionCsrfHeaders(page.request) },
    );
    expect(response.status(), "reset the layout").toBe(200);
    await logout(page);
  });

  test("adds a portlet with the Add button of the panel", async ({
    page,
    playwright,
  }) => {
    const cartoon = await findCartoon(page);
    await cartoon.hover();
    await savedAndLoaded(page, () => cartoon.getByText("Add").click());

    await expect(onPage(page, CARTOON)).toBeVisible();
    await reload(page);
    await expect(onPage(page, CARTOON)).toBeVisible();
    const stored = await storedTab(playwright, "Welcome");
    expect(stored?.portlets).toContain(CARTOON);
  });

  test("drags a portlet from the panel into a column", async ({
    page,
    playwright,
  }) => {
    // The first column has a portlet that may not move, and the second doesn't
    for (const number of [1, 2]) {
      const cartoon = await findCartoon(page);
      await savedAndLoaded(page, () =>
        dragFromPanel(page, cartoon, column(page, number)),
      );
      await expect(
        column(page, number).locator(`.up-portlet-wrapper.${CARTOON}`),
      ).toBeVisible();
    }

    await reload(page);
    await expect(onPage(page, CARTOON)).toHaveCount(2);
    const stored = await storedTab(playwright, "Welcome");
    expect(stored?.portlets).toEqual([
      "bookmarks",
      CARTOON,
      CARTOON,
      "calendar",
      "esup-filemanager-demo",
    ]);
  });

  test("finds a portlet in the panel from a later page of the list", async ({
    page,
  }) => {
    const portlets = await openPanel(page);
    const pane = page.locator(".add-content");
    await pane.locator(".pager-button-down-inner").click();
    await expect(pane.locator(".pager-button-up")).not.toHaveClass(/disabled/);
    await pane.locator(".portlet-search-input").fill("cartoon");
    await expect(portlets).toHaveCount(1);
    await expect(portlets).toContainText("Daily Business Cartoon");

    await pane.locator(".portlet-search-input").fill("");
    await pane.locator(".pager-button-down-inner").click();
    await pane.locator(".category-choice-link", { hasText: "News" }).click();
    await expect(pane.locator(".pager-button-up")).toHaveClass(/disabled/);
    await expect(portlets.first()).toBeVisible();
  });

  test("moves a portlet, before and after the panel was opened", async ({
    page,
    playwright,
  }) => {
    const calendar = onPage(page, "calendar");
    const files = onPage(page, "esup-filemanager-demo");
    await saved(page, () => moveBefore(page, files, calendar));
    await reload(page);
    const moved = await storedTab(playwright, "Welcome");
    expect(moved?.portlets).toEqual([
      "bookmarks",
      "esup-filemanager-demo",
      "calendar",
    ]);

    await openPanel(page);
    // Only its handle drags a portlet. With draggable, all of its content would.
    await expect(calendar).not.toHaveAttribute("draggable");
    await saved(page, () => moveBefore(page, calendar, files));
    await reload(page);
    await expect(
      page.locator("#portalPageBodyColumns .up-portlet-wrapper").nth(1),
    ).toHaveClass(/calendar/);
    const back = await storedTab(playwright, "Welcome");
    expect(back?.portlets).toEqual([
      "bookmarks",
      "calendar",
      "esup-filemanager-demo",
    ]);
  });

  test("removes a portlet", async ({ page, playwright }) => {
    await chooseOption(onPage(page, "calendar"), "remove");
    await saved(page, () => page.getByRole("button", { name: "OK" }).click());

    await expect(onPage(page, "calendar")).toHaveCount(0);
    await reload(page);
    await expect(onPage(page, "bookmarks")).toBeVisible();
    await expect(onPage(page, "calendar")).toHaveCount(0);
    const stored = await storedTab(playwright, "Welcome");
    expect(stored?.portlets).not.toContain("calendar");
  });

  test("adds a tab, puts a portlet on it, and removes it", async ({
    page,
    playwright,
  }) => {
    const active = page.locator("#portalNavigationList li.active");
    await savedAndLoaded(page, () =>
      page.locator(".portal-navigation-add").click(),
    );
    await expect(active.locator("input")).toHaveValue("My Tab");
    await active.locator("input").press("Escape");
    const added = await storedTab(playwright, "My Tab");
    expect(added?.portlets).toEqual([]);

    const cartoon = await findCartoon(page);
    await savedAndLoaded(page, () =>
      dragFromPanel(page, cartoon, column(page, 2)),
    );
    await expect(
      column(page, 2).locator(`.up-portlet-wrapper.${CARTOON}`),
    ).toBeVisible();
    const filled = await storedTab(playwright, "My Tab");
    expect(filled?.portlets).toEqual([CARTOON]);

    await active.locator(".portal-navigation-delete").click();
    await savedAndLoaded(page, () =>
      page.getByRole("button", { name: "OK" }).click(),
    );
    await expect(page.locator("#portalNavigationList")).not.toContainText(
      "My Tab",
    );
    expect(await storedTab(playwright, "My Tab")).toBeUndefined();
  });

  test("adds a portlet with Add to my Layout", async ({ page, playwright }) => {
    await open(page, `${config.url}p/${CARTOON}`);
    const portlet = page.locator(`.up-portlet-wrapper.${CARTOON}`);
    const dialog = page.getByRole("dialog");
    // Close it and open it again: the portlet must be added once
    await chooseOption(portlet, "add");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await chooseOption(portlet, "add");
    await dialog.getByRole("radio", { name: "Welcome" }).check();
    await savedAndLoaded(page, () =>
      dialog.getByRole("button", { name: "Add" }).click(),
    );

    await expect(page).toHaveURL(/\/f\//);
    await expect(onPage(page, CARTOON)).toHaveCount(1);
    await reload(page);
    await expect(onPage(page, CARTOON)).toHaveCount(1);
    const { portlets } = (await storedTab(playwright, "Welcome")) ?? {};
    expect(portlets?.filter((fname) => fname === CARTOON)).toHaveLength(1);
    const tabs = await layoutTabs(page.request);
    expect(tabs).toHaveLength(1);
  });

  test("shows the panel in the user's language", async ({ page }) => {
    await setUserLocale(page, "es_ES");
    try {
      await reload(page);
      const portlets = await openPanel(page);
      const pane = page.locator(".add-content");
      await expect(pane.locator(".portlet-search-input")).toHaveAttribute(
        "placeholder",
        "Búsqueda de cosas",
      );
      await expect(pane.locator(".category-choice-link").first()).toHaveText(
        "Todos los",
      );
      const first = portlets.first();
      await expect(first.locator(".portlet-thumb-gripper")).toHaveAttribute(
        "title",
        "Arrastre para agregar contenido",
      );
      await expect(first.locator(".portlet-thumb-link")).toHaveText("Agregar");

      await page.locator("#customizeOptions li.use-content-link a").click();
      await expect(
        page.locator("#useContentPortletList .portlet-thumb-link").first(),
      ).toHaveText("Utilice");

      await page.locator("#customizeOptions li.layout-link a").click();
      await expect(page.locator(".layouts-list .layout").first()).toContainText(
        /1 Columna\s+Thumbnail\s+De ancho completo/,
      );
    } finally {
      await setUserLocale(page, "en_US");
    }
  });
});
