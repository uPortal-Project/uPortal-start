import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { importLocalAccount, Account } from "../utils/local-account-utils";
import { LAYOUT_API, layoutTabs } from "../utils/layout-api";

/*
 * A student renames a tab and moves a tab in the page, then reloads the page
 * in the same session. The page and the layout that the API returns have the
 * change without a new sign-in.
 */

const order = (tabs: { name: string }[]) => tabs.map((t) => t.name);

async function addTab(
  context: APIRequestContext,
  tabName: string,
): Promise<string> {
  const r = await context.post<{ tabId: string }>(LAYOUT_API, {
    form: { action: "addTab", tabName, "widths[]": "100" },
    headers: await sessionCsrfHeaders(context),
  });
  expect(r.status(), "add tab (setup)").toBe(200);
  const { tabId } = await r.json();
  return tabId;
}

const navTab = (page: Page, id: string) =>
  page.locator(`#portalNavigation_${id}`);
const navLabel = (page: Page, id: string) =>
  navTab(page, id).locator(".portal-navigation-label");

async function renameInPage(
  page: Page,
  id: string,
  name: string,
): Promise<void> {
  await navLabel(page, id).click();
  const field = navTab(page, id).locator("input.portal-navigation-label");
  await field.fill(name);
  const saved = page.waitForResponse(
    (r) => r.url().includes("/api/layout") && r.request().method() === "POST",
  );
  await field.press("Enter");
  await saved;
}

test.describe("A student renames and moves a tab in the page", () => {
  test.describe.configure({ timeout: 120_000 });

  let admin: APIRequestContext;
  let user: Account;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    user = await importLocalAccount(admin, "tab-in-page", "Tab In Page");
  });

  test.afterAll(async () => {
    await admin.dispose();
  });

  test("a renamed tab keeps its new name after a reload", async ({
    page,
    playwright,
  }) => {
    const setup = await playwright.request.newContext();
    await loginViaApi(setup, user);
    const tabId = await addTab(setup, "Before the rename");
    await setup.dispose();

    await loginViaUrl(page, user);
    // Open the tab so it is the active one the rename acts on.
    await page.goto(`${config.url}f/${tabId}/normal/render.uP`);
    await waitForPortalRequestsToSettle(page);

    // The student clicks the tab's label, which turns it into a field, types
    // the new name and presses Enter.
    await renameInPage(page, tabId, "After the rename");

    // A plain reload of the same session shows the new name, on the page and in
    // the layout the API returns.
    await page.reload();
    await waitForPortalRequestsToSettle(page);
    await expect(navLabel(page, tabId)).toHaveText("After the rename");
    const tabs = await layoutTabs(page.request);
    expect(tabs.find((t) => t.id === tabId)?.name).toBe("After the rename");
    expect(order(tabs)).not.toContain("Before the rename");

    // The first name again, in the same session. A new sign-in reads what the
    // portal stored.
    await renameInPage(page, tabId, "Before the rename");

    const clean = await playwright.request.newContext();
    await loginViaApi(clean, user);
    const stored = await layoutTabs(clean);
    expect(stored.find((t) => t.id === tabId)?.name).toBe("Before the rename");
    await clean.post(LAYOUT_API, {
      form: { action: "removeElement", elementID: tabId },
      headers: await sessionCsrfHeaders(clean),
    });
    await clean.dispose();
  });

  test("a moved tab keeps its place after a reload", async ({
    page,
    playwright,
  }) => {
    const setup = await playwright.request.newContext();
    await loginViaApi(setup, user);
    const first = await addTab(setup, "Round trip first");
    const second = await addTab(setup, "Round trip second");
    await setup.dispose();

    await loginViaUrl(page, user);
    await page.goto(config.url);
    await waitForPortalRequestsToSettle(page);
    await expect(navTab(page, first)).toBeVisible();
    await expect(navTab(page, second)).toBeVisible();

    // The student drags the second tab in front of the first. Playwright's
    // mouse drag does not fire the browser's HTML5 drag events, so the test
    // dispatches the same drag sequence the tab's own handlers listen for.
    const saved = page.waitForResponse(
      (r) => r.url().includes("/api/layout") && r.request().method() === "POST",
    );
    await page.evaluate(
      ({ srcId, tgtId }) => {
        const source = document.querySelector(`#portalNavigation_${srcId}`);
        const target = document.querySelector(`#portalNavigation_${tgtId}`);
        if (!source || !target) throw new Error("no tab to drag");
        const dt = new DataTransfer();
        source.dispatchEvent(
          new DragEvent("dragstart", { dataTransfer: dt, bubbles: true }),
        );
        target.dispatchEvent(
          new DragEvent("dragover", {
            dataTransfer: dt,
            bubbles: true,
            cancelable: true,
          }),
        );
        target.dispatchEvent(
          new DragEvent("drop", {
            dataTransfer: dt,
            bubbles: true,
            cancelable: true,
          }),
        );
        source.dispatchEvent(
          new DragEvent("dragend", { dataTransfer: dt, bubbles: true }),
        );
      },
      { srcId: second, tgtId: first },
    );
    await saved;

    await page.reload();
    await waitForPortalRequestsToSettle(page);
    const after = order(await layoutTabs(page.request));
    expect(
      after.indexOf("Round trip second"),
      "the second tab is now before the first",
    ).toBeLessThan(after.indexOf("Round trip first"));

    const clean = await playwright.request.newContext();
    await loginViaApi(clean, user);
    for (const id of [first, second])
      await clean.post(LAYOUT_API, {
        form: { action: "removeElement", elementID: id },
        headers: await sessionCsrfHeaders(clean),
      });
    await clean.dispose();
  });
});
