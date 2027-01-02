import { expect, test, APIRequestContext } from "@playwright/test";
import { config } from "../general-config";
import { importLocalAccount, importXml } from "../ux/utils/local-account-utils";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../ux/utils/published-portlets";
import { loginViaApi, loginViaUrl } from "../ux/utils/ux-general-utils";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/*
 * A soffit on a page of the portal. The portal asks the soffit for its markup
 * and sends the user, the preferences and more in signed and encrypted tokens.
 * The soffit of deploy.sh reads them with uPortal's own library, so this spec
 * doesn't depend on the format of the tokens. No other task deploys it. The
 * spec is skipped without it, and fails without it when SOFFIT=required, as on
 * CI.
 */
const SOFFIT = new URL("../e2e-soffit/soffit/hello", config.url).href;
const CONNECTOR =
  "org.apereo.portal.soffit.connector.SoffitConnectorController";
const TITLE = "Soffit of a spec";

test.describe("Soffit", () => {
  let admin: APIRequestContext;
  let fname = "";

  test.beforeEach(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    // Without tokens the soffit has no user to greet, and answers with an error
    const answer = await admin.get<unknown>(SOFFIT);
    const deployed = answer.status() !== 404;
    // eslint-disable-next-line playwright/no-skipped-test -- see above
    test.skip(!deployed && process.env.SOFFIT !== "required", "No soffit");
    expect(deployed, `${SOFFIT} (tests/soffit/deploy.sh)`).toBe(true);

    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("soffit");
  });

  test.afterEach(async () => {
    if (fname !== "") await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("shows its markup, made for the signed-in user", async ({ page }) => {
    await publishPortlet(admin, {
      fname,
      title: TITLE,
      portletName: "Soffit Connector",
      group: "Everyone",
      preferences: {
        [`${CONNECTOR}.serviceUrl`]: SOFFIT,
        // The portal sends none of these unless the definition asks for them
        [`${CONNECTOR}.includeAuthorization`]: "true",
        [`${CONNECTOR}.includePortalRequest`]: "true",
        [`${CONNECTOR}.includePreferences`]: "true",
        [`${CONNECTOR}.includeDefinition`]: "true",
        color: "teal",
      },
    });
    const account = await importLocalAccount(admin, "e2e-soffit", "Sophie");
    const group = `E2E group of ${account.username}`;
    await importXml(
      admin,
      `${account.username}.group-membership.xml`,
      `<group script="classpath://org/jasig/portal/io/import-group_membership_v3-2.crn">
  <name>${group}</name>
  <entity-type>org.apereo.portal.security.IPerson</entity-type>
  <creator>system</creator>
  <description>For soffit.spec.ts</description>
  <children><literal>${account.username}</literal></children>
</group>`,
    );

    await loginViaUrl(page, account);
    await page.goto(`${config.url}p/${fname}/max/render.uP`);

    const soffit = page.locator(".e2e-soffit");
    await expect(soffit.getByRole("heading")).toHaveText(
      `Hello ${account.username}`,
    );
    await expect(soffit.locator(".mail")).toHaveText(
      `${account.username}@example.org`,
    );
    await expect(soffit.locator(".groups")).toContainText(group);
    await expect(soffit.locator(".keys")).toHaveText("configured");
    await expect(soffit.locator(".color")).toHaveText("teal");
    await expect(soffit.locator(".mode")).toHaveText("view");
    await expect(soffit.locator(".title")).toHaveText(TITLE);
  });
});
