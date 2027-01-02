import { test } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import {
  portalSession,
  raceRounds,
  raceTwoSessions,
  Session,
} from "../utils/two-sessions";

/*
 * Sign-in and logout of one user in two browsers at once (two-sessions.ts).
 * Each browser has its own session, and what one does must not change the
 * other: two sign-ins at the same moment both end signed in, and a logout in
 * one browser while the other loads a page leaves the other signed in.
 */
const WELCOME = `${config.url}f/welcome/normal/render.uP`;

/** "You are signed in as ..." as the page shows it, or "" for a guest. */
async function signedInAs(session: Session): Promise<string> {
  const name = session.page.locator("div.user-name");
  if ((await name.count()) === 0) return "";
  const text = (await name.textContent()) ?? "";
  return text.replaceAll(/\s+/g, " ").trim();
}

test.describe("Two sessions of one user", () => {
  test.skip(config.authMode !== "local", "local login only");

  test("sign in from two browsers at once", async ({ browser }) => {
    const user = ownUser("pairsignin");
    const expectedName = `You are signed in as ${user.displayName}`;
    await raceTwoSessions(browser, {
      title: "two sign-ins",
      rounds: raceRounds(3),
      prepare: async ({ page }) => {
        await page.goto(config.url);
        await waitForPortalRequestsToSettle(page);
      },
      act: [
        async ({ page }) => loginViaUrl(page, user),
        async ({ page }) => loginViaUrl(page, user),
      ],
      check: async (sessions) => {
        const actual: Record<string, unknown> = {};
        const expected: Record<string, unknown> = {};
        for (const session of sessions) {
          await session.page.goto(WELCOME);
          expected[`${session.name} signed in`] = expectedName;
          actual[`${session.name} signed in`] = await signedInAs(session);
        }
        const [first, second] = await Promise.all(
          sessions.map(async ({ context }) => portalSession(context)),
        );
        expected["sessions differ"] = true;
        actual["sessions differ"] = first !== "" && first !== second;
        return { expected, actual };
      },
      cleanup: async (sessions) => {
        for (const { page } of sessions) await page.goto(`${config.url}Logout`);
      },
    });
  });

  test("log out in one browser while the other loads a page", async ({
    browser,
  }) => {
    const user = ownUser("pairlogout");
    const expectedName = `You are signed in as ${user.displayName}`;
    await raceTwoSessions(browser, {
      title: "logout and page load",
      rounds: raceRounds(3),
      prepare: async ({ page }) => loginViaUrl(page, user),
      act: [
        async ({ page }) => {
          const response = await page.goto(`${config.url}Logout`);
          return response?.status() ?? 0;
        },
        async ({ page }) => {
          const response = await page.goto(WELCOME);
          return response?.status() ?? 0;
        },
      ],
      check: async ([first, second], { results }) => {
        await second.page.reload();
        await first.page.goto(WELCOME);
        return {
          expected: {
            "logout status": 200,
            "page load status": 200,
            "first after its logout": "",
            "second after the other's logout": expectedName,
          },
          actual: {
            "logout status": results[0],
            "page load status": results[1],
            "first after its logout": await signedInAs(first),
            "second after the other's logout": await signedInAs(second),
          },
        };
      },
      cleanup: async ([, second]) => {
        await second.page.goto(`${config.url}Logout`);
      },
    });
  });
});
