import { test, expect, APIRequestContext, APIResponse } from "@playwright/test";
import { config } from "../general-config";
import { loginViaApi, sessionCsrfHeaders } from "../ux/utils/ux-general-utils";

/*
 * The security filters of uPortal's web.xml, as the shipped settings leave
 * them: no other origin may use the portal, every answer has the headers that
 * protect it in a browser, a page needs a session, and a page has one address.
 * Each group asks for different kinds of answers, because each filter has a
 * mapping of its own. The unit tests in uPortal cover the other settings.
 */

const { origin: PORTAL, pathname: CONTEXT } = new URL(config.url);
const OTHER_SITE = "https://other.example.org";
const PAGE = `${CONTEXT}f/welcome/normal/render.uP`;

const REST = `${config.url}api/v5-1/userinfo`;
const STATIC_FILE = `${config.url}favicon.ico`;
const MISSING = `${config.url}e2e-no-such-page`;

/* An answer of each kind, for a client without a session, and its status */
const ANSWERS: Record<string, { url: string; status: number }> = {
  "a page": { url: `${PORTAL}${PAGE}`, status: 302 },
  "a REST call": { url: REST, status: 200 },
  "a static file": { url: STATIC_FILE, status: 200 },
  "an error page": { url: MISSING, status: 404 },
};

async function get(
  request: APIRequestContext,
  url: string,
  headers: Record<string, string> = {},
): Promise<APIResponse<unknown>> {
  return request.get<unknown>(url, { headers, maxRedirects: 0 });
}

function corsHeaders(response: APIResponse<unknown>): string[] {
  return Object.keys(response.headers()).filter((name) =>
    name.startsWith("access-control-"),
  );
}

/* What the CORS filter answers itself, so that nothing behind it runs */
const REFUSED = { status: 403, body: "", cors: [], cookie: undefined };

async function answerOf(response: APIResponse<unknown>): Promise<unknown> {
  return {
    status: response.status(),
    body: await response.text(),
    cors: corsHeaders(response),
    cookie: response.headers()["set-cookie"],
  };
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-xss-protection": "1; mode=block",
};

const toSignIn = (page: string): string =>
  `${CONTEXT}Login?refUrl=${encodeURIComponent(page)}`;

test.describe("Security headers", () => {
  for (const [name, { url, status }] of Object.entries(ANSWERS)) {
    test(`are on ${name}`, async ({ request }) => {
      const response = await get(request, url);
      expect(response.status()).toBe(status);
      expect(response.headers()).toMatchObject(SECURITY_HEADERS);
      expect(corsHeaders(response)).toEqual([]);
    });
  }

  test("are on the page of a user", async ({ request }) => {
    await loginViaApi(request, config.users.student);
    const response = await request.get<unknown>(config.url);
    expect(response.status()).toBe(200);
    expect(response.headers()).toMatchObject(SECURITY_HEADERS);
  });

  test("are on the answer to a request without the CSRF token", async ({
    request,
  }) => {
    await loginViaApi(request, config.users.student);
    const response = await request.post<unknown>(`${config.url}api/layout`);
    expect(response.status()).toBe(403);
    expect(response.headers()).toMatchObject(SECURITY_HEADERS);
  });
});

test.describe("Another origin", () => {
  for (const [name, { url }] of Object.entries(ANSWERS)) {
    // A page isn't redirected to the sign-in: this is checked before the session
    test(`gets no answer to a request for ${name}`, async ({ request }) => {
      const response = await get(request, url, { Origin: OTHER_SITE });
      expect(await answerOf(response)).toEqual(REFUSED);
    });
  }

  test("cannot read what a user may read", async ({ request }) => {
    await loginViaApi(request, config.users.student);
    const response = await get(request, REST, { Origin: OTHER_SITE });
    expect(await answerOf(response)).toEqual(REFUSED);
  });

  // Without the token the CSRF check would answer with an error page, but the
  // origin is checked first
  test("cannot send a form, with or without the CSRF token", async ({
    request,
  }) => {
    await loginViaApi(request, config.users.student);
    const token = await sessionCsrfHeaders(request);
    for (const headers of [{}, token]) {
      const response = await request.post<unknown>(`${config.url}api/layout`, {
        form: { action: "removeByFName", fname: "e2e-none" },
        headers: { ...headers, Origin: OTHER_SITE },
      });
      expect(await answerOf(response)).toEqual(REFUSED);
    }
  });

  test("gets no permission from a preflight", async ({ request }) => {
    const response = await request.fetch<unknown>(REST, {
      method: "OPTIONS",
      headers: {
        Origin: OTHER_SITE,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
      },
    });
    expect(await answerOf(response)).toEqual(REFUSED);
  });

  for (const origin of [
    "null",
    "not-an-origin",
    `${PORTAL}.example.org`,
    `${PORTAL}%0d%0aX-Other:x`,
  ]) {
    test(`is refused as "${origin}"`, async ({ request }) => {
      const response = await get(request, REST, { Origin: origin });
      expect(await answerOf(response)).toEqual(REFUSED);
    });
  }
});

test("a form of the portal itself passes the check of the origin", async ({
  request,
}) => {
  await loginViaApi(request, config.users.student);
  const response = await request.post<unknown>(`${config.url}api/layout`, {
    form: { action: "removeByFName", fname: "e2e-none" },
    headers: { ...(await sessionCsrfHeaders(request)), Origin: PORTAL },
  });
  expect(response.status()).not.toBe(403);
  expect(corsHeaders(response)).toEqual([]);
});

test.describe("A client without a session", () => {
  test("is sent to the sign-in, which knows the page", async ({ request }) => {
    const response = await get(request, `${PORTAL}${PAGE}?pP_a=1&pP_b=x%26y`);
    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe(
      toSignIn(`${PAGE}?pP_a=1&pP_b=x%26y`),
    );
    expect(response.headers()["set-cookie"]).toBeUndefined();
  });

  test("is sent there too if its session is unknown", async ({ request }) => {
    const response = await get(request, `${PORTAL}${PAGE}`, {
      Cookie: `${config.sessionCookie}=0123456789ABCDEF0123456789ABCDEF`,
    });
    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe(toSignIn(PAGE));
  });

  test("is not sent there by the REST API or a file", async ({ request }) => {
    for (const url of [REST, STATIC_FILE]) {
      const response = await get(request, url);
      expect(response.status(), url).toBe(200);
      expect(response.headers()["location"], url).toBeUndefined();
    }
  });
});

test.describe("A user who asks for a page by another address", () => {
  test("is sent to its own address in one step", async ({ request }) => {
    await loginViaApi(request, config.users.student);
    const first = await get(request, `${config.url}f`);
    expect(first.status()).toBe(302);
    const target = first.headers()["location"] ?? "";
    expect(target).toMatch(new RegExp(`^${CONTEXT}f/[^/]+/normal/render\\.uP`));

    const page = await get(request, `${PORTAL}${target}`);
    expect(page.status()).toBe(200);
  });

  test("is not redirected with a form", async ({ request }) => {
    await loginViaApi(request, config.users.student);
    const response = await request.post<unknown>(`${config.url}f`, {
      headers: await sessionCsrfHeaders(request),
      maxRedirects: 0,
    });
    expect(response.headers()["location"]).toBeUndefined();
    expect(response.status()).toBe(200);
  });
});
