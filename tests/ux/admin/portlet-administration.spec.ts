import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import {
  grantPermission,
  grantPortlet,
  importLocalAccount,
} from "../utils/local-account-utils";
import {
  deletePortlet,
  exportedPortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { portletContent } from "../utils/ux-admin-utils";
import { PortletAdministrationPage } from "./pages/portlet-administration.page";

/*
 * Portlet Administration as an admin page: what administrators with some
 * permissions only may do, planned dates, settings that are cleared, and a
 * browser without JavaScript. portlet-manager.spec.ts and
 * portlet-editing.spec.ts have the paths that the portlet had too.
 */

const ADMIN_PAGE = `${config.url}admin/portlet-admin`;

test.describe("Portlet Administration page", () => {
  test.describe.configure({ timeout: 60_000 });

  let admin: APIRequestContext;
  let fname: string;
  let title: string;

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("page");
    title = `Title of ${fname}`;
  });

  test.afterEach(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  async function portletId(name: string): Promise<string> {
    const response = await admin.get<{
      portlets: { id: string; fname: string }[];
    }>(`${config.url}api/portlets.json`);
    const { portlets } = await response.json();
    const found = portlets.find((portlet) => portlet.fname === name);
    if (found === undefined) throw new Error(`No portlet ${name}`);
    return found.id;
  }

  async function categoryKey(name: string): Promise<string> {
    const response = await admin.get<{
      jsonEntityBeanList: { id: string; name: string }[];
    }>(`${config.url}api/entities.json`, {
      params: { q: name, "entityType[]": "category" },
    });
    const { jsonEntityBeanList: found } = await response.json();
    const category = found.find((candidate) => candidate.name === name);
    if (category === undefined) throw new Error(`No category ${name}`);
    return category.id;
  }

  /** Signs in someone who may publish portlets in the category Library. */
  async function loginAsLibrarian(
    page: Page,
    activity: string,
    types: string[] = [],
  ): Promise<void> {
    const account = await importLocalAccount(admin, "librarian", "Libby");
    await grantPortlet(admin, account.username, "portlet-admin");
    await grantPermission(
      admin,
      account.username,
      "UP_PORTLET_PUBLISH",
      activity,
      [await categoryKey("Library")],
    );
    if (types.length > 0) {
      await grantPermission(
        admin,
        account.username,
        "UP_PORTLET_PUBLISH",
        "SELECT_PORTLET_TYPE",
        types,
      );
    }
    await loginViaUrl(page, account);
  }

  test("gives a state to a portlet that has none yet", async ({ page }) => {
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "Snooper",
      published: "2199-01-01T00:00:00Z",
    });
    const response = await admin.get<{
      portlets: { fname: string; lifecycleState: string | null }[];
    }>(`${config.url}api/portlets.json`);
    expect(response.status()).toEqual(200);
    const { portlets: listed } = await response.json();
    expect(
      listed.find((portlet) => portlet.fname === fname)?.lifecycleState,
    ).toBeNull();

    await loginViaUrl(page, config.users.admin);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.search(title);
    await expect(portlets.portlet(title)).toContainText("Unknown");
    await portlets.edit(title);
    await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
    await portlets.state("Approved").check();
    await portlets.save();
    await portlets.search(title);
    await expect(portlets.portlet(title)).toContainText("Approved");
  });

  test("limits an administrator to a category", async ({ page }) => {
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "Snooper",
      category: "Library",
    });
    await loginAsLibrarian(page, "MANAGE");
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.search("Snooper");
    await expect(portlets.text("No portlets found.")).toBeVisible();

    // A portlet of the category can be changed, up to the state Published
    await portlets.edit(title);
    await expect(portlets.state("Published")).toBeChecked();
    await expect(portlets.state("Created")).toBeVisible();
    await expect(portlets.state("Maintenance")).toHaveCount(0);
    await expect(portlets.dates("Automatic Expiration (optional)")).toHaveCount(
      0,
    );
    await portlets.field("Portlet Description").fill("By the library");
    await portlets.save();
    await expect(portlets.success).toContainText("has been saved");
    expect(await exportedPortlet(admin, fname)).toContain(
      "<desc>By the library</desc>",
    );

    // Another portlet can't, also not with a changed id
    const other = await portletId("snooper");
    const { request } = page;
    const headers = await sessionCsrfHeaders(request);
    for (const step of ["edit", "delete"]) {
      const response = await request.get<unknown>(
        `${ADMIN_PAGE}/portlet/${step}?id=${other}`,
      );
      expect(response.status(), step).toEqual(403);
    }
    const removal = await request.post<unknown>(
      `${ADMIN_PAGE}/portlet/delete`,
      { headers, form: { id: other } },
    );
    expect(removal.status()).toEqual(403);
    expect(await exportedPortlet(admin, "snooper")).toContain("snooper");
  });

  test("keeps a published portlet from someone who may only approve", async ({
    page,
  }) => {
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "Snooper",
      category: "Library",
    });
    await loginAsLibrarian(page, "MANAGE_APPROVED");
    await page.goto(`${ADMIN_PAGE}/portlet/edit?id=${await portletId(fname)}`);
    const content = portletContent(page, "portlet-admin");
    await expect(content).toContainText(
      "You don't have permission to change a portlet in this state.",
    );
    await expect(
      content.getByRole("button", { name: "Save", exact: true }),
    ).toHaveCount(0);
    const response = await page.request.post<unknown>(page.url(), {
      headers: await sessionCsrfHeaders(page.request),
      form: {
        title,
        name: title,
        fname,
        timeout: "5000",
        state: "CREATED",
        save: "",
      },
    });
    expect(response.status()).toEqual(403);
  });

  test("offers only the types that the user may publish", async ({ page }) => {
    // The filter for categories has only those with a portlet
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "Snooper",
      category: "Library",
    });
    await loginAsLibrarian(page, "MANAGE", ["Image"]);
    // The only type is chosen already
    await page.goto(`${ADMIN_PAGE}/portlet/new`);
    const content = portletContent(page, "portlet-admin");
    await expect(
      content.getByRole("textbox", { name: "Image URI" }),
    ).toBeVisible();
    await expect(content).toContainText(
      "Choose a category that you may manage",
    );
    await expect(
      content.getByRole("button", { name: "Save", exact: true }),
    ).toHaveCount(0);
  });

  test("refuses a new portlet without a type", async ({ page }) => {
    await publishPortlet(admin, {
      fname,
      title,
      portletName: "Snooper",
      category: "Library",
    });
    await loginAsLibrarian(page, "MANAGE");
    const response = await page.request.get<unknown>(
      `${ADMIN_PAGE}/portlet/new`,
    );
    expect(response.status()).toEqual(403);
  });

  test("plans maintenance, and shows and cancels it", async ({ page }) => {
    await publishPortlet(admin, { fname, title, portletName: "Snooper" });
    await loginViaUrl(page, config.users.admin);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.state("Maintenance").check();
    const start = portlets.dates("Start of the maintenance (optional)");
    await start.getByLabel("Date").fill("2199-05-06");
    await start.getByLabel("Time").fill("03:30");
    const end = portlets.dates("End of the maintenance (optional)");
    await end.getByLabel("Date").fill("2199-05-06");
    await end.getByLabel("Time").fill("02:00");
    await portlets.save();
    await expect(portlets.text("must be after Stop Date")).toBeVisible();
    await end.getByLabel("Time").fill("04:00");
    await portlets.save();

    // Until then it is published
    await portlets.edit(title);
    await expect(portlets.state("Published")).toBeChecked();
    await expect(
      portlets.text("Maintenance starts on 2199-05-06 at 03:30"),
    ).toBeVisible();
    await portlets.save();
    expect(await exportedPortlet(admin, fname)).toContain("5/6/2199");
    await portlets.edit(title);
    await portlets.field("Cancel this maintenance").check();
    await portlets.save();
    await expect(portlets.success).toBeVisible();
    expect(await exportedPortlet(admin, fname)).not.toContain("2199");
  });

  test("plans the publication and the expiration", async ({ page }) => {
    await publishPortlet(admin, { fname, title, portletName: "Snooper" });
    await loginViaUrl(page, config.users.admin);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.state("Approved").check();
    const plans = [
      ["Automatic Publishing (optional)", "2199-05-06"],
      ["Automatic Expiration (optional)", "2199-06-07"],
    ] as const;
    for (const [group, date] of plans) {
      await portlets.dates(group).getByLabel("Date").fill(date);
      await portlets.dates(group).getByLabel("Time").fill("00:30");
    }
    await portlets.save();
    // Saving the form as it is keeps both dates
    for (let save = 0; save < 2; save++) {
      await portlets.edit(title);
      await expect(portlets.state("Approved")).toBeChecked();
      for (const [group, date] of plans) {
        const dates = portlets.dates(group);
        await expect(dates.getByLabel("Date")).toHaveValue(date);
        await expect(dates.getByLabel("Time")).toHaveValue("00:30");
      }
      await portlets.save();
    }
  });

  test("stores and clears settings", async ({ page }) => {
    await publishPortlet(admin, { fname, title, portletName: "Snooper" });
    await loginViaUrl(page, config.users.admin);
    const portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(title);
    await portlets.text("Advanced Options").click();
    await portlets.field("Display Icon URL").fill("/icon.png");
    await portlets.addPreference("two lines", "first\nsecond é");
    await portlets.save();
    await expect(portlets.success).toBeVisible();
    let stored = await exportedPortlet(admin, fname);
    expect(stored).toContain("/icon.png");
    expect(stored).toContain("first\nsecond é");

    await portlets.edit(title);
    await portlets.text("Advanced Options").click();
    await portlets.field("Display Icon URL").fill("");
    await portlets.save();
    await expect(portlets.success).toBeVisible();
    stored = await exportedPortlet(admin, fname);
    expect(stored).not.toContain("iconUrl");
    expect(stored).toContain("first\nsecond é");
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    // The browser sends each field as it shows it, such as the first choice of a
    // list that has no value. The scripts of a page would still send requests
    // while the next one opens, and those can take its content away.
    test("changes nothing when a portlet is saved unchanged", async ({
      page,
    }) => {
      test.setTimeout(240_000);
      const response = await admin.get<{
        portlets: { id: string; fname: string }[];
      }>(`${config.url}api/portlets.json`);
      const { portlets } = await response.json();
      const bundled = portlets.filter(
        (portlet) => !portlet.fname.startsWith("e2e-"),
      );
      expect(bundled.length).toBeGreaterThan(50);
      // Each save has a time of its own
      const definition = async (name: string): Promise<string> => {
        const exported = await exportedPortlet(admin, name);
        return exported.replace(/<lifecycle>.*?<\/lifecycle>/s, "");
      };
      await loginViaUrl(page, config.users.admin);
      for (const portlet of bundled) {
        const before = await definition(portlet.fname);
        await page.goto(`${ADMIN_PAGE}/portlet/edit?id=${portlet.id}`);
        await page
          .getByRole("button", { name: "Save", exact: true })
          .last()
          .click();
        await expect(
          page.getByText("has been saved"),
          portlet.fname,
        ).toBeVisible();
        expect
          .soft(await definition(portlet.fname), portlet.fname)
          .toEqual(before);
      }
    });

    test("publishes a portlet", async ({ page }) => {
      await page.goto(
        `${config.url}Login?userName=${config.users.admin.username}&password=${config.users.admin.password}`,
      );
      await page.goto(`${ADMIN_PAGE}/portlet/new`);
      const content = portletContent(page, "portlet-admin");
      await content.getByLabel("Portlet", { exact: true }).check();
      await content.getByRole("button", { name: "Continue" }).click();
      // Not by its label: the type chosen before has the same one, and it stays
      // on the page until the next step loads
      await content
        .getByRole("combobox", { name: "Portlet", exact: true })
        .selectOption("/uPortal Snooper");
      await content.getByRole("button", { name: "Continue" }).click();
      await content.getByLabel("Portlet Title").fill(title);
      await content.getByLabel("Portlet Name").fill(title);
      await content.getByLabel("Portlet Functional Name").fill(fname);
      await content.getByRole("button", { name: "Edit Categories" }).click();
      await content
        .getByRole("button", { name: "Add to Selection Library" })
        .click();
      await expect(
        content.getByRole("button", { name: "Remove Library", exact: true }),
      ).toBeVisible();
      await content.getByRole("button", { name: "Save", exact: true }).click();
      // The form has a Save button too: wait until it is back
      await expect(content.getByLabel("Portlet Title")).toHaveValue(title);
      await content.getByRole("button", { name: "Save", exact: true }).click();
      await expect(content).toContainText("successfully registered");
      expect(await exportedPortlet(admin, fname)).toContain(
        "<category>Library</category>",
      );
    });
  });
});
