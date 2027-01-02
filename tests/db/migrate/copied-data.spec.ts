import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { layoutTabs, names, removeElement } from "../../ux/utils/layout-api";
import { loginViaApi, logoutViaApi } from "../../ux/utils/ux-general-utils";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/*
 * What a portal of 6.0 makes of the data that G-migrate wrote into 5.17 and
 * copied (tests/db/migrate.sh, which sets COPIED_DATA). It uses the API only,
 * because most G-migrate jobs have no browser.
 */
test.skip(
  process.env.COPIED_DATA === undefined,
  "needs a database that tests/db/migrate.sh copied",
);

for (const user of ["student", "faculty", "staff", "admin"] as const) {
  test(`${user} has the tab from uPortal 5.17 and can remove it`, async ({
    request,
  }) => {
    const name = `Tab of ${user}`;
    await loginViaApi(request, config.users[user]);
    const before = await layoutTabs(request);
    const copied = before.filter((tab) => tab.name === name);
    expect(copied).toHaveLength(1);
    // The other specs expect the tabs of the quickstart data
    await removeElement(request, copied[0].id);
    await logoutViaApi(request);

    await loginViaApi(request, config.users[user]);
    const after = await layoutTabs(request);
    expect(names(after)).not.toContain(name);
    await logoutViaApi(request);
  });
}

test("Tenant Manager lists the tenant", async ({ request }) => {
  await loginViaApi(request, config.users.admin);
  const response = await request.get<unknown>(
    `${config.url}admin/tenant-manager`,
  );
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain("seed_UP_TENANT");
});

test("Statistics offers the portlet and the tab", async ({ request }) => {
  await loginViaApi(request, config.users.admin);
  const reports = {
    "portletAdd.totals": "seed_UP_AGGR_PORTLET_MAPPING",
    "tabRender.totals": "seed_UP_AGGR_TAB_MAPPING",
  };
  for (const [report, name] of Object.entries(reports)) {
    const response = await request.get<unknown>(
      `${config.url}p/statistics/max/render.uP`,
      { params: { pP_report: report } },
    );
    expect(response.status(), report).toBe(200);
    expect(await response.text(), report).toContain(name);
  }
});
