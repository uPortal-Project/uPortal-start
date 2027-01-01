import { test, expect, APIRequestContext, APIResponse } from "@playwright/test";
import { config } from "../general-config";
import {
  Account,
  grantPortlet,
  importLocalAccount,
} from "../ux/utils/local-account-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../ux/utils/published-portlets";
import { portletContent } from "../ux/utils/ux-admin-utils";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/*
 * Who gets a portlet's content from a cache, and for how long. Needs the
 * portlet that deploy.sh next to this file puts into Tomcat. No other task
 * deploys it, so these specs are skipped without it, and fail without it when
 * CACHING_PORTLET=required, as on CI.
 */
const CONTROL = new URL("../caching-portlet/control.jsp", config.url).href;
const REQUIRED = process.env.CACHING_PORTLET === "required";

/** The preferences that CachingPortlet.java explains. */
type Settings = Partial<
  Record<"expiration" | "scope" | "etag" | "size" | "links", string>
>;

let admin: APIRequestContext;
let ann: APIRequestContext;
let ben: APIRequestContext;
let annsAccount: Account;
let bensAccount: Account;
let fname = "";

test.beforeEach(async ({ playwright }) => {
  admin = await playwright.request.newContext();
  const deployed = await admin.get<unknown>(CONTROL, {
    params: { key: "deployed" },
  });
  test.skip(
    deployed.status() === 404 && !REQUIRED,
    "needs tests/caching-portlet/deploy.sh",
  );
  expect(deployed.status(), "run tests/caching-portlet/deploy.sh").toBe(200);
  await loginViaApi(admin, config.users.admin);
  annsAccount = await importLocalAccount(admin, "e2e-caching", "Ann");
  bensAccount = await importLocalAccount(admin, "e2e-caching", "Ben");
  ann = await playwright.request.newContext();
  ben = await playwright.request.newContext();
  await loginViaApi(ann, annsAccount);
  await loginViaApi(ben, bensAccount);
});

test.afterEach(async () => {
  if (fname !== "") {
    await deletePortlet(admin, fname);
    fname = "";
    await ann.dispose();
    await ben.dispose();
  }
  await admin.dispose();
});

async function publish(settings: Settings): Promise<void> {
  fname = uniqueFname("caching");
  await publishPortlet(admin, {
    fname,
    title: `Title of ${fname}`,
    webapp: "/caching-portlet",
    portletName: "caching",
    preferences: { key: fname, ...settings },
  });
  await grantPortlet(admin, annsAccount.username, fname);
  await grantPortlet(admin, bensAccount.username, fname);
}

/** How often the portlet has run. */
async function runs(): Promise<number> {
  const response = await admin.get<unknown>(CONTROL, {
    params: { key: fname },
  });
  expect(response.status()).toBe(200);
  const count = await response.text();
  return Number(count.trim());
}

/** Gives the portlet new content, and so a new ETag. */
async function change(): Promise<void> {
  const response = await admin.get<unknown>(CONTROL, {
    params: { key: fname, change: "yes" },
  });
  expect(response.status()).toBe(200);
}

/** The page with the portlet alone. */
async function open(user: APIRequestContext): Promise<string> {
  const response = await user.get<unknown>(
    `${config.url}p/${fname}/max/render.uP`,
  );
  expect(response.status()).toBe(200);
  return response.text();
}

/** What the portlet says: the number of its run, and for whom it was. */
function content(html: string): string {
  return /Run \d+ for \S+/.exec(html)?.[0] ?? "no content";
}

/** An address in the page, of a link or of a form. */
function address(html: string, pattern: RegExp): string {
  const found = pattern.exec(html)?.[1] ?? "";
  expect(found).not.toBe("");
  return new URL(found.replaceAll("&amp;", "&"), config.url).href;
}

async function resourceUrl(user: APIRequestContext): Promise<string> {
  return address(await open(user), /href="([^"]+)">Resource</);
}

async function expectBody(
  response: APIResponse<unknown>,
  body: RegExp,
): Promise<void> {
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/plain");
  expect(await response.text()).toMatch(body);
}

test("private content is kept for its user alone", async () => {
  await publish({ expiration: "600" });

  expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
  expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
  expect(content(await open(ben))).toBe(`Run 2 for ${bensAccount.username}`);
  expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
  expect(await runs()).toBe(2);
});

test("public content is for all, and portlet.xml says for how long", async () => {
  await publish({ scope: "public" });

  expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
  expect(content(await open(ben))).toBe(`Run 1 for ${annsAccount.username}`);

  const first = await ben.get<unknown>(
    `${config.url}p/${fname}/max/resource.uP`,
  );
  await expectBody(first, /^Run 2 for \S+ {2}end$/);
  // The second request gets what the portal has kept
  const kept = await ben.get<unknown>(first.url());
  await expectBody(kept, /^Run 2 for \S+ {2}end$/);
  const age = /^public, ?max-age=(\d+)$/.exec(
    kept.headers()["cache-control"] ?? "",
  )?.[1];
  expect(Number(age)).toBeGreaterThan(500);
  expect(Number(age)).toBeLessThanOrEqual(600);
});

test("content with an expiration of 0 is never kept", async () => {
  await publish({ expiration: "0" });

  expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
  expect(content(await open(ann))).toBe(`Run 2 for ${annsAccount.username}`);

  // Although portlet.xml has an expiration for the portlet's other content
  const resource = await ann.get<unknown>(
    `${config.url}p/${fname}/max/resource.uP`,
  );
  await expectBody(resource, /^Run 3 for/);
  expect(resource.headers()["cache-control"] ?? "").not.toContain("max-age=6");
});

test("expired content is made again", async () => {
  await publish({ expiration: "1" });
  await open(ann);

  await expect(async () => {
    expect(content(await open(ann))).toBe(`Run 2 for ${annsAccount.username}`);
  }).toPass();
});

test("expired content stays while its ETag is current", async () => {
  await publish({ expiration: "1", etag: "yes" });
  await open(ann);

  // The portlet runs again, and says that the portal's content is still good
  await expect(async () => {
    expect(content(await open(ann))).toBe(`Run 1 for ${annsAccount.username}`);
    expect(await runs()).toBeGreaterThan(1);
  }).toPass();

  await change();
  await expect(async () => {
    expect(content(await open(ann))).toMatch(/^Run ([2-9]|\d{2,}) for /);
  }).toPass();
});

test("an action drops the kept content", async () => {
  await publish({ expiration: "600", links: "yes" });
  await open(ann);
  const page = await open(ann);
  expect(content(page)).toBe(`Run 1 for ${annsAccount.username}`);

  const answer = await ann.post<unknown>(
    address(page, /action="([^"]+)"[^>]*><button type="submit">Act</),
  );

  expect(content(await answer.text())).toBe(
    `Run 2 for ${annsAccount.username}`,
  );
  expect(content(await open(ann))).toBe(`Run 2 for ${annsAccount.username}`);
});

test("content over the size limit arrives whole, and isn't kept", async () => {
  // The limit is 100 KB (PortletCacheControlServiceImpl.cacheSizeThreshold)
  await publish({ expiration: "600", size: "300000" });

  for (const run of [1, 2]) {
    expect(await open(ann)).toMatch(
      new RegExp(`Run ${String(run)} for \\S+ x{300000} end<`),
    );
  }
});

test("a resource tells the browser how long to keep it", async () => {
  await publish({ expiration: "300", etag: "yes", links: "yes" });
  const url = await resourceUrl(ann);

  const first = await ann.get<unknown>(url);
  await expectBody(first, /^Run 2 for/);
  const headers = first.headers();
  expect(headers["cache-control"]).toMatch(/^private, ?max-age=300$/);
  expect(headers.etag).toBe('"version-0"');

  // A browser without a cache gets the content that the portal has kept
  await expectBody(await ann.get<unknown>(url), /^Run 2 for/);

  const again = await ann.get<unknown>(url, {
    headers: { "If-None-Match": '"version-0"' },
  });
  expect(again.status()).toBe(304);
  expect(again.headers().etag).toBe('"version-0"');
  expect(await again.text()).toBe("");
  expect(await runs()).toBe(2);
});

test("an expired resource is 304 until its content changes", async () => {
  await publish({ expiration: "1", etag: "yes", links: "yes" });
  const url = await resourceUrl(ann);
  const headers = { "If-None-Match": '"version-0"' };
  await expectBody(await ann.get<unknown>(url), /^Run 2 for/);

  // The portlet runs again, and says that the browser's content is still good
  await expect(async () => {
    const kept = await ann.get<unknown>(url, { headers });
    expect(kept.status()).toBe(304);
    expect(await runs()).toBeGreaterThan(2);
  }).toPass();

  await change();
  await expect(async () => {
    const changed = await ann.get<unknown>(url, { headers });
    await expectBody(changed, /^Run \d+ for/);
    expect(changed.headers().etag).toBe('"version-1"');
  }).toPass();
});

test("a browser takes a kept resource from its own cache", async ({ page }) => {
  await publish({ expiration: "600", links: "yes" });
  await loginViaUrl(page, annsAccount);
  await page.goto(`${config.url}p/${fname}/max/render.uP`);
  const portlet = portletContent(page, fname);
  await expect(portlet).toContainText("Run 1 for");
  const href = await portlet
    .getByRole("link", { name: "Resource" })
    .getAttribute("href");

  const received = await page.evaluate(async (url) => {
    const texts: string[] = [];
    for (let time = 0; time < 2; time++) {
      const response = await window.fetch(url);
      texts.push(await response.text());
    }
    const sizes = window.performance
      .getEntriesByName(new URL(url, document.baseURI).href)
      .filter((entry) => entry instanceof PerformanceResourceTiming)
      .map((entry) => entry.transferSize);
    return { texts, sizes };
  }, href ?? "");

  expect(received.texts[0]).toContain("Run 2 for");
  expect(received.texts[1]).toBe(received.texts[0]);
  // Nothing came over the network the second time
  expect(received.sizes).toEqual([expect.any(Number), 0]);
  expect(received.sizes[0]).toBeGreaterThan(0);
});
