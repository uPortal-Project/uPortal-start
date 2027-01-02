import { test, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaUrl,
  unhidePortletOptionsMenus,
  waitForPortalRequestsToSettle,
} from "../utils/ux-general-utils";
import { ownUser } from "../utils/own-users";
import { raceRounds, raceTwoSessions } from "../utils/two-sessions";

/*
 * Minimize a portlet in each of two browsers of one user at once
 * (two-sessions.ts). The Minimize item of a portlet's Options menu opens the
 * page with that portlet's window minimized: the portlet keeps its title
 * bar, loses its content, and its menu offers Return to dashboard instead.
 * Each browser must show the portlet it minimized that way, and Return to
 * dashboard must bring it back, whatever the other browser did meanwhile.
 */
const WELCOME = `${config.url}f/welcome/normal/render.uP`;
const PORTLETS = ["Calendar", "Bookmarks"];

function wrapper(page: Page, title: string): Locator {
  return page.locator(
    `.up-portlet-wrapper:has(.portlet-title a[title='${title}'])`,
  );
}

/** The href of the portlet's Minimize item, or of Return to dashboard. */
async function windowStateLink(
  page: Page,
  title: string,
  control: "hide-content" | "show-content",
): Promise<string> {
  await unhidePortletOptionsMenus(page);
  const link = wrapper(page, title).locator(
    `.up-portlet-options-item.minimize a.${control}`,
  );
  const href = await link.getAttribute("href");
  if (href === null) throw new Error(`${title} has no ${control} link`);
  return new URL(href, page.url()).href;
}

/**
 * Returns each of the portlets to the dashboard view in this session, so a
 * failed round doesn't leave the next one starting minimized.
 */
async function restoreAll(page: Page): Promise<void> {
  for (const title of PORTLETS) {
    await page.goto(WELCOME);
    await waitForPortalRequestsToSettle(page);
    if (await minimized(page, title)) {
      await page.goto(await windowStateLink(page, title, "show-content"));
    }
  }
}

async function minimized(page: Page, title: string): Promise<boolean> {
  await unhidePortletOptionsMenus(page);
  return (
    (await wrapper(page, title)
      .locator(".up-portlet-options-item.minimize a.show-content")
      .count()) > 0
  );
}

test.describe("Window state of one user's portlets in two browsers", () => {
  test("minimize a portlet in each browser at once, then restore each", async ({
    browser,
  }) => {
    const user = ownUser("pairwindow");
    const links: string[] = ["", ""];
    await raceTwoSessions(browser, {
      title: "two minimizes, then two restores",
      rounds: raceRounds(3),
      // A round loads many pages in both browsers, and WebKit can need over 20 s
      roundSeconds: 40,
      prepare: async ({ page, index }) => {
        await loginViaUrl(page, user);
        await page.goto(WELCOME);
        await waitForPortalRequestsToSettle(page);
        links[index] = await windowStateLink(
          page,
          PORTLETS[index],
          "hide-content",
        );
      },
      act: [
        async ({ page }) => page.goto(links[0]),
        async ({ page }) => page.goto(links[1]),
      ],
      check: async (sessions) => {
        const afterMinimize: Record<string, boolean> = {};
        const restore: string[] = [];
        for (const { page, index, name } of sessions) {
          await waitForPortalRequestsToSettle(page);
          afterMinimize[`${PORTLETS[index]} minimized in the ${name}`] =
            await minimized(page, PORTLETS[index]);
          restore[index] = await windowStateLink(
            page,
            PORTLETS[index],
            "show-content",
          ).catch(() => "");
        }
        await Promise.all(
          sessions.map(async ({ page, index }) =>
            restore[index] === "" ? undefined : page.goto(restore[index]),
          ),
        );
        const afterRestore: Record<string, boolean> = {};
        for (const { page, name } of sessions) {
          await page.goto(WELCOME);
          await waitForPortalRequestsToSettle(page);
          for (const title of PORTLETS) {
            afterRestore[`${title} minimized in the ${name}`] = await minimized(
              page,
              title,
            );
          }
        }
        return {
          expected: {
            "after the minimizes": {
              "Calendar minimized in the first": true,
              "Bookmarks minimized in the second": true,
            },
            "after the restores": {
              "Calendar minimized in the first": false,
              "Bookmarks minimized in the first": false,
              "Calendar minimized in the second": false,
              "Bookmarks minimized in the second": false,
            },
          },
          actual: {
            "after the minimizes": afterMinimize,
            "after the restores": afterRestore,
          },
        };
      },
      cleanup: async (sessions) => {
        for (const { page } of sessions) await restoreAll(page);
      },
    });
  });
});
