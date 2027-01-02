import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { loginViaApi } from "../ux/utils/ux-general-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../ux/utils/published-portlets";

/*
 * Searches for portlets that used to come back empty: several at the same
 * time, words that aren't in the query syntax, and a match on a portlet that
 * was deleted. The portal updates its search index about every minute, and
 * for the first time two minutes after it started.
 *
 * A search leaves out a portlet whose webapp isn't deployed. All portlets here
 * are uPortal's own, as the database harness deploys no other webapp.
 */
const INDEXED = { timeout: 210_000, intervals: [2000] };
const CARTOON = "daily-business-cartoon";
const IMAGE_PORTLET = { portletName: "Image" };

async function search(
  request: APIRequestContext,
  query: string,
): Promise<string[]> {
  const response = await request.get<{ portlets: { fname: string }[] }>(
    `${config.url}api/v5-0/portal/search`,
    { params: { q: query, type: "portlets" } },
  );
  expect(response.status(), query).toBe(200);
  const { portlets } = await response.json();
  return portlets.map(({ fname }) => fname);
}

test.describe("Portlet search", () => {
  test.beforeEach(async ({ request }) => {
    await loginViaApi(request, config.users.admin);
  });

  test("answers searches at the same time", async ({ request }) => {
    // PostgreSQL takes 100 connections by default, and each search can need one
    const queries = Array.from({ length: 20 }, (_, index) =>
      index % 2 === 0
        ? { query: "cartoon", fname: CARTOON }
        : { query: "faculty", fname: "faculty-feature" },
    );
    const missing: string[] = [];
    for (let round = 0; round < 10; round += 1) {
      await Promise.all(
        queries.map(async ({ query, fname }) => {
          const found = await search(request, query);
          if (!found.includes(fname)) missing.push(query);
        }),
      );
    }
    expect(missing).toEqual([]);
  });

  test("finds the words of a query that isn't in the query syntax", async ({
    request,
  }) => {
    for (const query of [
      "business/cartoon",
      '"business cartoon',
      "cartoon (daily",
      "*cartoon",
    ]) {
      expect(await search(request, query), query).toContain(CARTOON);
    }
    expect(await search(request, '"')).toEqual([]);
  });

  test("finds the other portlets after one was deleted", async ({
    request,
  }) => {
    test.setTimeout(300_000);
    const word = `kiwi${Date.now()}`;
    const kept = uniqueFname("kept");
    const deleted = uniqueFname("deleted");
    await publishPortlet(request, {
      ...IMAGE_PORTLET,
      fname: kept,
      title: kept,
      description: `A longer text with ${word} in it`,
    });
    try {
      await publishPortlet(request, {
        ...IMAGE_PORTLET,
        fname: deleted,
        title: `${word} ${word}`,
      });
      try {
        // The best match first, so that it is before the other one
        await expect
          .poll(() => search(request, word), INDEXED)
          .toEqual([deleted, kept]);
      } finally {
        await deletePortlet(request, deleted);
      }
      expect(await search(request, word)).toEqual([kept]);
    } finally {
      await deletePortlet(request, kept);
    }
  });
});
