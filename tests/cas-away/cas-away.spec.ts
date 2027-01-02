import {
  test,
  expect,
  APIRequestContext,
  Page,
  Response,
} from "@playwright/test";
import { config } from "../general-config";
import { expectSignedOut, submitLoginForm } from "../ux/utils/ux-general-utils";

/*
 * People sign in at CAS, and then the portal can't check their tickets there.
 * They get an error page, stay signed out, and get in once CAS answers again.
 *
 * Needs a portal with -PauthMode=cas that configure.sh has pointed at
 * cas-validation.mjs, and CAS_VALIDATION_CONTROL_URL=http://127.0.0.1:8092/.
 */
// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

const CONTROL = process.env.CAS_VALIDATION_CONTROL_URL ?? "";
const LOGIN = `${config.url}Login`;
const CAS_LOGIN = `${config.casUrl}login?service=${encodeURIComponent(LOGIN)}`;
const user = config.users.student;

test.skip(CONTROL === "", "needs cas-validation.mjs");

async function ticketChecks(
  request: APIRequestContext,
  mode: "pass" | "hang" | "error" | "nonsense" | "refuse",
): Promise<void> {
  const response = await request.post<unknown>(`${CONTROL}${mode}`);
  expect(response.status(), `ticket checks: ${mode}`).toBe(204);
}

async function waiting(request: APIRequestContext): Promise<string> {
  const response = await request.get<unknown>(`${CONTROL}waiting`);
  return response.text();
}

/** Sends CAS's login form. The answer is the portal's, to the ticket from CAS. */
async function signIn(page: Page): Promise<{
  response: Response;
  seconds: number;
}> {
  const answer = page.waitForResponse((response) =>
    response.url().startsWith(`${LOGIN}?ticket=`),
  );
  const start = Date.now();
  await submitLoginForm(page, user.username, user.password);
  const response = await answer;
  return { response, seconds: (Date.now() - start) / 1000 };
}

test.afterEach(async ({ request }) => {
  await ticketChecks(request, "pass");
});

for (const { mode, status } of [
  { mode: "hang", status: 500 },
  { mode: "error", status: 500 },
  { mode: "nonsense", status: 403 },
  { mode: "refuse", status: 500 },
] as const) {
  test(`a sign-in while CAS can't check the ticket: ${mode}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    await ticketChecks(request, mode);
    await page.goto(CAS_LOGIN);
    const { response, seconds } = await signIn(page);
    expect(response.status()).toBe(status);
    // The portal waits 10 seconds for an answer, and not at all for the others
    expect(seconds).toBeLessThan(mode === "hang" ? 25 : 8);
    const body = await response.text();
    expect(body).not.toMatch(/Exception|\bat [\w$.]+\(/);

    await page.goto(config.url);
    await expectSignedOut(page);

    // CAS still knows the person, so the next try needs no password
    await ticketChecks(request, "pass");
    await page.goto(CAS_LOGIN);
    await expect(page.locator("div.user-name")).toHaveText(
      `You are signed in as ${user.displayName}`,
    );
  });
}

test("a guest gets the front page while ten people wait for CAS", async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const people = await Promise.all(
    Array.from({ length: 10 }, async () => {
      const context = await browser.newContext();
      return context.newPage();
    }),
  );
  // All forms are open first, so that nobody's 10 seconds are over before the last one waits
  await Promise.all(people.map(async (person) => person.goto(CAS_LOGIN)));
  await ticketChecks(request, "hang");
  const signIns = Promise.all(people.map(async (person) => signIn(person)));
  await expect.poll(async () => waiting(request), { timeout: 9000 }).toBe("10");

  const start = Date.now();
  const response = await page.goto(config.url, {
    waitUntil: "domcontentloaded",
  });
  expect((Date.now() - start) / 1000).toBeLessThan(5);
  expect(response?.status()).toBe(200);
  expect(await waiting(request), "they still wait").toBe("10");
  await expectSignedOut(page);

  for (const { response: answer, seconds } of await signIns) {
    expect(answer.status()).toBe(500);
    expect(seconds).toBeLessThan(25);
  }
  await Promise.all(people.map(async (person) => person.context().close()));
});
