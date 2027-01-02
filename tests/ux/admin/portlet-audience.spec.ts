import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import { layoutAction, layoutTabs } from "../utils/layout-api";
import { Account, importLocalAccount } from "../utils/local-account-utils";
import { deletePortlet, uniqueFname } from "../utils/published-portlets";
import {
  clickToNavigate,
  portletContent,
  selectBrowsedEntity,
  selectEntityBySearch,
} from "../utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";
import { PortletAdministrationPage } from "./pages/portlet-administration.page";

/*
 * Who gets a portlet that an administrator registers for a group, on each way
 * to a portlet: the list to choose from, its address, its content alone, and
 * the user's own page. portlet-manager.spec.ts has the form itself, and looks
 * at the portlet as the administrator only.
 */
const WELCOME = `${config.url}f/welcome/normal/render.uP`;
const EVERYBODY = "Authenticated Users";

interface Access {
  listed: boolean;
  opens: boolean;
  content: number;
}
const ALL: Access = { listed: true, opens: true, content: 200 };
const NOTHING: Access = { listed: false, opens: false, content: 403 };

interface TestPortlet {
  fname: string;
  title: string;
  marker: string;
}

async function access(
  request: APIRequestContext,
  { fname, title, marker }: TestPortlet,
): Promise<Access> {
  const list = await request.get<unknown>(`${config.url}api/portletList`);
  const page = await request.get<unknown>(`${config.url}p/${fname}`);
  const content = await request.get<unknown>(
    `${config.url}api/v4-3/portlet/${fname}.html`,
  );
  const listText = await list.text();
  const pageText = await page.text();
  const contentText = await content.text();
  expect(contentText.includes(marker)).toBe(content.status() === 200);
  return {
    listed: listText.includes(title),
    opens: pageText.includes(marker),
    content: content.status(),
  };
}

async function register(
  page: Page,
  { fname, title, marker }: TestPortlet,
  group: string,
): Promise<void> {
  const portlets = await PortletAdministrationPage.open(page);
  const content = portletContent(page, "portlet-admin");
  await clickToNavigate(
    page,
    content.getByRole("link", { name: "Register New Portlet" }),
  );
  await content.getByLabel("CMS", { exact: true }).check();
  await clickToNavigate(
    page,
    content.getByRole("button", { name: "Continue" }),
  );
  await portlets.field("Portlet Title").fill(title);
  await portlets.field("Portlet Name").fill(title);
  await portlets.field("Portlet Functional Name").fill(fname);
  await portlets.field("Portlet Description").fill("For one group");
  const picker = await portlets.editPrincipals();
  await selectEntityBySearch(content, group);
  await picker.leave("Save");
  await portlets.editCategories();
  await selectBrowsedEntity(content, "Development");
  await picker.leave("Save");
  await portlets.addPreference("content", `<p>${marker}</p>`);
  await portlets.state("Published").check();
  await portlets.save();
  await expect(portlets.success).toContainText("successfully registered");
}

test.describe("The audience of a new portlet", () => {
  test.describe.configure({ timeout: 120_000 });

  let portlet: TestPortlet;
  let admin: APIRequestContext;
  let outsider: Account;

  test.beforeEach(async ({ playwright }) => {
    const fname = uniqueFname("audience");
    portlet = { fname, title: `Title of ${fname}`, marker: `Text of ${fname}` };
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    outsider = await importLocalAccount(admin, "audience", "Otis");
  });

  test.afterEach(async () => {
    await deletePortlet(admin, portlet.fname);
    await admin.dispose();
  });

  test("only the chosen group gets it, as the choice changes", async ({
    page,
    browser,
    playwright,
  }) => {
    const signedIn = async (
      user: Record<string, string>,
    ): Promise<APIRequestContext> => {
      const request = await playwright.request.newContext();
      await loginViaApi(request, user);
      return request;
    };
    await loginViaUrl(page, config.users.admin);
    await register(page, portlet, "Faculty");

    const faculty = await signedIn(config.users.faculty);
    const guest = await playwright.request.newContext();
    const context = await browser.newContext();
    const other = await context.newPage();
    await loginViaUrl(other, outsider);
    expect(await access(faculty, portlet)).toEqual(ALL);
    expect(await access(other.request, portlet)).toEqual(NOTHING);
    expect(await access(guest, portlet)).toEqual(NOTHING);

    const form = portletContent(page, "portlet-admin");
    // Everybody who is signed in gets it, also in a session that is open
    let portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(portlet.title);
    let picker = await portlets.editPrincipals();
    await selectEntityBySearch(form, EVERYBODY);
    await picker.leave("Save");
    await portlets.save();
    await expect(portlets.registry).toBeVisible();
    expect(await access(other.request, portlet)).toEqual(ALL);
    expect(await access(guest, portlet)).toEqual(NOTHING);
    const [welcome] = await layoutTabs(other.request);
    await layoutAction(other, {
      action: "addPortlet",
      fname: portlet.fname,
      elementID: welcome.id,
    });
    await other.goto(WELCOME);
    await expect(other.getByText(portlet.marker)).toBeVisible();
    await expect(
      other.locator(".up-portlet-titlebar", { hasText: portlet.title }),
    ).toBeVisible();

    // Back to Faculty: it goes from the page of somebody who had added it
    portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(portlet.title);
    picker = await portlets.editPrincipals();
    await picker.takeOut(EVERYBODY);
    await picker.leave("Save");
    await portlets.save();
    await expect(portlets.registry).toBeVisible();
    expect(await access(faculty, portlet)).toEqual(ALL);
    const again = await signedIn(outsider);
    for (const request of [other.request, again]) {
      expect(await access(request, portlet)).toEqual(NOTHING);
    }
    await other.goto(WELCOME);
    await expect(other.locator("div.user-name")).toContainText("Otis");
    await expect(other.getByText(portlet.marker)).toHaveCount(0);
    await expect(
      other.locator(".up-portlet-titlebar", { hasText: portlet.title }),
    ).toHaveCount(0);

    // Retired: not even the group gets it
    portlets = await PortletAdministrationPage.open(page);
    await portlets.edit(portlet.title);
    await portlets.state("Expired").check();
    await portlets.save();
    await expect(portlets.registry).toBeVisible();
    expect(await access(faculty, portlet)).toEqual(NOTHING);

    for (const request of [faculty, guest, again]) await request.dispose();
    await context.close();
  });
});
