import { test, expect } from "@playwright/test";
import { config } from "../general-config";
import { loginViaUrl } from "../ux/utils/ux-general-utils";
import { measureLayout } from "./layout-checks";

/*
 * The table of Cache Manager on a phone, with headers in Macedonian. Together
 * they are wider than the screen, so the table has to scroll in its box. The
 * test writes them into the page, because a user's language is stored and
 * other specs sign in as the same user.
 */
const HEADERS = ["Името", "Израелските проценти", "Ефективност", "Светлечки"];

test.use({ viewport: { width: 320, height: 568 } });

test("the last column of a table with long headers can be reached", async ({
  page,
}) => {
  await loginViaUrl(page, config.users.admin);
  await page.goto(`${config.url}admin/cache-manager`);
  const headers = page.locator(".up-admin-page th");
  await expect(headers).toHaveCount(HEADERS.length);
  await headers.evaluateAll((cells, texts) => {
    for (const [index, cell] of cells.entries()) {
      cell.textContent = texts[index] ?? "";
    }
  }, HEADERS);
  expect(await measureLayout(page)).toEqual([]);

  const last = headers.last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});
