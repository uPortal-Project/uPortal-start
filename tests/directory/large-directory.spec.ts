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
import { GroupsAdministrationPage } from "../ux/admin/pages/groups-administration.page";
import { DirectoryPage } from "../ux/portlets/directory.page";
import { LAYOUT_JSON } from "../ux/utils/layout-api";
import {
  deletePortlet,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../ux/utils/published-portlets";
import {
  clickToNavigate,
  portletContent,
  selectEntityBySearch,
} from "../ux/utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";
import { searchPeople } from "./people";

/*
 * SmartLDAP and the search for people with 50,000 people and 2,102 groups. openldap/large-ldif.mjs says who is in which group.
 * The portal reads the directory with an account that has the limits of docs/UPGRADING-6.0.md.
 *
 * Needs LARGE_DIRECTORY=1 and a portal that configure.sh pointed at that directory, with
 * LDAP_ATTRIBUTES=1.
 * docs/authentication.md has the commands.
 */
declare const process: { env: Record<string, string | undefined> };

test.skip(
  (process.env.LARGE_DIRECTORY ?? "") === "",
  "needs the directory of large-ldif.mjs (LARGE_DIRECTORY)",
);
test.describe.configure({ timeout: 120_000 });

const dn = (group: string): string => `cn=${group},ou=groups,dc=example,dc=edu`;

/** Signs a person in and returns the milliseconds until their layout was there. */
async function signIn(
  request: APIRequestContext,
  person: string,
): Promise<number> {
  const start = Date.now();
  await request.get<unknown>(
    `${config.url}Login?userName=${person}&password=${person}`,
  );
  const layout = await request.get<{ user: string }>(LAYOUT_JSON);
  const { user } = await layout.json();
  expect(user).toBe(person);
  return Date.now() - start;
}

/** The status of each portlet's content for the person of the session. */
async function statuses(
  request: APIRequestContext,
  portlets: Record<string, string>,
): Promise<Record<string, number>> {
  const found: Record<string, number> = {};
  for (const [group, fname] of Object.entries(portlets)) {
    const response = await request.get<unknown>(
      `${config.url}api/v4-3/portlet/${fname}.html`,
    );
    found[group] = response.status();
  }
  return found;
}

test.describe("portlets for groups", () => {
  let admin: APIRequestContext;
  let portlets: Record<string, string>;

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    portlets = {};
    await loginViaApi(admin, config.users.admin);
  });

  test.afterEach(async () => {
    for (const fname of Object.values(portlets)) {
      await deletePortlet(admin, fname);
    }
    await admin.dispose();
  });

  async function publishFor(group: string): Promise<void> {
    const fname = uniqueFname(`large-${group}`);
    await publishPortlet(admin, {
      ...TEXT_PORTLET,
      fname,
      title: fname,
      group: dn(group),
    });
    portlets[group] = fname;
  }

  test("groups of 40,000, of 50 and of other groups give a portlet to their members only", async ({
    playwright,
  }) => {
    for (const group of ["students", "course7", "department0"]) {
      await publishFor(group);
    }
    for (const [person, expected] of Object.entries({
      // course7 is in department0
      person140: { students: 200, course7: 200, department0: 200 },
      // In course0, which is in department0 too
      person0: { students: 200, course7: 403, department0: 200 },
      person39999: { students: 200, course7: 403, department0: 403 },
      person40000: { students: 403, course7: 403, department0: 403 },
    })) {
      const request = await playwright.request.newContext();
      await signIn(request, person);
      expect(await statuses(request, portlets), person).toEqual(expected);
      await request.dispose();
    }
  });

  test("200 people sign in, 20 at a time, and have their groups", async ({
    playwright,
  }) => {
    await publishFor("students");
    const waiting = Array.from({ length: 200 }, (_, index) => index * 249);
    const times: number[] = [];
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        for (
          let person = waiting.pop();
          person !== undefined;
          person = waiting.pop()
        ) {
          const request = await playwright.request.newContext();
          times.push(await signIn(request, `person${person}`));
          expect(await statuses(request, portlets), `person${person}`).toEqual({
            students: person < 40_000 ? 200 : 403,
          });
          await request.dispose();
        }
      }),
    );
    expect(times).toHaveLength(200);
    // About 3 s was seen with 30 at a time
    expect(Math.max(...times), "the longest sign-in").toBeLessThan(15_000);
  });
});

test("a search among 50,000 people finds one, some or as many as the portal shows", async ({
  request,
}) => {
  await loginViaApi(request, config.users.admin);
  expect(
    await searchPeople(request, { mail: "person123@example.edu" }),
  ).toEqual(["person123"]);
  const some = await searchPeople(request, { sn: "Person4999*" });
  expect(some).toHaveLength(11);
  expect(some).toEqual(
    expect.arrayContaining(["person4999", "person49990", "person49999"]),
  );
  // Everybody. PersonLookup.maxResults is 25
  expect(await searchPeople(request, { givenName: "Pat" })).toHaveLength(25);
});

test("the Directory portlet says if more people match", async ({ page }) => {
  await loginViaUrl(page, config.users.admin);
  const directory = await DirectoryPage.open(page);
  await directory.search("Person4999*");
  await expect(directory.people).toHaveCount(11);
  await expect(directory.more).toHaveCount(0);
  await directory.search("Pat");
  await expect(directory.people).toHaveCount(25);
  await expect(directory.more).toBeVisible();
});

test("an administrator finds the group of 40,000 and opens its page, without the list of members", async ({
  page,
}) => {
  await loginViaUrl(page, config.users.admin);
  const groups = await GroupsAdministrationPage.open(page);
  await groups.pickGroup();
  const content = portletContent(page, "groupsmanager");
  await selectEntityBySearch(content, "students", dn("students"));
  await clickToNavigate(
    page,
    content.getByRole("button", { name: "Next", exact: true }),
  );
  await expect(
    content.getByRole("heading", { name: dn("students") }),
  ).toBeVisible();
  // As displayPersonMembers is off
  await expect(content).toContainText("No Members");
});
