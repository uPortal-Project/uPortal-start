import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";
import { SnooperPage } from "./snooper.page";

/*
 * What Snooper does today (the snooper Web Flow): it shows a developer the
 * request that the portal got, its headers, and the languages that the portal
 * offers. ADR 0012 in uPortal turns it into a built-in channel type or drops
 * it.
 */
test.describe("Snooper", () => {
  test("shows the request, its headers and the portal's languages", async ({
    page,
  }) => {
    await loginViaUrl(page, config.users.developer);
    const snooper = await SnooperPage.open(page);
    await expect(snooper.headings).toHaveText([
      "HTTP Request",
      "HTTP Header Info",
      "Locales",
    ]);

    const portal = new URL(config.url);
    await expect(snooper.value("Request Method")).toHaveText("GET");
    await expect(snooper.value("Server Name")).toHaveText(portal.hostname);
    await expect(snooper.value("Context Path")).toHaveText(
      portal.pathname.replace(/\/$/, ""),
    );
    await expect(snooper.value("Request URI")).toHaveText(
      page.url().replace(portal.origin, ""),
    );
    await expect(snooper.value("Remote User")).toHaveText(
      config.users.developer.username,
    );
    await expect(snooper.header("host")).toHaveText(portal.host);

    const french = snooper.row("fr_FR");
    await expect(french).toContainText("French");
    await expect(french).toContainText("France");
  });
});
