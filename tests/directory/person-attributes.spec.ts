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
import { DirectoryPage } from "../ux/portlets/directory.page";
import { LAYOUT_JSON } from "../ux/utils/layout-api";
import { importNamedAccount } from "../ux/utils/local-account-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";
import { attributes, searchPeople } from "./people";

/*
 * What the portal knows about people from an LDAP directory: at their sign-in, when somebody looks them
 * up, and in a search. openldap/attributes.ldif has the people, and personAttributesContext.xml the two
 * sources: one for people with a uid, and one for Active Directory accounts.
 *
 * cas-attributes.spec.ts has the attributes from CAS, and changed-attribute.spec.ts the cache.
 *
 * Needs LDAP_ATTRIBUTES=1, slapd of openldap/start.sh and a portal that configure.sh set up with
 * LDAP_ATTRIBUTES=1. The last test needs openldap/control.mjs too (SLAPD_CONTROL_URL).
 */
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.SLAPD_CONTROL_URL ?? "";
/** The nightly job sets this. Without the control URL, the test then fails and doesn't skip. */
const CONTROL_REQUIRED = (process.env.SMARTLDAP_CONTROL_REQUIRED ?? "") !== "";

type Person = { name: string; attributes: Record<string, string[]> };

test.skip(
  (process.env.LDAP_ATTRIBUTES ?? "") === "",
  "needs the people of attributes.ldif (LDAP_ATTRIBUTES)",
);

let admin: APIRequestContext;

test.beforeAll(async ({ playwright }) => {
  admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
});

test.afterAll(async () => {
  await admin.dispose();
});

async function lookUp(username: string): Promise<Person | null> {
  const response = await admin.get<{ person: Person | null }>(
    `${config.url}api/people/${encodeURIComponent(username)}.json`,
  );
  expect(response.status()).toBe(200);
  const { person } = await response.json();
  return person;
}

const search = async (query: Record<string, string>): Promise<string[]> =>
  searchPeople(admin, query);

test("a person has their name and attributes from the directory at the first sign-in", async ({
  page,
}) => {
  const rosa = {
    username: "ldaprosa",
    // eslint-disable-next-line sonarjs/no-hardcoded-credentials
    password: "ldaprosa",
    displayName: "Rosa Núñez 学生",
  };
  await loginViaUrl(page, rosa);
  const claims = await attributes(page.request);
  expect(claims).toMatchObject({
    sub: rosa.username,
    name: rosa.displayName,
    email: "rosa@example.edu",
  });
  expect(claims.employeeType).toHaveLength(2);
  expect(claims.employeeType).toEqual(
    expect.arrayContaining(["staff", "member"]),
  );
});

test("the attributes have the names of the mapping, and all their values", async () => {
  const person = await lookUp("ldaprosa");
  expect(person?.name).toBe("ldaprosa");
  expect(person?.attributes).toMatchObject({
    uid: ["ldaprosa"],
    username: ["ldaprosa"],
    "user.login.id": ["ldaprosa"],
    sn: ["Núñez"],
    "user.name.family": ["Núñez"],
    telephoneNumber: ["+1 555 0101", "+1 555 0102"],
    // employeeNumber in the directory. Only the portal's own account may read it
    badge: ["B-42"],
  });
  expect(person?.attributes).not.toHaveProperty("employeeNumber");
  expect(person?.attributes).not.toHaveProperty("description");
});

test("a person who isn't in the directory has only the portal's attributes", async () => {
  const student = await lookUp("student");
  expect(student?.attributes).toMatchObject({
    username: ["student"],
    givenName: ["Steven"],
  });
  expect(student?.attributes).not.toHaveProperty("employeeType");
  expect(await lookUp("ldapnobody")).toBeNull();
});

test("a local account's value counts, and the directory adds the rest", async () => {
  await importNamedAccount(admin, "ldapboth", "Beate", { cn: "Bea Both" });
  const person = await lookUp("ldapboth");
  expect(person?.attributes).toMatchObject({
    givenName: ["Beate"],
    mail: ["ldapboth@example.org"],
    // From the first and last name of the local account
    displayName: ["Beate ldapboth"],
    employeeType: ["staff"],
    telephoneNumber: ["+1 555 0103"],
  });
  // Beatrice is in the directory and Beate in the local account. Both have the same cn
  expect(await search({ givenName: "Beatrice" })).toEqual(["ldapboth"]);
  expect(await search({ givenName: "Beate" })).toEqual(["ldapboth"]);
  expect(await search({ cn: "Bea Both" })).toEqual(["ldapboth"]);
});

test("an Active Directory account is found by its sAMAccountName", async () => {
  const person = await lookUp("ALovell");
  expect(person?.attributes).toMatchObject({
    username: ["ALovell"],
    displayName: ["Lovell, Ada"],
    eduPersonPrincipalName: ["ada.lovell@ad.example.edu"],
    department: ["Mathematics"],
  });
  // The queryTemplate leaves the contact out, who is an Ada too
  expect(await search({ givenName: "Ada" })).toEqual(["ALovell"]);
  expect(await lookUp("AContact")).toBeNull();
});

test("a search finds people by each attribute of the mapping", async () => {
  expect(await search({ username: "ldapros*" })).toEqual(["ldaprosa"]);
  expect(await search({ cn: "Rosa Nunez" })).toEqual(["ldaprosa"]);
  expect(await search({ mail: "rosa@example.edu" })).toEqual(["ldaprosa"]);
  expect(await search({ givenName: "rosa" })).toEqual(["ldaprosa"]);
  expect(await search({ sn: "Núñez" })).toEqual(["ldaprosa"]);
  expect(await search({ sn: "Núñ*" })).toEqual(["ldaprosa"]);
  expect(await search({ givenName: "Rosa", sn: "Rosa" })).toEqual(["ldaprosa"]);
  // Without a * the whole value has to match
  expect(await search({ givenName: "Ros" })).toEqual([]);
});

test("a search with characters that mean something in an LDAP filter", async () => {
  const name = String.raw`O'Neil (Lab) \ North`;
  expect(await search({ sn: name })).toEqual(["ldapneil"]);
  expect(await search({ sn: "*(Lab)*" })).toEqual(["ldapneil"]);
  expect(await search({ sn: "O'Neil (Lab" })).toEqual([]);
  // A filter reads \65 as an e
  expect(await search({ username: String.raw`ldapn\65il` })).toEqual([]);
});

test("the Directory portlet and the portal's search show people of the directory", async ({
  page,
}) => {
  await loginViaUrl(page, config.users.student);
  const directory = await DirectoryPage.open(page);
  await directory.search("Rosa");
  await expect(directory.people).toHaveText(["Rosa Núñez 学生"]);
  await expect(
    directory
      .attribute("Email")
      .getByRole("link", { name: "rosa@example.edu" }),
  ).toBeVisible();

  const response = await page.request.get<{
    people: Record<string, string[]>[];
  }>(`${config.url}api/v5-0/portal/search?q=rosa&type=people`);
  expect(response.status()).toBe(200);
  const { people } = await response.json();
  expect(people.map(({ displayName }) => displayName)).toEqual([
    ["Rosa Núñez 学生"],
  ]);
});

test("a local user signs in without the directory, and has its attributes when it is back", async ({
  playwright,
}) => {
  test.skip(
    CONTROL === "" && !CONTROL_REQUIRED,
    "needs openldap/control.mjs (SLAPD_CONTROL_URL)",
  );
  test.setTimeout(60_000);
  await importNamedAccount(admin, "ldapboth", "Beate");

  /** Signs in anew, which empties the cache of this person. */
  async function attributesAtSignIn(): Promise<Record<string, unknown>> {
    const request = await playwright.request.newContext();
    try {
      await request.get<unknown>(
        `${config.url}Login?userName=ldapboth&password=student`,
      );
      const layout = await request.get<{ user: string }>(LAYOUT_JSON);
      const { user } = await layout.json();
      expect(user).toBe("ldapboth");
      return await attributes(request);
    } finally {
      await request.dispose();
    }
  }

  const control = async (action: "start" | "stop"): Promise<void> => {
    const response = await admin.post<unknown>(`${CONTROL}${action}`);
    expect(response.status(), action).toBe(204);
  };

  await control("stop");
  try {
    const away = await attributesAtSignIn();
    expect(away).toMatchObject({ email: "ldapboth@example.org" });
    expect(away).not.toHaveProperty("employeeType");
  } finally {
    await control("start");
  }
  // The portal asks a directory that it couldn't reach again after 10 seconds
  await expect(async () => {
    expect(await attributesAtSignIn()).toMatchObject({
      employeeType: ["staff"],
    });
  }).toPass({ intervals: [3000], timeout: 25_000 });
});
