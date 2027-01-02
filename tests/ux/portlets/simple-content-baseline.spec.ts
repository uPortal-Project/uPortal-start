import { test, expect, Page, APIRequestContext } from "@playwright/test";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { config } from "../../general-config";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";

/*
 * Characterization of today's Simple Content editing, recorded BEFORE the
 * CKEditor-to-Tiptap swap (replacing the end-of-life CKEditor 4 in the
 * `cms` portlet). These pin the behavior the swap changes:
 *
 *   1. config mode mounts exactly one CKEditor instance on a normal /p/ tile;
 *   2. structured content (heading, nested list, table with header cells,
 *      image, link) survives a save round-trip through CKEditor and the
 *      portlet's content cleaning, visible on the rendered page and read back
 *      in config, with the cleaned shape recorded as a snapshot baseline. It
 *      runs on a portlet that this spec publishes and deletes. Inline styles
 *      are not covered;
 *   3. a `cms` portlet that also sits in a layout region renders twice with one
 *      window namespace, and the second CKEditor collides on the shared element
 *      (MOD-I159). The swap replaces CKEditor with a web component that defines
 *      its element once, so this test is the record of the defect it removes.
 *
 * This spec owns its CKEditor plumbing (rather than sharing
 * simple-content.spec.ts's) so it can be deleted whole when CKEditor goes.
 */

interface CKEditorInstance {
  status?: string;
  getData(): string;
  destroy(updateElement: boolean): void;
}

interface CKEditorGlobal {
  instances: Record<string, CKEditorInstance>;
}

// Typed view of the editor global, local to this file so it does not collide
// with simple-content.spec.ts's identical Window augmentation (TS2717).
type CkWindow = typeof window & { CKEDITOR?: CKEditorGlobal };

// Read-only quickstart `cms` instances. "what-is-uportal" is a plain content
// tile (config mounts the editor; this spec never saves to it). "legal-footer"
// is also placed in a layout region, so it renders twice.
const WHAT_IS_UPORTAL_CONFIG = `${config.url}p/what-is-uportal/max/render.uP?pCm=config`;
const LEGAL_FOOTER_CONFIG = `${config.url}p/legal-footer/max/render.uP?pCm=config`;

/* A sample exercising the structures an administrator relies on and that the
 * portlet's content cleaning keeps. It has no inline styles; this test doesn't
 * cover them. */
const SAMPLE = [
  "<h2>Office hours</h2>",
  "<p>Intro with a ",
  '<a href="https://example.org/a?b=1&amp;c=2" title="help">link</a>.</p>',
  "<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>",
  '<table border="1"><thead><tr><th scope="col">Day</th>',
  '<th scope="col">Open</th></tr></thead><tbody><tr>',
  "<td>Mon</td><td>9-5</td></tr></tbody></table>",
  '<p><img alt="Campus map" src="/SimpleContentPortlet/content/1/map.png" ',
  'height="120" width="200" /></p>',
].join("");

/* Resolve once at least one CKEditor instance is registered (the editor began
 * mounting). Enough for the collision case, where a second instance may never
 * reach "ready". */
async function waitForCkeditorMounted(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      Object.keys((window as CkWindow).CKEDITOR?.instances ?? {}).length > 0,
  );
}

/* Resolve once every registered instance has finished mounting (status
 * "ready"), so an instance count is settled rather than read mid-mount. */
async function waitForCkeditorReady(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const editors = Object.values(
      (window as CkWindow).CKEDITOR?.instances ?? {},
    );
    return (
      editors.length > 0 && editors.every((editor) => editor.status === "ready")
    );
  });
}

async function ckeditorContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const ck = (window as CkWindow).CKEDITOR;
    if (!ck) throw new Error("CKEDITOR global missing");
    const id = Object.keys(ck.instances)[0];
    return ck.instances[id].getData();
  });
}

/* Save by tearing down CKEditor, writing the textarea and submitting (the way
 * simple-content.spec.ts does), so the POST carries exactly `html`. */
async function saveContent(page: Page, html: string): Promise<void> {
  await Promise.all([
    // The controller exits config and re-renders in view mode; match on leaving
    // config rather than a specific query param, which varies by flow.
    page.waitForURL(
      (url) =>
        url.pathname.includes("render.uP") &&
        !url.search.includes("pCm=config"),
    ),
    page.evaluate((newContent) => {
      const ck = (window as CkWindow).CKEDITOR;
      if (!ck) throw new Error("CKEDITOR global missing");
      const id = Object.keys(ck.instances)[0];
      ck.instances[id].destroy(true);
      const textarea = document.querySelector<HTMLTextAreaElement>(
        "textarea[id$='content']",
      );
      if (!textarea) throw new Error("content textarea not found");
      textarea.value = newContent;
      const form = textarea.form;
      if (!form) throw new Error("content textarea has no form");
      form.submit();
    }, html),
  ]);
}

test.describe("Simple Content baseline (pre-editor-swap)", () => {
  test("config mode mounts exactly one CKEditor instance", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    await page.goto(WHAT_IS_UPORTAL_CONFIG);
    await waitForCkeditorReady(page);

    const count = await page.evaluate(
      () => Object.keys((window as CkWindow).CKEDITOR?.instances ?? {}).length,
    );
    expect(count).toBe(1);
  });

  test.describe("structured content round-trip", () => {
    // A dedicated `cms` portlet so the round-trip never mutates a shared
    // quickstart instance (other specs read what-is-uportal). Published to
    // Portal Administrators (the default), so only admin sees it, and deleted
    // afterwards whatever the test does.
    let admin: APIRequestContext;
    let fname: string;

    test.beforeAll(async ({ playwright }) => {
      admin = await playwright.request.newContext();
      await loginViaApi(admin, config.users.admin);
      fname = uniqueFname("cms-baseline");
      await publishPortlet(admin, {
        fname,
        title: "CMS baseline",
        webapp: "/SimpleContentPortlet",
        portletName: "cms",
        // Plain text: publishPortlet does not XML-escape the preference value,
        // and the test overwrites it with SAMPLE through the editor anyway.
        preferences: { content: "start" },
      });
    });

    test.afterAll(async () => {
      await deletePortlet(admin, fname);
      await admin.dispose();
    });

    test("structured content survives a CKEditor save round-trip", async ({
      page,
    }) => {
      const configUrl = `${config.url}p/${fname}/max/render.uP?pCm=config`;
      await loginViaUrl(page, config.users.admin);

      await page.goto(configUrl);
      await waitForCkeditorReady(page);
      await saveContent(page, SAMPLE);

      // The rendered view carries the saved content after cleaning: the text of
      // each structure and the identifying attributes that carry meaning.
      const body = page.locator("body");
      await expect(body).toContainText("Office hours");
      await expect(body).toContainText("nested");
      await expect(body.locator("table th")).toHaveCount(2);
      await expect(body.locator("table td")).toHaveCount(2);
      await expect(
        body.locator('a[href="https://example.org/a?b=1&c=2"]'),
      ).toHaveCount(1);
      await expect(
        body.locator('img[src="/SimpleContentPortlet/content/1/map.png"]'),
      ).toHaveCount(1);

      // Reopen config and record the exact cleaned, stored content as the
      // baseline, so a diff is visible when the editor changes.
      await page.goto(configUrl);
      await waitForCkeditorReady(page);
      const stored = await ckeditorContent(page);
      const cleaned = stored.replaceAll(/\s+/g, " ").trim();
      expect(cleaned).toMatchSnapshot("cms-baseline-roundtrip.txt");
    });
  });

  test("a twice-rendered cms portlet collides on the shared CKEditor element (MOD-I159)", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));

    await loginViaUrl(page, config.users.admin);
    await page.goto(LEGAL_FOOTER_CONFIG);
    await waitForCkeditorMounted(page);

    // The portlet is in a layout region as well as focused here, so it renders
    // twice with the same window namespace: two content textareas share one id.
    // Assert that first, so a change that stops the double render fails here
    // with a clear message rather than as an opaque collision-poll timeout.
    const contentAreas = page.locator("textarea[id$='content']");
    expect(await contentAreas.count()).toBeGreaterThanOrEqual(2);

    // The second copy's editor races to replace() the same element; poll until
    // its collision surfaces rather than waiting a fixed time.
    const collision =
      /\[CKEDITOR].*editor-element-conflict|has already been used with this registry|Cannot define multiple custom elements with the same tag name|has already been defined as a custom element/;
    await expect
      .poll(() => errors.some((text) => collision.test(text)), {
        timeout: 5000,
      })
      .toBe(true);
  });
});
