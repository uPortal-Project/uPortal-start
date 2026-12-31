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
import { loginViaApi } from "../ux/utils/ux-general-utils";
import { readFixtures } from "./openldap/fixtures.mjs";
import { logSince, logSize } from "./openldap/portal-log.mjs";
import { attributes } from "./people";

/*
 * An encrypted connection to an LDAP directory, with ldaps:// or StartTLS. slapd refuses each
 * password on a connection that isn't encrypted. With a certificate that the portal trusts, a person
 * signs in and has their attributes and the tab of their SmartLDAP group. With a wrong one the portal sends nothing, and
 * its log says what is wrong with it.
 *
 * Needs SECURE_LDAP=1, openldap/control.mjs (SLAPD_CONTROL_URL) and a portal that configure.sh set up
 * with LDAP_TRUST, and with an ldaps:// address or LDAP_STARTTLS. docs/authentication.md has the
 * commands.
 */
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.SLAPD_CONTROL_URL ?? "";
const PERSON = "ldapfaculty"; // Also the password

test.skip(
  (process.env.SECURE_LDAP ?? "") === "",
  "needs slapd with certificates (SECURE_LDAP)",
);

test.beforeAll(async ({ playwright }) => {
  const admin = await playwright.request.newContext();
  await certificate(admin, "good");
  await loginViaApi(admin, config.users.admin);
  for (const { name, xml } of await readFixtures()) {
    await importXml(admin, name, xml);
  }
  await admin.dispose();
});

test.afterAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await certificate(request, "good");
  await request.dispose();
});

async function certificate(
  request: APIRequestContext,
  name: string,
): Promise<void> {
  const response = await request.post<unknown>(`${CONTROL}certificate/${name}`);
  expect(response.status(), `certificate: ${name}`).toBe(204);
}

/** Tries to sign in, and returns the user of the session. */
async function userAfterSignIn(request: APIRequestContext): Promise<string> {
  const response = await request.get<unknown>(
    `${config.url}Login?userName=${PERSON}&password=${PERSON}`,
  );
  expect(response.status()).toBe(200);
  const layout = await request.get<{ user: string }>(LAYOUT_JSON);
  const { user } = await layout.json();
  return user;
}

test("a person signs in and has their attributes and tab with a trusted certificate", async ({
  playwright,
}) => {
  // The portal asks a directory that it couldn't reach again after 10 seconds
  await expect(async () => {
    const request = await playwright.request.newContext();
    try {
      expect(await userAfterSignIn(request)).toBe(PERSON);
      expect(await attributes(request)).toMatchObject({
        name: "Fran Faculty",
        employeeType: ["faculty"],
      });
      const tabs = await layoutTabs(request);
      expect(tabs.map((tab) => tab.name)).toContain("SmartChem");
    } finally {
      await request.dispose();
    }
  }).toPass({ intervals: [3000], timeout: 25_000 });
});

for (const { name, reason } of [
  { name: "unknown", reason: "unable to find valid certification path" },
  {
    name: "wrong-host",
    reason: "No subject alternative DNS name matching localhost found",
  },
  { name: "expired", reason: "CertificateExpiredException: NotAfter" },
]) {
  test(`the portal refuses a certificate: ${name}`, async ({ request }) => {
    await certificate(request, name);
    const start = await logSize();
    expect(await userAfterSignIn(request)).toBe("guest");
    await expect
      .poll(async () => logSince(start), "the reason in portal.log")
      .toContain(reason);
  });
}
