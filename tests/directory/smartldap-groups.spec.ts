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
import { LAYOUT_JSON, layoutTabs } from "../ux/utils/layout-api";
import { importXml } from "../ux/utils/local-account-utils";
import { loginViaApi, logoutViaApi } from "../ux/utils/ux-general-utils";
import { readFixtures } from "./openldap/fixtures.mjs";

/*
 * SmartLDAP groups from an LDAP directory. A person known only to the directory signs in through the
 * portal's own LDAP and gets a tab and a portlet from the group they are in (SmartChem, from
 * cn=chemists), and from the group that group belongs to (SmartSci, from cn=scientists, the group in
 * a group). A wrong password is refused.
 *
 * openldap/start.sh runs the directory. configure.sh sets how SmartLDAP reads a person's groups
 * (personGroupsFrom: memberOf or members), and CI runs the spec once for each.
 *
 * Needs a portal with its own LDAP sign-in (not -PauthMode=cas) pointed at the directory, its people
 * and groups loaded, and SMARTLDAP_DIRECTORY set.
 */
declare const process: { env: Record<string, string | undefined> };

const READY = process.env.SMARTLDAP_DIRECTORY ?? "";
/** openldap/control.mjs, for the tests that change the directory while the portal runs. */
const CONTROL = process.env.SLAPD_CONTROL_URL ?? "";
/** The nightly job sets this. Without the control URL, the tests then fail and don't skip. */
const CONTROL_REQUIRED = (process.env.SMARTLDAP_CONTROL_REQUIRED ?? "") !== "";

test.skip(READY === "", "needs the SmartLDAP directory (SMARTLDAP_DIRECTORY)");
test.skip(
  config.authMode === "cas",
  "needs the portal's own LDAP sign-in, not CAS",
);

type Person = { username: string; password: string; displayName: string };

/** A person in the directory only, a member of cn=chemists (and so of cn=scientists above it). */
const faculty: Person = {
  username: "ldapfaculty",
  // eslint-disable-next-line sonarjs/no-hardcoded-credentials
  password: "ldapfaculty",
  displayName: "Fran Faculty",
};

/** A person in the directory only, in no group. */
const staff: Person = {
  username: "ldapstaff",
  // eslint-disable-next-line sonarjs/no-hardcoded-credentials
  password: "ldapstaff",
  displayName: "Sam Staff",
};

test.beforeAll(async ({ playwright }) => {
  const admin = await playwright.request.newContext();
  try {
    await loginViaApi(admin, config.users.admin);
    for (const { name, xml } of await readFixtures()) {
      await importXml(admin, name, xml);
    }
  } finally {
    await admin.dispose();
  }
});

/**
 * Sign in through the portal's own LDAP and confirm the session is the person's. loginViaApi is not
 * used because it asserts the display name, and that comes from a person-attribute source rather
 * than the sign-in itself.
 */
async function ldapSignIn(
  request: APIRequestContext,
  person: Person,
): Promise<void> {
  const response = await request.get<unknown>(
    `${config.url}Login?userName=${person.username}&password=${person.password}`,
  );
  expect(response.status()).toBe(200);
  const layout = await request.get<{ user: string; authenticated: string }>(
    LAYOUT_JSON,
  );
  const json = await layout.json();
  expect(json.authenticated, "signed in through LDAP").toBe("true");
  expect(json.user).toBe(person.username);
}

test("a person gets a tab and a portlet from a SmartLDAP group, directly and through a group in a group", async ({
  request,
}) => {
  await ldapSignIn(request, faculty);
  const tabs = await layoutTabs(request);
  const chem = tabs.find((tab) => tab.name === "SmartChem");
  const sci = tabs.find((tab) => tab.name === "SmartSci");
  // Direct member of cn=chemists: the SmartChem tab, with its calendar portlet.
  expect(chem, "SmartChem tab from cn=chemists (direct)").toBeDefined();
  expect(chem?.portlets, "the group's portlet").toContain("calendar");
  // cn=chemists is a member of cn=scientists, so SmartSci comes through the group in a group.
  expect(
    sci,
    "SmartSci tab from cn=scientists (group in a group)",
  ).toBeDefined();
  await logoutViaApi(request);
});

test("a person in no SmartLDAP group gets neither tab", async ({ request }) => {
  await ldapSignIn(request, staff);
  const tabs = await layoutTabs(request);
  const names = tabs.map((tab) => tab.name);
  expect(names, "no SmartChem for a non-member").not.toContain("SmartChem");
  expect(names, "no SmartSci for a non-member").not.toContain("SmartSci");
  await logoutViaApi(request);
});

test("the portal's own LDAP sign-in refuses a wrong password", async ({
  request,
}) => {
  const response = await request.get<unknown>(
    `${config.url}Login?userName=${faculty.username}&password=not-${faculty.password}`,
  );
  // A refused sign-in does not show the person's name.
  expect(await response.text()).not.toContain(faculty.displayName);
  // And the user stays a guest.
  const layout = await request.get<{ user: string }>(LAYOUT_JSON);
  const json = await layout.json();
  expect(json.user, "a wrong password leaves the user a guest").not.toBe(
    faculty.username,
  );
});

async function control(
  request: APIRequestContext,
  action: string,
): Promise<void> {
  const response = await request.post<unknown>(`${CONTROL}${action}`);
  expect(response.status(), action).toBe(204);
}

async function tabNames(request: APIRequestContext): Promise<string[]> {
  const tabs = await layoutTabs(request);
  return tabs.map((tab) => tab.name);
}

/** The names of all tabs that the pages of the next milliseconds have, asked each second. */
async function tabNamesFor(
  request: APIRequestContext,
  milliseconds: number,
): Promise<string[]> {
  const names: string[] = [];
  const end = Date.now() + milliseconds;
  await expect
    .poll(
      async () => {
        names.push(...(await tabNames(request)));
        return Date.now();
      },
      { timeout: 3 * milliseconds, intervals: [1000] },
    )
    .toBeGreaterThan(end);
  return names;
}

/*
 * These change the directory while the portal runs. They need openldap/control.mjs, and a portal
 * that configure.sh set up with a short LDAP_REFRESH. They run nightly.
 */
test.describe("the directory changes while the portal runs", () => {
  test.skip(
    CONTROL === "" && !CONTROL_REQUIRED,
    "needs openldap/control.mjs (SLAPD_CONTROL_URL)",
  );

  test.beforeAll(() => {
    expect(
      CONTROL,
      "SMARTLDAP_CONTROL_REQUIRED is set, so SLAPD_CONTROL_URL must be too",
    ).not.toBe("");
  });

  // Each test waits for several refreshes
  test.describe.configure({ timeout: 120_000 });

  /** For a change to show, with LDAP_REFRESH=5. About 11 s was seen. */
  const WITHIN = 30_000;
  /** For the caches of a page to expire one after the other, with LDAP_REFRESH=5. */
  const ALL_EXPIRED = 12_000;
  /** For one page while the directory is away. The portal gives a directory up after 10 s. */
  const NO_HANG = 15_000;

  test("a group a person joins and leaves reaches the open session and a new sign-in", async ({
    playwright,
  }) => {
    const open = await playwright.request.newContext();
    try {
      await control(open, "member/remove"); // start outside cn=chemists
      await ldapSignIn(open, staff);
      await expect
        .poll(async () => tabNames(open), { timeout: WITHIN })
        .not.toContain("SmartChem");

      // The layout is cached for each user, and a sign-in empties that cache for all their sessions.
      // So both checks of the open session come before the second sign-in.
      await control(open, "member/add");
      await expect
        .poll(async () => tabNames(open), { timeout: WITHIN })
        .toContain("SmartChem");

      await control(open, "member/remove");
      await expect
        .poll(async () => tabNames(open), { timeout: WITHIN })
        .not.toContain("SmartChem");

      await control(open, "member/add");
      await expect
        .poll(async () => tabNames(open), { timeout: WITHIN })
        .toContain("SmartChem");
      const joined = await playwright.request.newContext();
      try {
        await ldapSignIn(joined, staff);
        expect(
          await tabNames(joined),
          "a new sign-in sees the joined group",
        ).toContain("SmartChem");
      } finally {
        await joined.dispose();
      }
    } finally {
      // The other tests expect ldapstaff in no group
      await control(open, "member/remove");
      await open.dispose();
    }
  });

  test("people keep their tabs while the directory is away, and changes show again afterwards", async ({
    playwright,
  }) => {
    const chemist = await playwright.request.newContext();
    const other = await playwright.request.newContext();
    try {
      await control(chemist, "member/remove");
      await ldapSignIn(chemist, faculty);
      await ldapSignIn(other, staff);
      expect(await tabNames(chemist)).toContain("SmartChem");
      // The test before this one can have left ldapstaff in the group
      await expect
        .poll(async () => tabNames(other), { timeout: WITHIN })
        .not.toContain("SmartChem");

      // SmartLDAP remembers whom it has found in the last 24 hours, and these people keep their
      // groups (ldap.smartLdap.personFailurePauseSeconds). The caches expire several times meanwhile.
      await control(chemist, "stop");
      const stopped = Date.now();
      const pages: string[][] = [];
      let slowest = 0;
      await expect
        .poll(
          async () => {
            const start = Date.now();
            pages.push(await tabNames(chemist));
            slowest = Math.max(slowest, Date.now() - start);
            return Date.now() - stopped;
          },
          { timeout: 2 * WITHIN, intervals: [1000] },
        )
        .toBeGreaterThan(WITHIN);
      for (const names of pages) {
        expect(names, "a known person keeps the tab").toContain("SmartChem");
      }
      expect(slowest, "no page waits for the directory").toBeLessThan(NO_HANG);
      // The first pages can still be from the caches, so ask until the portal has made new ones
      const without = await tabNamesFor(other, ALL_EXPIRED);
      expect(without, "the page still works").toContain("Welcome");
      expect(without, "no tab for a non-member").not.toContain("SmartChem");

      // No restart of the portal, and no new sign-in. The new member shows that the portal reads the
      // directory again.
      await control(chemist, "start");
      await control(chemist, "member/add");
      await expect
        .poll(async () => tabNames(other), { timeout: WITHIN })
        .toContain("SmartChem");
      expect(await tabNames(chemist)).toContain("SmartChem");
    } finally {
      await control(chemist, "start");
      // The other tests expect ldapstaff in no group
      await control(chemist, "member/remove");
      await chemist.dispose();
      await other.dispose();
    }
  });

  // The LDAP timeouts can add up in one sign-in. About 16 s was seen.
  const GIVEN_UP = 30_000;

  /** Tries to sign in, and returns the user of the session. */
  async function userAfterSignIn(
    request: APIRequestContext,
    username: string,
    password: string,
  ): Promise<string> {
    const response = await request.get<unknown>(
      `${config.url}Login?userName=${username}&password=${password}`,
      { timeout: GIVEN_UP },
    );
    expect(response.status()).toBe(200);
    const layout = await request.get<{ user: string }>(LAYOUT_JSON);
    const { user } = await layout.json();
    return user;
  }

  // Not here: guests. While the directory hangs, they wait for each other.
  for (const { answers, user, takes } of [
    { answers: "hang", user: "guest", takes: 3000 },
    { answers: "cut", user: "guest", takes: 0 },
    { answers: "slow", user: faculty.username, takes: 2000 },
  ]) {
    test(`a sign-in and an open page get through answers that ${answers}`, async ({
      playwright,
    }) => {
      const open = await playwright.request.newContext();
      const fresh = await playwright.request.newContext();
      try {
        await ldapSignIn(open, faculty);
        expect(await tabNames(open)).toContain("SmartChem");

        await control(fresh, `answers/${answers}`);
        expect(
          await userAfterSignIn(fresh, faculty.username, "wrong"),
          "a wrong password",
        ).toBe("guest");
        const start = Date.now();
        expect(
          await userAfterSignIn(fresh, faculty.username, faculty.password),
          "the right password",
        ).toBe(user);
        expect(
          Date.now() - start,
          "the directory held the sign-in up",
        ).toBeGreaterThanOrEqual(takes);
        const page = await open.get<unknown>(config.url, { timeout: GIVEN_UP });
        expect(page.status(), "the open page").toBe(200);
        expect(await tabNames(open)).toContain("Welcome");

        // No restart of the portal
        await control(fresh, "answers/pass");
        await expect
          .poll(async () => tabNames(open), { timeout: WITHIN })
          .toContain("SmartChem");
        await ldapSignIn(fresh, faculty);
        expect(await tabNames(fresh)).toContain("SmartChem");
      } finally {
        await control(open, "answers/pass");
        await open.dispose();
        await fresh.dispose();
      }
    });
  }
});
