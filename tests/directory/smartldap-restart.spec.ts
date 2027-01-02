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
import { PortletAdministrationPage } from "../ux/admin/pages/portlet-administration.page";
import { LAYOUT_JSON } from "../ux/utils/layout-api";
import {
  deletePortlet,
  publishPortlet,
  TEXT_PORTLET,
} from "../ux/utils/published-portlets";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";

/*
 * A portal that starts while the directory is away doesn't know the SmartLDAP groups. An
 * administrator saves a portlet of such a group then, and the group still has it afterwards. (A
 * portal that has read the groups once keeps them while the directory is away.)
 *
 * SMARTLDAP_RESTART=before publishes the portlet. Then Tomcat and slapd stop, only Tomcat starts, and
 * SMARTLDAP_RESTART=after has the test. It needs openldap/control.mjs (SLAPD_CONTROL_URL).
 */
declare const process: { env: Record<string, string | undefined> };

const RESTART = process.env.SMARTLDAP_RESTART ?? "";
const CONTROL = process.env.SLAPD_CONTROL_URL ?? "";
const CHEMISTS = "cn=chemists,ou=groups,dc=example,dc=edu";
const FNAME = "e2e-ldap-restart";

test.describe.configure({ timeout: 120_000 });

/** Who is signed in, and the status of the portlet's content for them. */
async function portletStatus(
  request: APIRequestContext,
  person: string,
): Promise<string> {
  await request.get<unknown>(`${config.url}Logout`);
  await request.get<unknown>(
    `${config.url}Login?userName=${person}&password=${person}`,
  );
  const layout = await request.get<{ user: string }>(LAYOUT_JSON);
  const { user } = await layout.json();
  const response = await request.get<unknown>(
    `${config.url}api/v4-3/portlet/${FNAME}.html`,
  );
  return `${user}: ${response.status()}`;
}

async function expectOnlyMembersGet(request: APIRequestContext): Promise<void> {
  // The portal asks for the groups again 10 seconds after a failure
  await expect
    .poll(async () => portletStatus(request, "ldapfaculty"), {
      timeout: 45_000,
    })
    .toBe("ldapfaculty: 200");
  expect(await portletStatus(request, "ldapstaff")).toBe("ldapstaff: 403");
}

test("publish a portlet for a SmartLDAP group", async ({ request }) => {
  test.skip(RESTART !== "before", "needs SMARTLDAP_RESTART=before");
  await loginViaApi(request, config.users.admin);
  await publishPortlet(request, {
    ...TEXT_PORTLET,
    fname: FNAME,
    title: FNAME,
    group: CHEMISTS,
  });
  await expectOnlyMembersGet(request);
});

test("a portlet that is saved while the portal doesn't know its group stays with the group", async ({
  page,
  request,
}) => {
  test.skip(RESTART !== "after", "needs SMARTLDAP_RESTART=after");
  await loginViaUrl(page, config.users.admin);
  const portlets = await PortletAdministrationPage.open(page);
  await portlets.edit(FNAME);
  await expect(portlets.field("Portlet Description")).toBeVisible();
  await expect(portlets.text(CHEMISTS), "the group is unknown").toHaveCount(0);
  await portlets.field("Portlet Description").fill("Saved meanwhile");
  await portlets.save();
  await expect(portlets.success).toBeVisible();

  const started = await request.post<unknown>(`${CONTROL}start`);
  expect(started.status()).toBe(204);
  await expectOnlyMembersGet(request);
  await loginViaApi(request, config.users.admin);
  await deletePortlet(request, FNAME);
});
