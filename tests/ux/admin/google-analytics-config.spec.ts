import { test, expect } from "@playwright/test";
import { config } from "../../general-config";
import { loginViaUrl } from "../utils/ux-general-utils";

/*
 * The settings page of the Google Analytics portlet. Its lists are Backbone
 * views with Underscore templates. Nothing is saved.
 */
test("the settings for Google Analytics add and remove a host", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => void dialog.accept("spec.example.org"));
  await loginViaUrl(page, config.users.admin);
  await page.goto(
    `${config.url}p/google-analytics-config/max/render.uP?pCm=config`,
  );
  // The page has the portlet a second time, in its bottom region
  const portlet = page.locator("#portalPageBodyColumns");
  const hosts = portlet.locator(".analytics-host");
  await expect(hosts.first()).toBeVisible();
  const before = await hosts.count();

  await portlet.locator(".addPropertyConfig").click();
  await expect(hosts).toHaveCount(before + 1);
  await expect(hosts.last().locator("input[name=propertyName]")).toHaveValue(
    "spec.example.org",
  );

  await hosts.last().locator("a.property.destroy").click();
  await expect(hosts).toHaveCount(before);
  expect(errors).toEqual([]);
});
