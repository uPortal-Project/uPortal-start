import { test, expect } from "@playwright/test";
import { attributes, signIn } from "../directory/people";
import { config } from "../general-config";
import { expectSignedOut } from "../ux/utils/ux-general-utils";
import { CONTROL, isLive, sessionId, sessionsOf } from "./redis";

/*
 * Sign-in with CAS, which also sends the person's attributes. They have to be
 * in the session, because CAS sends them once only.
 *
 * Needs a portal with -PauthMode=cas and the CAS server of
 * tests/directory/cas, with people who have attributes. run.sh starts both.
 */
test.skip(CONTROL === "", "needs the server of run.sh");
test.skip(config.authMode !== "cas", "needs a portal with -PauthMode=cas");

const PERSON = "cas-only";
const ATTRIBUTES = {
  sub: PERSON,
  name: "Zoë Müller-Łukasz 学生",
  email: "zoe@cas.example.edu",
  employeeType: ["chemist"],
};

test("the attributes that CAS sent are there on every page after the sign-in", async ({
  page,
}) => {
  await signIn(page.request, PERSON);
  for (const path of ["", "p/bookmarks", ""]) {
    await page.goto(`${config.url}${path}`);
    await expect(page.locator("div.user-name")).toContainText(ATTRIBUTES.name);
    expect(await attributes(page.request)).toEqual(ATTRIBUTES);
  }
});

test("the sign-out at CAS ends the session in Redis", async ({ page }) => {
  const before = await sessionsOf(PERSON);
  await signIn(page.request, PERSON);
  const id = await sessionId(page.context());
  expect(await isLive(id)).toBe(true);
  expect(await sessionsOf(PERSON)).toBe(before + 1);

  await page.request.get<unknown>(`${config.url}Logout`);
  expect(await isLive(id)).toBe(false);
  expect(await sessionsOf(PERSON)).toBe(before);
  await page.goto(config.url);
  await expectSignedOut(page);
});
