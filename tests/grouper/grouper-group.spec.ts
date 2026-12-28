/**
 * Licensed to Apereo under one or more contributor license agreements. See the NOTICE file
 * distributed with this work for additional information regarding copyright ownership. Apereo
 * licenses this file to you under the Apache License, Version 2.0 (the "License"); you may not use
 * this file except in compliance with the License. You may obtain a copy of the License at the
 * following location:
 *
 * <p>http://www.apache.org/licenses/LICENSE-2.0
 *
 * <p>Unless required by applicable law or agreed to in writing, software distributed under the
 * License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 * express or implied. See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { layoutTabs } from "../ux/utils/layout-api";
import { importXml } from "../ux/utils/local-account-utils";
import { loginViaApi } from "../ux/utils/ux-general-utils";
import { readFixtures } from "./fixtures.mjs";

/*
 * A Grouper group decides who sees a DLM fragment's tab.
 *
 * The fragment "Test grouper lab" shows a tab named "Grouper Lab" to the deep members of the Grouper
 * group "test:lab". grouper-ws.mjs stands in for Grouper with no Grouper and no network: it
 * answers the web services calls GrouperEntityGroupStore makes, says who the group's members are,
 * and lets this spec change the membership or make the server hang, through a control port.
 * configure.sh points a deployed portal at it, turns the service's own cache off, shortens the
 * layout and group caches to 30 seconds, and gives GrouperEntityGroupStore a 10 second pause.
 *
 * The hanging tests expect the pause of GrouperEntityGroupStore (MOD-I792): after one call to
 * Grouper times out, the store holds Grouper out for a while instead of letting every later call
 * wait the read timeout too. Without the pause these tests fail, which is what they are for.
 *
 * To run it: build and deploy the portal, start the server
 *   node tests/grouper/grouper-ws.mjs
 * configure the portal
 *   tests/grouper/configure.sh "$(pwd)/.gradle/tomcat" && restart Tomcat
 * and run with the control port in the environment
 *   GROUPER_CONTROL_URL=http://127.0.0.1:18644/ \
 *     npx playwright test --config=tests/uportal-pw.config.ts tests/grouper
 * Without GROUPER_CONTROL_URL the spec skips, so an ordinary run does not need a portal with
 * Grouper. It is meant for a nightly job, like tests/directory.
 */
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.GROUPER_CONTROL_URL ?? "";
const TAB = "Grouper Lab";
const MEMBER = config.users.student; // grouper-ws.mjs starts with "student" a member
const OUTSIDER = config.users.faculty; // never a member

test.skip(CONTROL === "", "needs grouper-ws.mjs; set GROUPER_CONTROL_URL");
test.describe.configure({ mode: "serial" });

let admin: APIRequestContext;
let control: APIRequestContext;

/** Add or remove a member of the Grouper group, through the control port. */
async function setMember(uid: string, member: boolean): Promise<void> {
  const response = await control.post<unknown>(`${CONTROL}member/${uid}`, {
    data: { member },
  });
  expect(response.status(), `set ${uid} member=${member}`).toBe(204);
}

/** Make the server answer normally (pass) or accept and never answer (hang). */
async function setHanging(hanging: boolean): Promise<void> {
  const response = await control.post<unknown>(
    `${CONTROL}${hanging ? "hang" : "pass"}`,
  );
  expect(response.status(), hanging ? "hang" : "pass").toBe(204);
}

async function tabNames(request: APIRequestContext): Promise<string[]> {
  const tabs = await layoutTabs(request);
  return tabs.map((tab) => tab.name);
}

// Set in beforeAll from the playwright fixture, so the helpers below can open a fresh signed-out
// browser without taking the fixture as an argument.
let newContext: () => Promise<APIRequestContext>;

/** A fresh sign-in of the user, and the tab names its layout then has. */
async function freshTabNames(user: Record<string, string>): Promise<string[]> {
  const request = await newContext();
  try {
    await loginViaApi(request, user);
    return await tabNames(request);
  } finally {
    await request.dispose();
  }
}

/** A fresh sign-in of the user, and the seconds it took. */
async function timeSignIn(user: Record<string, string>): Promise<{
  request: APIRequestContext;
  seconds: number;
}> {
  const request = await newContext();
  const start = Date.now();
  await loginViaApi(request, user);
  return { request, seconds: (Date.now() - start) / 1000 };
}

test.beforeAll(async ({ playwright }) => {
  newContext = () => playwright.request.newContext();
  control = await playwright.request.newContext();
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);

  // Import the fragment owner, the fragment definition and its layout, in that order.
  for (const { name, xml } of await readFixtures()) {
    await importXml(admin, name, xml);
  }

  await setHanging(false);
  await setMember(MEMBER.username, true);
});

test.afterAll(async () => {
  await setHanging(false);
  await setMember(MEMBER.username, true);
  await admin.dispose();
  await control.dispose();
});

test("a member sees the lab tab at sign-in, a non-member does not", async () => {
  await setMember(MEMBER.username, true);

  expect(await freshTabNames(MEMBER)).toContain(TAB);
  expect(await freshTabNames(OUTSIDER)).not.toContain(TAB);
});

test("a new member gets the tab at the next sign-in", async () => {
  await setMember(OUTSIDER.username, false);
  expect(await freshTabNames(OUTSIDER)).not.toContain(TAB);

  await setMember(OUTSIDER.username, true);
  expect(await freshTabNames(OUTSIDER)).toContain(TAB);

  await setMember(OUTSIDER.username, false);
});

test("a removed member's next sign-in has no tab", async () => {
  await setMember(MEMBER.username, true);
  expect(await freshTabNames(MEMBER)).toContain(TAB);

  // Grouper reports the change, so a fresh sign-in composes a layout without the tab at once.
  await setMember(MEMBER.username, false);
  expect(await freshTabNames(MEMBER)).not.toContain(TAB);

  await setMember(MEMBER.username, true);
});

test("a removed member loses the tab from an open session once the caches lapse", async ({
  request,
}) => {
  test.setTimeout(120_000);
  await setMember(MEMBER.username, true);
  await loginViaApi(request, MEMBER);
  expect(await tabNames(request)).toContain(TAB);

  // Take the member out of the group. The portal composes a user's layout at sign-in and holds it
  // in LAYOUT_CACHE, so the open session keeps the tab for a while without a new sign-in. With the
  // layout and group caches shortened to 30 seconds (configure.sh) the tab goes once they lapse;
  // with the shipped two hour layout cache it would not. A measurement saw it go at about 30s.
  await setMember(MEMBER.username, false);
  await expect
    .poll(
      async () => {
        const names = await tabNames(request);
        return names.includes(TAB);
      },
      {
        message: "the open session loses the lab tab once the caches lapse",
        timeout: 90_000,
        intervals: [2000],
      },
    )
    .toBe(false);

  await setMember(MEMBER.username, true);
});

/** Opens the address of the portlet that only the Grouper group may use. */
async function opensNotes(request: APIRequestContext): Promise<boolean> {
  const response = await request.get<unknown>(
    `${config.url}p/test-grouper-notes/max/render.uP`,
  );
  expect(response.status()).toBe(200);
  const body = await response.text();
  // Refused or not, the person is still signed in
  expect(body).toContain('class="user-name');
  return body.includes("Notes for the lab only");
}

test("a removed member can't open the group's portlet by its address any more", async ({
  request,
}) => {
  test.setTimeout(150_000);
  await setMember(OUTSIDER.username, false);
  const outsider = await newContext();
  await loginViaApi(outsider, OUTSIDER);
  expect(await opensNotes(outsider), "never a member").toBe(false);
  await outsider.dispose();

  await setMember(MEMBER.username, true);
  await loginViaApi(request, MEMBER);
  expect(await opensNotes(request)).toBe(true);

  // No new sign-in of the member from here on: that would empty the caches
  await setMember(MEMBER.username, false);
  await expect
    .poll(async () => opensNotes(request), {
      message: "the open session is refused once the caches lapse",
      timeout: 120_000,
      intervals: [2000],
    })
    .toBe(false);

  await setMember(MEMBER.username, true);
});

test("the export of the group's portlet can be imported again", async ({
  request,
}) => {
  const response = await admin.get<unknown>(
    `${config.url}api/entity/portlet-definition/test-grouper-notes`,
  );
  expect(response.status()).toBe(200);
  const xml = await response.text();
  // The portal shows the display name of the group, by which Grouper doesn't find it
  expect(xml).toContain("<group>grouper.test:lab</group>");
  expect(xml).not.toContain("Test Grouper Lab");

  await importXml(admin, "exported.portlet-definition.xml", xml);

  await setMember(MEMBER.username, true);
  await loginViaApi(request, MEMBER);
  expect(await opensNotes(request)).toBe(true);
  const outsider = await newContext();
  await loginViaApi(outsider, OUTSIDER);
  expect(await opensNotes(outsider)).toBe(false);
  await outsider.dispose();
});

test("sign-in stays quick while Grouper hangs, and the pause spares the next sign-in", async () => {
  test.setTimeout(120_000);
  await setMember(MEMBER.username, true);
  // The earlier tests all have Grouper answering, so no pause is on when this test starts: the
  // first sign-in below is the one that opens it.
  await setHanging(false);

  await setHanging(true);
  try {
    // The first sign-in waits for one read timeout (configure.sh sets 3s), and then the store stops
    // asking Grouper. The person still gets in, without the lab tab. The limit on the second
    // sign-in is the one that fails without the pause.
    const first = await timeSignIn(MEMBER);
    try {
      const firstTabs = await tabNames(first.request);
      expect(first.seconds, "first sign-in during the hang").toBeLessThan(20);
      expect(firstTabs.length).toBeGreaterThan(0);
      expect(firstTabs).not.toContain(TAB);
    } finally {
      await first.request.dispose();
    }

    // A second sign-in while the pause is still on makes no call to Grouper, so it does not pay the
    // timeout at all.
    const second = await timeSignIn(MEMBER);
    try {
      expect(
        second.seconds,
        "second sign-in while the pause is on",
      ).toBeLessThan(10);
    } finally {
      await second.request.dispose();
    }
  } finally {
    await setHanging(false);
  }

  // Once Grouper answers again and the pause lapses, a fresh sign-in resolves the group and the tab
  // is back.
  await expect
    .poll(async () => await freshTabNames(MEMBER), {
      message: "the lab tab returns after Grouper answers and the pause lapses",
      timeout: 45_000,
      intervals: [3000],
    })
    .toContain(TAB);
});
