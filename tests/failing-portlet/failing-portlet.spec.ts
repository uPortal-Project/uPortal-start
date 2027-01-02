import {
  test,
  expect,
  APIRequestContext,
  Browser,
  Locator,
  Page,
} from "@playwright/test";
import { config } from "../general-config";
import {
  Account,
  grantPortlet,
  importLocalAccount,
} from "../ux/utils/local-account-utils";
import { layoutAction, layoutTabs } from "../ux/utils/layout-api";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../ux/utils/published-portlets";
import { portletContent } from "../ux/utils/ux-admin-utils";
import {
  loginViaApi,
  loginViaUrl,
  waitForPortalRequestsToSettle,
} from "../ux/utils/ux-general-utils";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/*
 * What a page does with portlets that are slow, fail or get stuck: only their
 * own place shows it. Needs the portlet that deploy.sh next to this file puts
 * into Tomcat. No other task deploys it, so these specs are skipped without it,
 * and fail without it when FAILING_PORTLET=required, as on CI.
 */
const CONTROL = new URL("../failing-portlet/control.jsp", config.url).href;
const REQUIRED = process.env.FAILING_PORTLET === "required";

/** Milliseconds the portal waits for the portlets of these specs. */
const TIMEOUT = 1000;

/** What a user sees in the place of a portlet that failed. */
const ERROR = "An error occurred loading this content";

type Kind = "render" | "action" | "event" | "resource";
type Behavior = "fine" | "throw" | "error" | "slow" | "stuck";

let admin: APIRequestContext;
let user: Account;
let failing = "";
let neighbor = "";

/** Says what a portlet does from now on. Returns how many requests wait in it. */
async function control(
  fname: string,
  settings: Partial<Record<Kind, Behavior>> & { release?: "yes" } = {},
): Promise<number> {
  const response = await admin.get<unknown>(CONTROL, {
    params: { key: fname, ...settings },
  });
  expect(response.status()).toBe(200);
  const waiting = await response.text();
  return Number(waiting.trim());
}

async function publish(prefix: string): Promise<string> {
  const fname = uniqueFname(prefix);
  await publishPortlet(admin, {
    fname,
    title: `Title of ${fname}`,
    webapp: "/failing-portlet",
    portletName: "failing",
    preferences: { key: fname },
    timeout: TIMEOUT,
  });
  await grantPortlet(admin, user.username, fname);
  return fname;
}

test.beforeEach(async ({ playwright, page }) => {
  admin = await playwright.request.newContext();
  const deployed = await admin.get<unknown>(CONTROL, {
    params: { key: "deployed" },
  });
  test.skip(
    deployed.status() === 404 && !REQUIRED,
    "needs tests/failing-portlet/deploy.sh",
  );
  expect(deployed.status(), "run tests/failing-portlet/deploy.sh").toBe(200);
  await loginViaApi(admin, config.users.admin);
  user = await importLocalAccount(admin, "e2e-failing", "Fern");
  failing = await publish("failing");
  neighbor = await publish("neighbor");

  await loginViaUrl(page, user);
  // The portal gives a portlet 20 times its timeout until it has run some times
  for (let run = 0; run < 6; run++) {
    await page.request.get<unknown>(`${config.url}p/${neighbor}/max/render.uP`);
  }
  const tabs = await layoutTabs(page.request);
  for (const fname of [failing, neighbor]) {
    await layoutAction(page, {
      action: "addPortlet",
      fname,
      position: "1",
      elementID: tabs[0]?.id ?? "",
    });
  }
});

test.afterEach(async () => {
  if (failing !== "") {
    for (const fname of [failing, neighbor]) {
      await control(fname, { release: "yes" });
      await deletePortlet(admin, fname);
    }
  }
  failing = "";
  await admin.dispose();
});

/** The portlet's content. The error portlet has a box of the same class in it. */
function place(page: Page, fname: string): Locator {
  return portletContent(page, fname).first();
}

async function openHome(page: Page): Promise<void> {
  await waitForPortalRequestsToSettle(page);
  await page.goto(config.url);
}

async function expectOnlyFailingFails(page: Page): Promise<void> {
  await expect(place(page, failing)).toContainText(ERROR);
  await expect(place(page, neighbor)).toContainText(`Content of ${neighbor}`);
}

test("a slow portlet leaves the page to the others, and comes back", async ({
  page,
}) => {
  await control(failing, { render: "slow" });

  // It would wait for ever, so the page comes only because the portal gives up
  await openHome(page);
  await expectOnlyFailingFails(page);
  await expect.poll(() => control(failing)).toBe(0);

  await control(failing, { render: "fine" });
  await expect(async () => {
    await openHome(page);
    await expect(place(page, failing)).toContainText(`Content of ${failing}`);
  }).toPass();
});

test("a stuck portlet holds up neither its user nor others", async ({
  page,
  browser,
}) => {
  await control(failing, { render: "stuck" });

  await openHome(page);
  await expectOnlyFailingFails(page);
  // The portal has interrupted it, and it went on
  expect(await control(failing)).toBe(1);

  await withUser(browser, config.users.student, async (other) => {
    await openHome(other);
    await expect(other.locator("#portalPageBody")).toBeVisible();
  });

  await control(failing, { render: "fine", release: "yes" });
  await expect(async () => {
    await openHome(page);
    await expect(place(page, failing)).toContainText(`Content of ${failing}`);
  }).toPass();
});

for (const behavior of ["throw", "error"] as const) {
  test(`a portlet that fails to render (${behavior}) loses only its own place`, async ({
    page,
  }) => {
    await control(failing, { render: behavior });

    await openHome(page);

    await expectOnlyFailingFails(page);
    await expect(place(page, failing)).not.toContainText("on purpose");
  });
}

test("an administrator sees the cause, and can try again", async ({ page }) => {
  await loginViaUrl(page, config.users.admin);
  await control(failing, { render: "throw" });

  await page.goto(`${config.url}p/${failing}/max/render.uP`);
  const portlet = place(page, failing);
  await expect(portlet).toContainText("Thrown on purpose in render");
  await expect(portlet.locator(".stacktrace")).toContainText(
    "failing.FailingPortlet.doView",
  );

  await control(failing, { render: "fine" });
  await waitForPortalRequestsToSettle(page);
  await portlet.getByRole("link", { name: "Retry" }).click();
  await expect(portlet).toContainText(`Content of ${failing}`);
});

test("a minimized portlet that fails shows only its title", async ({
  page,
}) => {
  await openHome(page);
  const wrapper = page.locator(`.up-portlet-wrapper.${failing}`);
  const minimize = await wrapper
    .locator("a.minimize, .minimize a")
    .getAttribute("href");
  await control(failing, { render: "throw" });

  await waitForPortalRequestsToSettle(page);
  await page.goto(new URL(minimize ?? "", page.url()).href);

  await expect(wrapper).toContainText(`Title of ${failing}`);
  await expect(place(page, neighbor)).toContainText(`Content of ${neighbor}`);
  await expect(page.getByText(ERROR)).toHaveCount(0);
});

test("a failed action shows once, and only in its portlet", async ({
  page,
}) => {
  await control(failing, { action: "throw" });
  await openHome(page);

  await place(page, failing).getByRole("button", { name: "Act" }).click();
  await expectOnlyFailingFails(page);

  await openHome(page);
  await expect(place(page, failing)).toContainText(`Content of ${failing}`);
});

test("a reset brings a failed portlet back", async ({ page }) => {
  await control(failing, { render: "throw" });
  await openHome(page);
  await expect(place(page, failing)).toContainText(ERROR);

  await control(failing, { render: "fine" });
  await waitForPortalRequestsToSettle(page);
  await place(page, failing).getByText("Try Again").click();

  await expect(place(page, failing)).toContainText(`Content of ${failing}`);
});

test("a resource that fails or is slow is 503", async ({ page }) => {
  await openHome(page);
  const href = await place(page, failing)
    .getByRole("link", { name: "Resource" })
    .getAttribute("href");
  const url = new URL(href ?? "", page.url()).href;
  const answer = await page.request.get<unknown>(url);
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toBe(`Resource of ${failing}`);

  for (const behavior of ["throw", "slow"] as const) {
    await control(failing, { resource: behavior });
    const failed = await page.request.get<unknown>(url);
    expect(failed.status(), behavior).toBe(503);
    expect(await failed.text(), behavior).not.toContain("on purpose");
  }
});

test("a receiver that fails doesn't keep an event from the others", async ({
  page,
}) => {
  await control(failing, { event: "throw" });
  await openHome(page);

  await place(page, neighbor).getByRole("button", { name: "Act" }).click();

  await expect(place(page, neighbor)).toContainText(
    `Received: from ${neighbor}`,
  );
  await expect(place(page, failing)).toContainText("Received: null");
  // The portal would add it if the sender's action had failed
  expect(page.url()).not.toContain("u_portletActionError");
});

test("a page does without a portlet that is gone or not permitted", async ({
  page,
}) => {
  await deletePortlet(admin, failing);

  await openHome(page);
  await expect(place(page, neighbor)).toContainText(`Content of ${neighbor}`);
  await expect(page.locator(`.up-portlet-wrapper.${failing}`)).toHaveCount(0);

  await loginViaUrl(page, config.users.student);
  await page.goto(`${config.url}p/${neighbor}/max/render.uP`);
  await expect(page.getByText(`Content of ${neighbor}`)).toHaveCount(0);

  // For afterEach
  failing = await publish("failing");
});

async function withUser(
  browser: Browser,
  account: Record<string, string>,
  action: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await loginViaUrl(page, account);
    await action(page);
  } finally {
    await context.close();
  }
}
