import { test, expect, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { expectUploadedFile, uploadFile } from "../utils/uploaded-files";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";

/*
 * The attachments of SimpleContentPortlet. Its attachments-manager portlet
 * isn't in the quickstart data, so the spec publishes one. The portlet has no
 * way to delete an attachment, so each run leaves one small file behind.
 */
test.describe("Simple Content attachments", () => {
  let admin: APIRequestContext;
  let fname: string;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("attachments");
    await publishPortlet(admin, {
      fname,
      title: "Attachments of a spec",
      portletName: "attachments-manager",
      webapp: "/SimpleContentPortlet",
    });
  });

  test.afterAll(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("an uploaded file is listed and downloads unchanged", async ({
    page,
  }) => {
    const name = `${fname}.bin`;
    await loginViaUrl(page, config.users.admin);
    await page.goto(`${config.url}p/${fname}/max/render.uP`);
    const row = page.locator("#filetable tr").filter({ hasText: name });

    await page
      .locator("#fine-uploader-gallery input[type=file]")
      .setInputFiles(uploadFile(name));
    await expect(row).toHaveCount(1);

    // The list that the server gives
    await page.reload();
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-createdBy", "admin");
    const path = await row.getAttribute("data-path");
    await expectUploadedFile(page, path ?? "");
  });
});
