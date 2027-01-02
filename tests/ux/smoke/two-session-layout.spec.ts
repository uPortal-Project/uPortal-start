import { test, expect } from "@playwright/test";
import { loginViaUrl } from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import {
  raceRounds,
  raceTwoSessions,
  readyToRace,
} from "../utils/two-sessions";
import {
  ADDED,
  ANCHOR,
  MOVED,
  Tab,
  byName,
  freshTabs,
  layoutAction,
  restoreLayout,
} from "../utils/layout-api";

/*
 * Two layout edits of one user at the same moment, from two browsers
 * (two-sessions.ts). Each session saves its own copy of the layout, so the
 * later save may drop the other session's edit
 * (two-session-layout-lost-edits.red.spec.ts, red today). What must hold already: both saves answer 200,
 * and the saved layout is one session's version or one with both edits,
 * never neither edit, a duplicate or an error. The layout save lock keeps
 * overlapping saves of one user's layout apart.
 *
 * Each test signs in as a user of its own (own-users.ts), whose only tab is
 * Welcome with Bookmarks, Calendar and My Drives, and puts the layout back
 * after each round.
 */

function movedAbove(tab: Tab | undefined): boolean {
  const portlets = tab?.portlets ?? [];
  return portlets.indexOf(MOVED) < portlets.indexOf(ANCHOR);
}

test.describe("Two layout saves of one user at once", () => {
  test("add a portlet in one browser while the other moves one", async ({
    browser,
    playwright,
  }) => {
    const user = ownUser("pairlayout");
    const newRequest = async () => playwright.request.newContext();
    await restoreLayout(newRequest, user);
    const [welcome] = await freshTabs(newRequest, user);
    expect(
      welcome.portlets.filter((fname) => fname === ANCHOR || fname === MOVED),
      "the user's Welcome tab",
    ).toEqual([ANCHOR, MOVED]);

    await raceTwoSessions(browser, {
      title: "add and move",
      rounds: raceRounds(3),
      roundSeconds: 20,
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }) =>
          layoutAction(page, {
            action: "addPortlet",
            fname: ADDED,
            tabName: welcome.name,
          }),
        async ({ page }) =>
          layoutAction(page, {
            action: "movePortlet",
            sourceID: welcome.ids[MOVED],
            elementID: welcome.ids[ANCHOR],
            method: "insertBefore",
          }),
      ],
      check: async () => {
        const [after] = await freshTabs(newRequest, user);
        const added = (after?.portlets ?? []).filter((f) => f === ADDED);
        const others = (after?.portlets ?? []).filter((f) => f !== ADDED);
        others.sort(byName);
        return {
          expected: {
            "at least one edit kept": true,
            "copies of the added portlet": "at most 1",
            "the tab's other portlets": [...welcome.portlets].sort(byName),
          },
          actual: {
            // Tighten to both edits once the lost-edits fault is fixed
            // (two-session-layout-lost-edits.red.spec.ts)
            "at least one edit kept": added.length > 0 || movedAbove(after),
            "copies of the added portlet":
              added.length <= 1 ? "at most 1" : added.length,
            "the tab's other portlets": others,
          },
        };
      },
      cleanup: async () => restoreLayout(newRequest, user),
    });
  });

  test("add a tab in each browser", async ({ browser, playwright }) => {
    const user = ownUser("pairtabs");
    const newRequest = async () => playwright.request.newContext();
    await restoreLayout(newRequest, user);
    const start = await freshTabs(newRequest, user);
    const before = start.map((tab) => tab.name);

    await raceTwoSessions(browser, {
      title: "two tab adds",
      rounds: raceRounds(3),
      roundSeconds: 20,
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }, round) =>
          layoutAction(page, {
            action: "addTab",
            tabName: `Pair A${round}`,
            "widths[]": "100",
          }),
        async ({ page }, round) =>
          layoutAction(page, {
            action: "addTab",
            tabName: `Pair B${round}`,
            "widths[]": "100",
          }),
      ],
      check: async (_, { round }) => {
        const tabs = await freshTabs(newRequest, user);
        const after = tabs.map((tab) => tab.name);
        const added = after.filter((name) => !before.includes(name));
        const allowed = new Set([`Pair A${round}`, `Pair B${round}`]);
        return {
          expected: {
            "tabs from before": before,
            "added tabs are this round's, each once": true,
            "at least one added tab": true,
          },
          actual: {
            "tabs from before": after.filter((name) => before.includes(name)),
            "added tabs are this round's, each once":
              added.every((name) => allowed.has(name)) &&
              new Set(added).size === added.length,
            // Tighten to both tabs once the lost-edits fault is fixed
            "at least one added tab": added.length > 0,
            ...(added.every((name) => allowed.has(name))
              ? {}
              : { "added tabs": added }),
          },
        };
      },
      cleanup: async () => restoreLayout(newRequest, user),
    });
  });
});
