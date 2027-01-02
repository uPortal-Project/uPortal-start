import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { clickToLoad, openPortlet } from "../utils/ux-admin-utils";
import {
  grantPortlet,
  grantPortletSettings,
  importLocalAccount,
} from "../utils/local-account-utils";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";

/*
 * What Portal Administration does: it lists links to the administration tools.
 * The link to the skin's settings is there only for a user who may change
 * them. It was a portlet, and is an admin page since uPortal 6.
 * admin-pages.spec.ts covers what the admin pages share.
 */
const FNAME = "portal-administration";

const TOOLS: Record<string, Record<string, string>> = {
  "Portal Entity Administration": {
    "Manage Users": "user-administration",
    "Manage portlets": "portlet-admin",
    "Manage groups": "groupsmanager",
    "Manage permissions": "permissionsmanager",
    "Manage DLM Fragments": "fragment-admin",
    "Manage Tenants": "tenant-manager",
  },
  "Portal Administration": {
    "Manage Cache instances": "cache-manager",
    "Toggle JS/CSS Aggregation": "toggle-resources-aggregation",
    "Audit DLM Fragments": "fragment-audit",
  },
  "Import/Export": {
    "Import, Export, and Delete Entities": "ImportExportPortlet",
  },
};

test.describe("Portal Administration", () => {
  test("links to the administration tools", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const content = await openPortlet(page, FNAME);
    for (const [section, tools] of Object.entries(TOOLS)) {
      await expect(
        content.getByRole("heading", { name: section, exact: true }),
      ).toBeVisible();
      for (const [name, fname] of Object.entries(tools)) {
        const href = await content
          .getByRole("link", { name, exact: true })
          .getAttribute("href");
        expect(new URL(href ?? "", page.url()).href).toBe(
          `${config.url}p/${fname}`,
        );
      }
    }
  });

  test("a link opens its tool", async ({ page }) => {
    await loginViaUrl(page, config.users.admin);
    const content = await openPortlet(page, FNAME);
    await content.getByRole("link", { name: "Audit DLM Fragments" }).click();
    await expect(
      page.locator(".up-portlet-wrapper.fragment-audit"),
    ).toBeVisible();
  });

  test("opens the skin's settings in a window over the page", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.admin);
    const content = await openPortlet(page, FNAME);
    const skin = page.locator(
      "head link[rel='stylesheet'][href*='/skins/respondr/']",
    );
    await expect(skin).toHaveCount(1);
    await content.getByRole("link", { name: "Manage This Skin" }).click();

    const forms = page.locator("form:has([name='PREFdynamicSkinName'])");
    const window = page.getByRole("dialog");
    await expect(window.locator(forms)).toBeVisible();
    await expect(forms).toHaveCount(1);
    await expect(skin).toHaveCount(1);

    // The skin's own values again, because every page uses them
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/action.uP")) {
        posts.push(request.postData() ?? "");
      }
    });
    await clickToLoad(page, window.getByRole("button", { name: "Save" }));
    expect(
      posts.filter((data) => data.includes("PREFdynamicSkinName")),
    ).toHaveLength(1);
    await expect(skin).toHaveCount(1);
    await expect(forms).toHaveCount(0);
    await expect(page.locator("div.user-name")).toBeVisible();
  });

  for (const settings of [false, true]) {
    test(`a user without a tool ${settings ? "who may change the skin gets that link" : "gets a sentence"}`, async ({
      page,
      playwright,
    }) => {
      const admin = await playwright.request.newContext();
      await loginViaApi(admin, config.users.admin);
      const user = await importLocalAccount(admin, "tools", "Tola");
      await grantPortlet(admin, user.username, FNAME);
      if (settings) {
        await grantPortletSettings(
          admin,
          user.username,
          "dynamic-respondr-skin",
        );
      }
      await admin.dispose();

      await loginViaUrl(page, user);
      const content = await openPortlet(page, FNAME);
      const sentence = content.getByText("You may not open any");
      const link = content.getByRole("link", { name: "Manage This Skin" });
      await expect(settings ? link : sentence).toBeVisible();
      await expect(settings ? sentence : link).toBeHidden();
      await expect(content.getByRole("heading", { level: 3 })).toHaveCount(0);
    });
  }

  for (const role of ["student", "staff", "faculty"] as const) {
    test(`${role} is sent to the home page instead`, async ({ page }) => {
      await loginViaUrl(page, config.users[role]);
      await page.goto(`${config.url}p/${FNAME}/max/render.uP`);
      await expect(page).toHaveURL(/redirectToDefault=true/);
    });
  }
});
