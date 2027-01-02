import { test } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import { raceRounds, raceTwoSessions, Session } from "../utils/two-sessions";

/*
 * A logout in one tab while another tab of the same browser loads a page
 * (two-sessions.ts). The tabs share the session that the logout ends. The
 * page load may render signed in or as a guest, but it must not fail, and
 * afterwards both tabs are guests.
 *
 * If the sign-out ends the session before any of the page is sent, the portal
 * sends the request to the portal home, so the page load ends on the guest page
 * (MOD-I553; docs/browser-tests.md).
 *
 * Both tabs then go through /Login as guests. If one of them loads the portal home
 * with the session that the other's /Login has just replaced, it gets a page
 * that loads itself again (MOD-I922).
 *
 * If part of the page is already sent, a redirect is no longer possible, so the
 * page finishes without the portlets that had not rendered (MOD-I772). Firefox
 * reports a page that breaks off as NS_ERROR_NET_PARTIAL_TRANSFER.
 */
const WELCOME = `${config.url}f/welcome/normal/render.uP`;

/** "You are signed in as ..." as the page shows it, or "" for a guest. */
async function signedInAs(session: Session): Promise<string> {
  const name = session.page.locator("div.user-name");
  if ((await name.count()) === 0) return "";
  const text = (await name.textContent()) ?? "";
  return text.replaceAll(/\s+/g, " ").trim();
}

test.describe("Logout of a session that another tab is using", () => {
  test.skip(config.authMode !== "local", "local login only");

  test("log out in one tab while the other tab loads a page", async ({
    browser,
  }) => {
    const user = ownUser("pairlogout");
    await raceTwoSessions(browser, {
      title: "logout and page load in two tabs",
      rounds: raceRounds(3),
      sameBrowser: true,
      prepare: async (session) => {
        // One sign-in for the browser: the second tab shares its session
        if (session.index === 0) await loginViaUrl(session.page, user);
      },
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
        await second.page.goto(WELCOME);
        await first.page.goto(WELCOME);
        return {
          expected: {
            "logout status": 200,
            "page load status": 200,
            "first tab afterwards": "",
            "second tab afterwards": "",
          },
          actual: {
            "logout status": results[0],
            "page load status": results[1],
            "first tab afterwards": await signedInAs(first),
            "second tab afterwards": await signedInAs(second),
          },
        };
      },
    });
  });
});
