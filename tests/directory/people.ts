import {
  expect,
  APIRequestContext,
  PlaywrightWorkerArgs,
} from "@playwright/test";
import { config } from "../general-config";
import { layoutTabs } from "../ux/utils/layout-api";
import { importXml } from "../ux/utils/local-account-utils";
import { loginViaApi } from "../ux/utils/ux-general-utils";

/* The people of the test directories and of the CAS server, for the specs. */

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };
declare const Buffer: { from(text: string, encoding: "base64url"): object };

/** Where directory.mjs takes commands. */
export const CONTROL = process.env.DIRECTORY_CONTROL_URL ?? "";
/** The tab of the group "Test Chemists". */
export const TAB = "Chemistry";

export type Claims = Record<string, unknown>;

const CLAIMS = [
  "sub",
  "name",
  "email",
  "badge",
  "eduPersonAffiliation",
  "employeeType",
];

/** The signed-in person's attributes, as the portal gives them to an application. */
export async function attributes(request: APIRequestContext): Promise<Claims> {
  const response = await request.get<unknown>(
    `${config.url}api/v5-1/userinfo?claims=${CLAIMS.join(",")}`,
  );
  expect(response.status()).toBe(200);
  const token = await response.text();
  const json = Buffer.from(token.split(".")[1], "base64url");
  const all = JSON.parse(String(json)) as Claims;
  return Object.fromEntries(
    Object.entries(all).filter(([claim]) => CLAIMS.includes(claim)),
  );
}

/** The user names of the people with one of these values. A * stands for any text. */
export async function searchPeople(
  request: APIRequestContext,
  query: Record<string, string>,
): Promise<string[]> {
  const parameters = new URLSearchParams(query);
  for (const attribute of Object.keys(query)) {
    parameters.append("searchTerms[]", attribute);
  }
  const response = await request.get<{ people: { name: string }[] }>(
    `${config.url}api/people.json?${parameters.toString()}`,
  );
  expect(response.status()).toBe(200);
  const { people } = await response.json();
  return people.map(({ name }) => name);
}

/** At CAS, not with the portal's own login, which would leave CAS out. */
export async function signIn(
  request: APIRequestContext,
  username: string,
): Promise<void> {
  const service = encodeURIComponent(`${config.url}Login`);
  const address = `${config.casUrl}login?service=${service}`;
  const form = await request.get<unknown>(address);
  const page = await form.text();
  const execution = /name="execution" value="([^"]+)"/.exec(page)?.[1] ?? "";
  const response = await request.post<unknown>(address, {
    form: { username, password: username, execution, _eventId: "submit" },
  });
  expect(response.status()).toBe(200);
  expect(response.url()).toContain(config.url);
}

export async function tabNames(request: APIRequestContext): Promise<string[]> {
  const tabs = await layoutTabs(request);
  return tabs.map(({ name }) => name);
}

/** Import the group and the tab of data/. */
export async function importData(
  playwright: PlaywrightWorkerArgs["playwright"],
): Promise<void> {
  const admin = await playwright.request.newContext();
  await loginViaApi(admin, config.users.admin);
  const response = await admin.get<{ name: string; xml: string }[]>(
    `${CONTROL}data`,
  );
  for (const { name, xml } of await response.json()) {
    await importXml(admin, name, xml);
  }
  await admin.dispose();
}
