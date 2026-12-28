import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaApi, sessionCsrfHeaders } from "../utils/ux-general-utils";
import { importLocalAccount, Account } from "../utils/local-account-utils";
import { LAYOUT_API, freshTabs, layoutTabs } from "../utils/layout-api";

/*
 * A user changes the layout more than once after a sign-in. Each change starts
 * from the layout with the earlier ones, also with sessions in Redis.
 */

const TABS = ["First new tab", "Second new tab", "Third new tab"];

test.describe("Several layout changes in one session", () => {
  let admin: APIRequestContext;
  let user: Account;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    user = await importLocalAccount(admin, "tabs-in-a-row", "Tabs In A Row");
  });

  test.afterAll(async () => {
    await admin.dispose();
  });

  test("each new tab is there in the session and after a new sign-in", async ({
    playwright,
  }) => {
    const newRequest = async () => playwright.request.newContext();
    const added = (tabs: { name: string }[]) =>
      tabs.map(({ name }) => name).filter((name) => TABS.includes(name));

    const session = await newRequest();
    await loginViaApi(session, user);
    for (const tabName of TABS) {
      const response = await session.post<unknown>(LAYOUT_API, {
        form: { action: "addTab", tabName, "widths[]": "100" },
        headers: await sessionCsrfHeaders(session),
      });
      expect(response.status(), `add ${tabName}`).toBe(200);
      // The page that the browser shows after each change
      const page = await session.get<unknown>(config.url);
      expect(page.status(), `the page after ${tabName}`).toBe(200);
    }
    expect(added(await layoutTabs(session)), "in the session").toEqual(TABS);
    await session.dispose();

    expect(
      added(await freshTabs(newRequest, user)),
      "after a new sign-in",
    ).toEqual(TABS);
  });
});
