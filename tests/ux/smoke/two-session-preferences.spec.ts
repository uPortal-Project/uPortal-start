import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  logoutViaApi,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { Account, ownUser } from "../utils/own-users";
import {
  raceRounds,
  raceTwoSessions,
  readyToRace,
} from "../utils/two-sessions";

/*
 * Saves of one user's language and background from two browsers at once
 * (two-sessions.ts). Both saves answer 200, and a new sign-in sees what was
 * saved: both values when the saves are of different preferences, one of the
 * two languages when both browsers save a language (MOD-I391).
 */
const LOCALE_API = `${config.url}api/v6-0/locale`;
const BACKGROUND_API = `${config.url}api/v6-0/background-preference/background-preference`;
const IMAGES = `${new URL(config.url).pathname}media/skins/common/backgroundImages`;
const BACKGROUNDS = [`${IMAGES}/galaxy.jpg`, `${IMAGES}/mountain.jpg`];
const LOCALES = ["fr_FR", "es_ES"];

async function put(
  page: Page,
  url: string,
  data: Record<string, string | null>,
): Promise<number> {
  // The race's prepare has waited for the page (readyToRace)
  const response = await page.request.put<unknown>(url, {
    data,
    headers: await sessionCsrfHeaders(page.request),
  });
  return response.status();
}

interface Saved {
  locale: string | null;
  background: string | null;
}

/** The language and background as a new sign-in of the user sees them. */
async function saved(
  newRequest: () => Promise<APIRequestContext>,
  user: Account,
): Promise<Saved> {
  const request = await newRequest();
  try {
    await loginViaApi(request, user);
    const locale = await request.get<{ selected: string | null }>(LOCALE_API);
    const background = await request.get<{ selected: string | null }>(
      BACKGROUND_API,
    );
    const { selected: savedLocale } = await locale.json();
    const { selected: savedBackground } = await background.json();
    const result = { locale: savedLocale, background: savedBackground };
    await logoutViaApi(request);
    return result;
  } finally {
    await request.dispose();
  }
}

/** English and no background, from a new sign-in */
async function reset(
  newRequest: () => Promise<APIRequestContext>,
  user: Account,
): Promise<void> {
  const request = await newRequest();
  try {
    await loginViaApi(request, user);
    const headers = await sessionCsrfHeaders(request);
    const locale = await request.put<unknown>(LOCALE_API, {
      data: { code: "en_US" },
      headers,
    });
    expect(locale.status(), "reset the language").toBe(200);
    const background = await request.put<unknown>(BACKGROUND_API, {
      data: {},
      headers,
    });
    expect(background.status(), "reset the background").toBe(200);
    await logoutViaApi(request);
  } finally {
    await request.dispose();
  }
}

test.describe("Two preference saves of one user at once", () => {
  test("a language in one browser and a background in the other", async ({
    browser,
    playwright,
  }) => {
    const user = ownUser("pairprefs");
    const newRequest = async () => playwright.request.newContext();
    await raceTwoSessions(browser, {
      title: "language and background",
      rounds: raceRounds(3),
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }, round) =>
          put(page, LOCALE_API, { code: LOCALES[round % 2] }),
        async ({ page }, round) =>
          put(page, BACKGROUND_API, { selected: BACKGROUNDS[round % 2] }),
      ],
      check: async (_, { round, results }) => ({
        expected: {
          "language save": 200,
          "background save": 200,
          saved: {
            locale: LOCALES[round % 2],
            background: BACKGROUNDS[round % 2],
          },
        },
        actual: {
          "language save": results[0],
          "background save": results[1],
          saved: await saved(newRequest, user),
        },
      }),
      cleanup: async () => reset(newRequest, user),
    });
  });

  test("a language in each browser", async ({ browser, playwright }) => {
    const user = ownUser("pairprefs");
    const newRequest = async () => playwright.request.newContext();
    await raceTwoSessions(browser, {
      title: "two languages",
      rounds: raceRounds(3),
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }) => put(page, LOCALE_API, { code: LOCALES[0] }),
        async ({ page }) => put(page, LOCALE_API, { code: LOCALES[1] }),
      ],
      check: async (_, { results }) => {
        const { locale } = await saved(newRequest, user);
        return {
          expected: { saves: [200, 200], "saved one of the two": true },
          actual: {
            saves: results,
            "saved one of the two": LOCALES.includes(locale ?? ""),
            ...(LOCALES.includes(locale ?? "") ? {} : { saved: locale }),
          },
        };
      },
      cleanup: async () => reset(newRequest, user),
    });
  });

  // MOD-I391: both saves write the same row of UP_USER_LOCALE, and both answer 200
  test("the same language in each browser", async ({ browser, playwright }) => {
    const user = ownUser("pairprefs");
    const newRequest = async () => playwright.request.newContext();
    await raceTwoSessions(browser, {
      title: "the same language twice",
      rounds: raceRounds(3),
      prepare: async (session) => {
        await loginViaUrl(session.page, user);
        await readyToRace(session);
      },
      act: [
        async ({ page }) => put(page, LOCALE_API, { code: LOCALES[0] }),
        async ({ page }) => put(page, LOCALE_API, { code: LOCALES[0] }),
      ],
      check: async (_, { results }) => {
        const { locale } = await saved(newRequest, user);
        return {
          expected: { saves: [200, 200], saved: LOCALES[0] },
          actual: { saves: results, saved: locale },
        };
      },
      cleanup: async () => reset(newRequest, user),
    });
  });
});
