import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { loginViaApi } from "../ux/utils/ux-general-utils";
import { LayoutNode, LayoutV1, LayoutV43 } from "../ux/utils/layout-json";

/*
 * The first version of the layout as JSON, and the older address that redirects
 * to it. Both answered 500 from uPortal 5.0 on, because the stylesheet they
 * asked for was gone. New clients use /api/v4-3/dlm/layout.json.
 * No browser: these run in the database harness too.
 */

/** The portlets below a node of v4-3, without those hidden from mobile devices. */
function fnames(node: LayoutNode): string[] {
  if (node.fname !== undefined) {
    return node.parameters?.hideFromMobile === "true" ? [] : [node.fname];
  }
  return (node.content ?? []).flatMap((child) => fnames(child));
}

/** Compares both addresses with v4-3, and returns the number of tabs. */
async function checkLayout(
  request: APIRequestContext,
  user: string,
): Promise<number> {
  const current = await request.get<LayoutV43>(
    `${config.url}api/v4-3/dlm/layout.json`,
  );
  const currentJson = await current.json();
  const { tabs } = currentJson.layout.navigation;
  const expected = tabs.map((tab) => ({ id: tab.ID, fnames: fnames(tab) }));
  expect(expected.flatMap((tab) => tab.fnames)).not.toEqual([]);

  for (const path of ["layout.json", "api/v1/dlm/layout.json"]) {
    const response = await request.get<LayoutV1>(`${config.url}${path}`);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
    const json = await response.json();
    expect(json.user).toBe(user);
    expect(json.locale).toMatch(/^en/);
    expect(json.layout.header.portlets).toBeInstanceOf(Array);
    expect(json.layout.footer.portlets).toBeInstanceOf(Array);
    expect(
      json.layout.folders.map((folder) => ({
        id: folder.id,
        fnames: folder.portlets.map((portlet) => portlet.fname),
      })),
    ).toEqual(expected);
    for (const portlet of json.layout.folders.flatMap((f) => f.portlets)) {
      expect(new Set(Object.keys(portlet))).toEqual(
        new Set(["fname", "title", "url", "description", "iconUrl"]),
      );
      expect(portlet.url).toMatch(/^\/uPortal\/.*\/render\.uP(\?|$)/);
    }
    // The addresses lead somewhere
    const [first] = json.layout.folders.flatMap((folder) => folder.portlets);
    for (const address of [first.url, first.iconUrl]) {
      const target = await request.get<unknown>(
        new URL(address, config.url).href,
      );
      expect(target.status(), address).toBe(200);
    }
  }
  return expected.length;
}

test.describe("The first version of layout.json", () => {
  test("gives a guest the portlets of each tab", async ({ request }) => {
    expect(await checkLayout(request, "guest")).toBeGreaterThan(0);
  });

  test("gives a signed-in user the portlets of each tab", async ({
    request,
  }) => {
    await loginViaApi(request, config.users.student);
    expect(
      await checkLayout(request, config.users.student.username),
    ).toBeGreaterThan(0);
  });
});
