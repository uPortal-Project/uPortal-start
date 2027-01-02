import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  loginViaApi,
  loginViaUrl,
  sessionCsrfHeaders,
} from "../utils/ux-general-utils";
import { LAYOUT_API } from "../utils/layout-api";
import { LayoutV1, LayoutV43 } from "../utils/layout-json";
import {
  deletePortlet,
  publishPortlet,
  TEXT_PORTLET,
  uniqueFname,
} from "../utils/published-portlets";
import { importLocalAccount } from "../utils/local-account-utils";
import { UserAdministrationPage } from "./pages/user-administration.page";

/*
 * layout.json while an administrator impersonates a user. The specs in
 * tests/api/layout-json-v1.spec.ts need no browser and cover the rest.
 */
/** A session's answers of both versions. */
async function readBoth(
  request: APIRequestContext,
): Promise<{ v1: LayoutV1; v43: LayoutV43 }> {
  const v1 = await request.get<LayoutV1>(`${config.url}api/v1/dlm/layout.json`);
  const v43 = await request.get<LayoutV43>(
    `${config.url}api/v4-3/dlm/layout.json`,
  );
  expect([v1.status(), v43.status()]).toEqual([200, 200]);
  return { v1: await v1.json(), v43: await v43.json() };
}

function listed(layout: LayoutV1): string[] {
  return layout.layout.folders.flatMap((folder) =>
    folder.portlets.map((portlet) => portlet.fname),
  );
}

test.describe("layout.json during impersonation", () => {
  /*
   * An administrator who impersonates the user doesn't see a portlet with
   * blockImpersonation. The user's own session has the same layout, and the
   * answers of the two are cached apart. The portlet's icon address has
   * characters that JSON escapes.
   */
  test("leaves out blocked portlets for an administrator only", async ({
    page,
    playwright,
  }) => {
    test.setTimeout(90_000);
    const admin = await playwright.request.newContext();
    const editor = await playwright.request.newContext();
    const user = await playwright.request.newContext();
    const fname = uniqueFname("blocked");
    const icon = String.raw`/icon.png?a="b"\c`;
    await loginViaApi(admin, config.users.admin);
    await publishPortlet(admin, {
      ...TEXT_PORTLET,
      fname,
      title: fname,
      group: "Authenticated Users",
      parameters: { blockImpersonation: "true", mobileIconUrl: icon },
    });
    try {
      const account = await importLocalAccount(admin, "layoutjson", "Lou", {});
      await loginViaApi(editor, account);
      const added = await editor.post<unknown>(LAYOUT_API, {
        form: { action: "addPortlet", fname, tabName: "Welcome" },
        headers: await sessionCsrfHeaders(editor),
      });
      expect(added.status()).toBe(200);

      // A new sign-in, because a session that added a portlet has more
      // attributes on it than one that loaded the layout
      await loginViaApi(user, account);
      const own = await readBoth(user);
      expect(listed(own.v1)).toContain(fname);
      const portlets = own.v1.layout.folders.flatMap((tab) => tab.portlets);
      expect(portlets.find((portlet) => portlet.fname === fname)?.iconUrl).toBe(
        icon,
      );
      expect(own.v43.layout.globals.userImpersonation).toBe("false");

      await loginViaUrl(page, config.users.admin);
      const users = await UserAdministrationPage.open(page);
      await users.find(account.username);
      await users.impersonate("Default Profile");
      const swapped = await readBoth(page.request);
      expect(swapped.v1.user).toBe(account.username);
      expect(listed(swapped.v1)).toEqual(
        listed(own.v1).filter((name) => name !== fname),
      );

      // The current version lists them, and says that this is impersonation
      own.v43.layout.globals.userImpersonation = "true";
      expect(swapped.v43).toEqual(own.v43);

      own.v43.layout.globals.userImpersonation = "false";
      expect(await readBoth(user)).toEqual(own);
    } finally {
      await editor.dispose();
      await user.dispose();
      await deletePortlet(admin, fname);
      await admin.dispose();
    }
  });
});
