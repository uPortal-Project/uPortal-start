import { test } from "@playwright/test";
import {
  loginViaUrl,
  sessionCsrfHeaders,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import {
  raceRounds,
  raceTwoSessions,
  readyToRace,
  Session,
} from "../utils/two-sessions";
import {
  LAYOUT_API,
  Tab,
  byName,
  freshTabs,
  layoutAction,
  restoreLayout,
} from "../utils/layout-api";

/*
 * Renaming a tab that its own session has just added (two-sessions.ts). Two
 * browsers of one user each add a tab at once, a new sign-in of the user
 * follows, and then each browser renames the tab it added. The other
 * session's save may have dropped one of the tabs, which is kept on purpose
 * (two-session-layout-lost-edits.red.spec.ts). A rename of a tab that is
 * still saved answers 200. A rename of a tab that is gone answers 4xx and
 * leaves the layout as it was (MOD-I533).
 *
 * The renames of two saved tabs overlap, and the last save wins there too: it
 * can have the other tab under its old name. So at least one rename stays,
 * and every saved tab is there once, under its old or its new name.
 */
async function rename(
  { page }: Session,
  tabId: string,
  tabName: string,
): Promise<number> {
  await waitForPortalRequestsToSettle(page);
  const response = await page.request.post<unknown>(LAYOUT_API, {
    form: { action: "renameTab", tabId, tabName },
    headers: await sessionCsrfHeaders(page.request),
  });
  return response.status();
}

/**
 * The names that the tabs can have after renames of some of them at once: all
 * renames stay, or only the one of the last save. `renames` has the new names
 * by tab id.
 */
function allowedNames(tabs: Tab[], renames: Map<string, string>): string[][] {
  const kept = tabs.filter((tab) => renames.has(tab.id));
  return [kept, ...kept.map((tab) => [tab])].map((renamed) =>
    tabs
      .map((tab) =>
        renamed.includes(tab) ? (renames.get(tab.id) ?? "") : tab.name,
      )
      .sort(byName),
  );
}

test.describe("Two sessions of one user rename the tabs they added", () => {
  test("each browser renames its own new tab", async ({
    browser,
    playwright,
  }) => {
    const user = ownUser("pairtabs");
    const newRequest = async () => playwright.request.newContext();
    await restoreLayout(newRequest, user);

    await raceTwoSessions(browser, {
      title: "two tab adds, then two renames",
      rounds: raceRounds(3),
      roundSeconds: 20,
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }, round) => {
          const { tabId } = await layoutAction(page, {
            action: "addTab",
            tabName: `Pair A${round}`,
            "widths[]": "100",
          });
          return tabId ?? "";
        },
        async ({ page }, round) => {
          const { tabId } = await layoutAction(page, {
            action: "addTab",
            tabName: `Pair B${round}`,
            "widths[]": "100",
          });
          return tabId ?? "";
        },
      ],
      check: async (sessions, { round, results }) => {
        // A new sign-in makes the user's other sessions load the saved layout
        const saved = await freshTabs(newRequest, user);
        const savedIds = new Set(saved.map((tab) => tab.id));
        const newName = (index: number): string =>
          `Pair ${index === 0 ? "A" : "B"}${round} renamed`;
        const statuses = await Promise.all(
          sessions.map(async (session) =>
            rename(
              session,
              String(results[session.index]),
              newName(session.index),
            ),
          ),
        );
        const after = await freshTabs(newRequest, user);
        const expected: Record<string, unknown> = {};
        const actual: Record<string, unknown> = {};
        for (const { index, name } of sessions) {
          const isSaved = savedIds.has(String(results[index]));
          expected[`rename in the ${name}`] = isSaved ? 200 : "4xx";
          actual[`rename in the ${name}`] =
            !isSaved && statuses[index] >= 400 && statuses[index] < 500
              ? "4xx"
              : statuses[index];
        }
        const names = after.map((tab) => tab.name).sort(byName);
        const allowed = allowedNames(
          saved,
          new Map(results.map((id, index) => [String(id), newName(index)])),
        );
        expected["tabs after the renames"] =
          allowed.find((tabs) => tabs.join("\n") === names.join("\n")) ??
          allowed[0];
        actual["tabs after the renames"] = names;
        return { expected, actual };
      },
      cleanup: async () => restoreLayout(newRequest, user),
    });
  });
});
