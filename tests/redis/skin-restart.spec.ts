import { test, expect } from "@playwright/test";
import { config } from "../general-config";
import {
  DynamicSkinConfigPage,
  pageColors,
} from "../ux/admin/pages/dynamic-skin.page";
import { openPortlet } from "../ux/utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";
import { deletePortlet, publishPortlet } from "../ux/utils/published-portlets";

/*
 * The colors of Dynamic Respondr Skin are still on the page after a restart of
 * the portal. The test has nothing to do with Redis. It is here because run.sh
 * restarts the portal between two runs of the specs:
 * REDIS_RESTART=before stores the colors, and REDIS_RESTART=after looks at them.
 */
declare const process: { env: Record<string, string | undefined> };

const RESTART = process.env.REDIS_RESTART ?? "";
const FNAME = "e2e-skin-restart";

test("stores a color before the restart", async ({ page }) => {
  test.skip(RESTART !== "before", "REDIS_RESTART=before");
  await loginViaApi(page.request, config.users.admin);
  await publishPortlet(page.request, {
    fname: FNAME,
    title: "Skin before the restart",
    portletName: "DynamicRespondrSkin",
  });
  await loginViaUrl(page, config.users.admin);
  const form = await DynamicSkinConfigPage.open(page, FNAME);
  await form.enabled.check();
  await form.color(1).fill("#7a0019");
  await form.save();
});

test("the page has the color after the restart", async ({ page }) => {
  test.skip(RESTART !== "after", "REDIS_RESTART=after");
  await loginViaUrl(page, config.users.admin);
  await openPortlet(page, FNAME);
  const { header } = await pageColors(page);
  expect(header).toBe("rgb(122, 0, 25)");
  await loginViaApi(page.request, config.users.admin);
  await deletePortlet(page.request, FNAME);
});
