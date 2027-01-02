import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import {
  deletePortlet,
  FIXED_TEXT,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../ux/utils/published-portlets";
import { loginViaApi, logoutViaApi } from "../ux/utils/ux-general-utils";
import {
  attributes,
  CONTROL,
  importData,
  signIn,
  TAB,
  tabNames,
} from "./people";

/*
 * Somebody's attribute changes in the directory, and with it a group, the
 * group's tab and a portlet that only the group may see.
 *
 * Needs what cas-attributes.spec.ts needs.
 */
const PERSON = "cas-changes";

test.skip(CONTROL === "", "needs the directory of directory.mjs");
test.skip(config.authMode !== "cas", "needs a portal with -PauthMode=cas");
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext;
let fname: string;

async function setEmployeeType(values: string[]): Promise<void> {
  const response = await admin.post<unknown>(`${CONTROL}person/${PERSON}`, {
    data: { employeeType: values },
  });
  expect(response.status(), await response.text()).toBe(204);
}

async function seesPortlet(request: APIRequestContext): Promise<boolean> {
  const response = await request.get<unknown>(
    `${config.url}p/${fname}/max/render.uP`,
  );
  expect(response.status()).toBe(200);
  const page = await response.text();
  return page.includes(FIXED_TEXT);
}

async function expectChemist(
  request: APIRequestContext,
  chemist: boolean,
): Promise<void> {
  const tabs = await tabNames(request);
  expect(tabs.includes(TAB)).toBe(chemist);
  expect(await seesPortlet(request)).toBe(chemist);
}

test.beforeAll(async ({ playwright }) => {
  await importData(playwright);
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
  fname = uniqueFname("chemists");
  await publishPortlet(admin, {
    ...TEXT_PORTLET,
    fname,
    title: "For chemists",
    group: "Test Chemists",
  });
});

test.afterAll(async () => {
  await deletePortlet(admin, fname);
  await admin.dispose();
});

test("the group, its tab and its portlet follow at the next sign-in", async ({
  playwright,
  request,
}) => {
  await setEmployeeType(["clerk"]);
  await signIn(request, PERSON);
  await expectChemist(request, false);

  // In another browser, with the first session still open
  await setEmployeeType(["chemist"]);
  const other = await playwright.request.newContext();
  await signIn(other, PERSON);
  await expectChemist(other, true);
  await other.dispose();

  // After a sign-out
  await setEmployeeType([]);
  await logoutViaApi(request);
  await signIn(request, PERSON);
  await expectChemist(request, false);
});

test("an open session gets the new value after the cache time", async ({
  request,
}) => {
  test.setTimeout(90_000);
  await setEmployeeType(["clerk"]);
  await signIn(request, PERSON);
  expect(await attributes(request)).toMatchObject({ employeeType: ["clerk"] });

  await setEmployeeType(["chemist"]);
  // configure.sh sets the cache time to 30 seconds
  await expect(async () => {
    expect(await attributes(request)).toMatchObject({
      employeeType: ["chemist"],
    });
  }).toPass({ timeout: 45_000, intervals: [5000] });
});
