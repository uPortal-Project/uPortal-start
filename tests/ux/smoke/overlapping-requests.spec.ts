import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi } from "../utils/ux-general-utils";

/*
 * All requests of a session share one layout manager, and each must get its
 * own answer. A maximized portlet that isn't in the user's layout is added to
 * the layout of its own page only: other requests that run at that moment
 * don't take it away, and a later layout.json doesn't have it.
 *
 * Only the first answer of a session can go wrong, because the portal then
 * caches it, so each round signs in again. The order of the requests in the
 * first test is the one that finds such a mix-up most often.
 *
 * No other spec may add this portlet to the admin's layout, because specs run
 * at the same time. popular-portlets.spec.ts adds fragment-audit.
 * An admin page won't do either: it redirects once more, and then the first
 * test hardly ever finds one. So pick another portlet when the
 * Translator becomes an admin page.
 */
const ROUNDS = 3;
const FNAME = "translator";
const TITLE = "Translator";
const LAYOUT = `${config.url}api/v4-3/dlm/layout.json`;

/* The request for alerts that the home page's script sends after sign-in */
async function alertsUrl(request: APIRequestContext): Promise<string> {
  const home = await request.get<unknown>(config.url);
  const html = await home.text();
  const path = html
    .replaceAll("&amp;", "&")
    .split(/[\s"']/)
    .find(
      (part) =>
        part.includes("emergency-alert") && part.includes(".resource.uP"),
    );
  if (path === undefined) {
    throw new Error("The home page has no request for alerts");
  }
  return new URL(path, config.url).href;
}

/* The portlet's own URL, which the portal redirects to before it renders */
async function portletUrl(request: APIRequestContext): Promise<string> {
  const redirect = await request.get<unknown>(
    `${config.url}p/${FNAME}/max/render.uP`,
    { maxRedirects: 0 },
  );
  expect(redirect.status()).toBe(302);
  return new URL(redirect.headers()["location"] ?? "", config.url).href;
}

/* Sends all requests without waiting for an answer, and gives the answers */
async function getTogether(
  request: APIRequestContext,
  urls: string[],
): Promise<string[]> {
  return Promise.all(
    urls.map(async (url) => {
      const response = await request.get<unknown>(url);
      expect(response.status(), url).toBe(200);
      return response.text();
    }),
  );
}

test.describe("Requests of one session at the same time", () => {
  for (let round = 1; round <= ROUNDS; round++) {
    test(`a maximized portlet keeps its content and title, round ${round}`, async ({
      request,
    }) => {
      await loginViaApi(request, config.users.admin);
      const alerts = Array.from<string>({ length: 4 }).fill(
        await alertsUrl(request),
      );
      const portlet = await portletUrl(request);
      const answers = await getTogether(request, [
        ...alerts,
        portlet,
        ...alerts,
      ]);
      // Compared as booleans, so that a failure doesn't print the whole page
      const html = answers[alerts.length];
      expect(
        html.includes(`up-portlet-wrapper ${FNAME}`),
        "the page shows the portlet",
      ).toBe(true);
      expect(
        html.includes(`${TITLE} | `),
        "the page's title has the portlet's name",
      ).toBe(true);
    });

    test(`layout.json doesn't get the portlet of an earlier page, round ${round}`, async ({
      request,
    }) => {
      await loginViaApi(request, config.users.admin);
      const portlet = await portletUrl(request);
      // Enough pages that one of them ran on the thread that answers layout.json
      for (let opened = 0; opened < 30; opened++) {
        await getTogether(request, [portlet]);
      }
      const [layout] = await getTogether(request, [LAYOUT]);
      expect(
        layout.includes(`"${FNAME}"`),
        "layout.json has the portlet of an earlier page",
      ).toBe(false);
    });
  }
});
