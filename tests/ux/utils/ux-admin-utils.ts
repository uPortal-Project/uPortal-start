import { expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import { waitForPortalRequestsToSettle } from "./ux-general-utils";

/*
 * Helpers for the admin portlets built on Spring Web Flow (Portlet,
 * Permissions and User Administration) and for the admin pages that replace
 * them, such as Groups Administration. They are rendered as
 * transient portlets for admin, so every page change waits for the
 * current page's portal requests to settle first (see
 * trackPortalRequests() in ux-general-utils.ts).
 */

/*
 * The content area of a portlet, by fname. Excludes the portlet titlebar
 * and the portal chrome, so text locators only match the portlet's own
 * markup.
 */
export function portletContent(page: Page, fname: string): Locator {
  return page.locator(
    `.up-portlet-wrapper.${fname} .up-portlet-content-wrapper`
  );
}

/*
 * Open a portlet maximised via its /p/<fname> URL and return its content
 * area.
 */
export async function openPortlet(page: Page, fname: string): Promise<Locator> {
  await waitForPortalRequestsToSettle(page);
  await page.goto(`${config.url}p/${fname}/max/render.uP`);
  const content = portletContent(page, fname);
  await expect(content).toBeVisible();
  return content;
}

/** Whether the page is an admin page of uPortal 6, and not a portlet with a Web Flow. */
export function isAdminPage(page: Page): boolean {
  return page.url().startsWith(`${config.url}admin/`);
}

/*
 * Click a link or submit button that loads a new page, and wait for that
 * page to load. Web Flow gives every view a new execution key in the URL,
 * so the URL always changes.
 */
export async function clickToNavigate(
  page: Page,
  control: Locator
): Promise<void> {
  await waitForPortalRequestsToSettle(page);
  const before = page.url();
  await Promise.all([
    page.waitForURL((url) => url.href !== before),
    control.click(),
  ]);
}

/*
 * Click a link or submit button that loads a page, and wait for that page to
 * load, whether or not its URL differs from the current one. A form that is
 * shown again with an error can keep its URL.
 */
export async function clickToLoad(page: Page, control: Locator): Promise<void> {
  await waitForPortalRequestsToSettle(page);
  await Promise.all([page.waitForEvent("load"), control.click()]);
}

/*
 * In the entity selector (entity-selector/selectEntities.jsp for a flow,
 * entity-selector/selector.html for an admin page), search for an entity and add the result called `name` to "Your
 * Selections".
 */
export async function selectEntityBySearch(
  content: Locator,
  query: string,
  name: string = query
): Promise<void> {
  await content.getByRole("searchbox", { name: "Enter a Name" }).fill(query);
  await content.getByRole("button", { name: "Go" }).click();
  // The flow's result is a link that selects. An admin page has a button beside
  // the name.
  const results = content.locator(".search-list");
  await results
    .getByRole("link", { name, exact: true })
    .or(results.getByRole("button", { name: `Add to Selection ${name}` }))
    .click();
  await expect(selectionBasket(content, name)).toBeVisible();
}

/*
 * In the entity-selector flow view, add the entity being browsed (named in
 * the view's heading) to "Your Selections".
 */
export async function selectCurrentEntity(
  content: Locator,
  name: string
): Promise<void> {
  const heading = content.locator(".entity-browser h4.title");
  await expect(heading).toContainText(name);
  await heading.getByRole("button", { name: "Add to Selection" }).click();
  await expect(selectionBasket(content, name)).toBeVisible();
}

/*
 * In the entity-selector flow view, add a member listed under the entity
 * currently being browsed to "Your Selections".
 */
export async function selectBrowsedEntity(
  content: Locator,
  name: string
): Promise<void> {
  await content
    .locator(".member-list tr")
    .filter({
      has: content.page().getByRole("link", { name, exact: true }),
    })
    .getByRole("button", { name: "Add to Selection" })
    .click();
  await expect(selectionBasket(content, name)).toBeVisible();
}

/*
 * In the entity-selector flow view, browse into a member group listed under
 * the entity currently being browsed.
 */
export async function browseToEntity(
  content: Locator,
  name: string
): Promise<void> {
  await content
    .locator(".member-list")
    .getByRole("link", { name, exact: true })
    .click();
  await expect(content.locator(".entity-browser h4.title")).toContainText(name);
}

function selectionBasket(content: Locator, name: string): Locator {
  // The flow removes a selection with a link, and an admin page with a button
  const basket = content.locator(".selection-basket");
  return basket
    .getByRole("link", { name, exact: true })
    .or(basket.getByRole("button", { name: `Remove ${name}`, exact: true }));
}
