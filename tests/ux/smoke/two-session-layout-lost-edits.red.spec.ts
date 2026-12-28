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
  names,
  restoreLayout,
  shape,
} from "../utils/layout-api";

/*
 * Two layout edits of one user from two browsers, where a new sign-in must
 * see both edits (two-sessions.ts). It fails on purpose: each session saves
 * its own whole copy of the layout, so the later save drops what the other
 * session changed, even when the two edits don't overlap in time (see
 * docs/browser-tests.md). CI runs a *.red.spec.ts only with RUN_RED_SPECS set
 * (uportal-pw.config.ts), and two-session-layout.spec.ts checks what holds
 * today.
 *
 * It records 5.17 behaviour that 6.0 keeps on purpose: the last save wins.
 * Only the 500 on a rename of a lost tab is fixed
 * (two-session-tab-rename.spec.ts). This spec documents the behaviour; it
 * doesn't ask for a fix.
 *
 * Each test signs in as a user of its own (own-users.ts), whose only tab is
 * Welcome with Bookmarks, Calendar and My Drives.
 */

test.describe("Two layout edits of one user at once", () => {
  test("add a portlet in one browser while the other moves one, then remove it while the other moves it back", async ({
    browser,
    playwright,
  }) => {
    const user = ownUser("pairlayout");
    const newRequest = async () => playwright.request.newContext();
    const start = await freshTabs(newRequest, user);
    const welcome = start[0];
    expect(
      welcome.portlets.filter((fname) => fname === ANCHOR || fname === MOVED),
      "the user's Welcome tab",
    ).toEqual([ANCHOR, MOVED]);
    const movedAbove = (tabs: Tab[]): boolean => {
      const portlets = tabs[0]?.portlets ?? [];
      return portlets.indexOf(MOVED) < portlets.indexOf(ANCHOR);
    };

    await raceTwoSessions(browser, {
      title: "add and move, then remove and move back",
      rounds: raceRounds(3),
      roundSeconds: 25,
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }) => {
          await layoutAction(page, {
            action: "addPortlet",
            fname: ADDED,
            tabName: welcome.name,
          });
        },
        async ({ page }) => {
          await layoutAction(page, {
            action: "movePortlet",
            sourceID: welcome.ids[MOVED],
            elementID: welcome.ids[ANCHOR],
            method: "insertBefore",
          });
        },
      ],
      check: async (sessions) => {
        const afterFirst = await freshTabs(newRequest, user);
        // The second half: remove the added portlet and move My Drives back,
        // each in its own browser again
        const added = afterFirst[0]?.ids[ADDED] ?? "";
        await Promise.all([
          added === ""
            ? Promise.resolve({})
            : layoutAction(sessions[0].page, {
                action: "removeElement",
                elementID: added,
              }),
          layoutAction(sessions[1].page, {
            action: "movePortlet",
            sourceID: welcome.ids[ANCHOR],
            elementID: welcome.ids[MOVED],
            method: "insertBefore",
          }),
        ]);
        const afterSecond = await freshTabs(newRequest, user);
        return {
          expected: {
            "after add and move": {
              [welcome.name]: [...welcome.portlets, ADDED].sort(byName),
            },
            "My Drives above Calendar after add and move": true,
            "after remove and move back": shape(start),
          },
          actual: {
            "after add and move": Object.fromEntries(
              afterFirst.map((tab) => [
                tab.name,
                [...tab.portlets].sort(byName),
              ]),
            ),
            "My Drives above Calendar after add and move":
              movedAbove(afterFirst),
            "after remove and move back": shape(afterSecond),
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
    const before = await freshTabs(newRequest, user);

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
        const after = await freshTabs(newRequest, user);
        return {
          expected: {
            "tabs after two adds": [
              ...names(before),
              `Pair A${round}`,
              `Pair B${round}`,
            ].sort(byName),
          },
          actual: { "tabs after two adds": names(after) },
        };
      },
      cleanup: async () => restoreLayout(newRequest, user),
    });
  });
});
