import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { importXml } from "../ux/utils/local-account-utils";
import {
  layoutTabs,
  removeElement,
  shape,
  Tab,
  LAYOUT_API,
} from "../ux/utils/layout-api";
import {
  loginViaApi,
  logoutViaApi,
  sessionCsrfHeaders,
} from "../ux/utils/ux-general-utils";

/*
 * The directory doesn't answer while a student signs in (MOD-I685). The
 * student's group follows from an attribute in the directory, and a fragment
 * with the tab "Chemistry" from the group. The student gets in without the tab,
 * can change the rest of the layout, and has the changes to the tab back later
 * (MOD-I531).
 *
 * Needs directory.mjs, a portal that configure.sh has pointed at it, and
 * DIRECTORY_CONTROL_URL=http://localhost:1391/.
 */
// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.DIRECTORY_CONTROL_URL ?? "";
const TAB = "Chemistry";
const ADDED = "what-is-uportal";
const student = config.users.student;

test.skip(CONTROL === "", "needs the directory of directory.mjs");

async function directory(
  request: APIRequestContext,
  mode: "hang" | "pass" | "refuse",
): Promise<void> {
  const response = await request.post<unknown>(`${CONTROL}${mode}`);
  expect(response.status(), `directory: ${mode}`).toBe(204);
}

async function sharedTab(request: APIRequestContext): Promise<Tab | undefined> {
  const tabs = await layoutTabs(request);
  return tabs.find(({ name }) => name === TAB);
}

test.beforeAll(async ({ playwright }) => {
  const admin = await playwright.request.newContext();
  await directory(admin, "pass");
  await loginViaApi(admin, config.users.admin);
  const response = await admin.get<{ name: string; xml: string }[]>(
    `${CONTROL}data`,
  );
  for (const { name, xml } of await response.json()) {
    await importXml(admin, name, xml);
  }
  await admin.dispose();
});

test.afterEach(async ({ request }) => {
  await directory(request, "pass");
});

test("a sign-in while the directory is away keeps the user's changes", async ({
  request,
}) => {
  // The student takes one portlet out of the shared tab and adds another
  await loginViaApi(request, student);
  let tab = await sharedTab(request);
  expect(tab, "the tab for the student's group").toBeDefined();
  if (tab?.portlets.includes("bookmarks"))
    await removeElement(request, tab.ids.bookmarks);
  if (!tab?.portlets.includes(ADDED)) {
    const response = await request.post<unknown>(LAYOUT_API, {
      form: {
        action: "addPortlet",
        fname: ADDED,
        elementID: tab?.ids.calendar ?? "",
        position: "insertBefore",
      },
      headers: await sessionCsrfHeaders(request),
    });
    expect(response.status()).toBe(200);
  }
  await logoutViaApi(request);

  await directory(request, "refuse");
  await loginViaApi(request, student);
  expect(shape(await layoutTabs(request))).not.toHaveProperty(TAB);
  // Adding a tab saves the layout and the order of the tabs
  const added = await request.post<{ tabId: string }>(LAYOUT_API, {
    form: { action: "addTab", "widths[]": "100" },
    headers: await sessionCsrfHeaders(request),
  });
  expect(added.status()).toBe(200);
  const { tabId } = await added.json();
  await removeElement(request, tabId);
  await logoutViaApi(request);

  await directory(request, "pass");
  // The portal asks a directory that didn't answer again after 10 seconds
  await expect(async () => {
    await loginViaApi(request, student);
    tab = await sharedTab(request);
    await logoutViaApi(request);
    expect(tab?.portlets).toEqual([ADDED, "calendar"]);
  }).toPass({ intervals: [3000], timeout: 20_000 });
});
