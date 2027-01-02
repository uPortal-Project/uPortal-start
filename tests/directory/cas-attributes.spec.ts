import { test, expect } from "@playwright/test";
import { config } from "../general-config";
import { logoutViaApi } from "../ux/utils/ux-general-utils";
import {
  attributes,
  CONTROL,
  importData,
  signIn,
  TAB,
  tabNames,
} from "./people";

/*
 * What the portal knows about a person comes from CAS and from the directory.
 * The directory's value counts where both have one, and CAS adds the rest. A
 * group, and with it the tab "Chemistry", can follow from either.
 *
 * Needs a portal with -PauthMode=cas that configure.sh has pointed at
 * directory.mjs, the CAS server of cas/compose.yaml, and
 * DIRECTORY_CONTROL_URL=http://localhost:1391/.
 */
test.skip(CONTROL === "", "needs the directory of directory.mjs");
test.skip(config.authMode !== "cas", "needs a portal with -PauthMode=cas");

const BOTH = {
  sub: "cas-both",
  name: "Bao Of-Directory",
  email: "bao@directory.example.edu",
  employeeType: ["chemist"],
  badge: ["C-17"],
  eduPersonAffiliation: ["staff", "member"],
};
const ONLY_CAS = {
  sub: "cas-only",
  name: "Zoë Müller-Łukasz 学生",
  email: "zoe@cas.example.edu",
  employeeType: ["chemist"],
};

test.beforeAll(async ({ playwright }) => importData(playwright));

test("the directory's value counts, and CAS adds the rest", async ({
  page,
}) => {
  await signIn(page.request, "cas-both");
  expect(await attributes(page.request)).toEqual(BOTH);
  expect(await tabNames(page.request)).toContain(TAB);
  await page.goto(config.url);
  await expect(page.locator("div.user-name")).toContainText(BOTH.name);
});

test("a person whom only CAS knows gets a name and a group", async ({
  page,
}) => {
  await signIn(page.request, "cas-only");
  expect(await attributes(page.request)).toEqual(ONLY_CAS);
  expect(await tabNames(page.request)).toContain(TAB);
  await page.goto(config.url);
  await expect(page.locator("div.user-name")).toContainText(ONLY_CAS.name);
});

test("the next person in the same browser gets nothing of the one before", async ({
  request,
}) => {
  await signIn(request, "cas-both");
  expect(await attributes(request)).toEqual(BOTH);
  await logoutViaApi(request);
  await signIn(request, "cas-only");
  expect(await attributes(request)).toEqual(ONLY_CAS);
  await logoutViaApi(request);

  // Neither CAS nor the directory has more than the user name
  await signIn(request, "cas-bare");
  expect(await attributes(request)).toEqual({
    sub: "cas-bare",
    name: "cas-bare",
  });
  expect(await tabNames(request)).not.toContain(TAB);
});
