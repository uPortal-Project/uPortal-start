import { expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  logoutViaApi,
  sessionCsrfHeaders,
} from "./ux-general-utils";
import { Account } from "./own-users";

/*
 * The layout of a signed-in user through the portal's layout API, for the
 * two-session layout specs: /api/v4-3/dlm/layout.json reads it, and POST
 * /api/layout with an action changes it (addPortlet, movePortlet,
 * removeElement, addTab, renameTab), with the session's CSRF token.
 */
export const LAYOUT_API = `${config.url}api/layout`;
export const LAYOUT_JSON = `${config.url}api/v4-3/dlm/layout.json`;
// A portlet every user may add, not in the users' default layout
export const ADDED = "what-is-uportal";
// Calendar and My Drives share the Welcome tab's second column; Bookmarks,
// in the first, may not move
export const MOVED = "esup-filemanager-demo";
export const ANCHOR = "calendar";

interface LayoutNode {
  ID: string;
  name?: string;
  fname?: string;
  content?: LayoutNode[];
}

export interface Tab {
  id: string;
  name: string;
  /** The tab's portlets' fnames, column by column, top to bottom */
  portlets: string[];
  /** The portlets' layout node ids by fname */
  ids: Record<string, string>;
}

export async function layoutTabs(request: APIRequestContext): Promise<Tab[]> {
  const response = await request.get<{
    layout: { navigation: { tabs: LayoutNode[] } };
  }>(LAYOUT_JSON);
  expect(response.status(), "GET layout.json").toBe(200);
  const { layout } = await response.json();
  return layout.navigation.tabs.map((tab) => {
    const ids: Record<string, string> = {};
    const portlets: string[] = [];
    for (const column of tab.content ?? []) {
      for (const portlet of column.content ?? []) {
        portlets.push(portlet.fname ?? portlet.ID);
        ids[portlet.fname ?? portlet.ID] = portlet.ID;
      }
    }
    return { id: tab.ID, name: tab.name ?? "", portlets, ids };
  });
}

/** The layout as a new sign-in of the user loads it. */
export async function freshTabs(
  newRequest: () => Promise<APIRequestContext>,
  user: Account,
): Promise<Tab[]> {
  const request = await newRequest();
  try {
    await loginViaApi(request, user);
    const tabs = await layoutTabs(request);
    await logoutViaApi(request);
    return tabs;
  } finally {
    await request.dispose();
  }
}

export async function layoutAction(
  page: Page,
  form: Record<string, string>,
): Promise<Record<string, string>> {
  // No wait for the page to settle here: a race's prepare does that
  // (readyToRace), so that both sides' requests leave together
  const response = await page.request.post<Record<string, string>>(LAYOUT_API, {
    form,
    headers: await sessionCsrfHeaders(page.request),
  });
  if (response.status() !== 200) {
    throw new Error(
      `layout action ${form.action}: HTTP ${response.status()} ${await response.text()}`,
    );
  }
  return response.json();
}

export async function removeElement(
  request: APIRequestContext,
  elementID: string,
): Promise<void> {
  const response = await request.post<unknown>(LAYOUT_API, {
    form: { action: "removeElement", elementID },
    headers: await sessionCsrfHeaders(request),
  });
  expect(response.status(), `remove ${elementID}`).toBe(200);
}

export function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

export function names(tabs: Tab[]): string[] {
  return tabs.map((tab) => tab.name).sort(byName);
}

/** Each tab's name and portlets, without the ids */
export function shape(tabs: Tab[]): Record<string, string[]> {
  return Object.fromEntries(tabs.map((tab) => [tab.name, tab.portlets]));
}

/**
 * Puts back the layout the two-session specs start from, from a new sign-in:
 * no added portlet, Calendar above My Drives, no tab named "Pair ...".
 */
export async function restoreLayout(
  newRequest: () => Promise<APIRequestContext>,
  user: Account,
): Promise<void> {
  const request = await newRequest();
  try {
    await loginViaApi(request, user);
    for (const tab of await layoutTabs(request)) {
      if (tab.name.startsWith("Pair ")) {
        await removeElement(request, tab.id);
        continue;
      }
      for (const [fname, id] of Object.entries(tab.ids)) {
        if (fname === ADDED) await removeElement(request, id);
      }
      const { portlets, ids } = tab;
      if (
        portlets.includes(ANCHOR) &&
        portlets.includes(MOVED) &&
        portlets.indexOf(MOVED) < portlets.indexOf(ANCHOR)
      ) {
        const response = await request.post<unknown>(LAYOUT_API, {
          form: {
            action: "movePortlet",
            sourceID: ids[ANCHOR],
            elementID: ids[MOVED],
            method: "insertBefore",
          },
          headers: await sessionCsrfHeaders(request),
        });
        expect(response.status(), "move Calendar back").toBe(200);
      }
    }
    await logoutViaApi(request);
  } finally {
    await request.dispose();
  }
}
