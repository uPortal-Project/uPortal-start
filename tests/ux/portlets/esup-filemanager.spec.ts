import { test, expect, APIRequestContext, Page } from "@playwright/test";
import { config } from "../../general-config";
import {
  deletePortlet,
  publishPortlet,
  uniqueFname,
} from "../utils/published-portlets";
import { expectUploadedFile, uploadFile } from "../utils/uploaded-files";
import { loginViaApi, loginViaUrl } from "../utils/ux-general-utils";

/*
 * Files in esup-filemanager's "local rw" drive, which is Tomcat's temp folder.
 * The standard view sends a file as the body of a request. The accessible view
 * ("wai") works without JavaScript and sends a multipart form.
 */

/** Expect the click to download the file as it was uploaded. */
async function expectDownload(page: Page, click: Promise<void>): Promise<void> {
  const [download] = await Promise.all([page.waitForEvent("download"), click]);
  await expectUploadedFile(page, download.url());
}

test.describe("esup-filemanager", () => {
  let admin: APIRequestContext;
  let fname: string;

  test.beforeAll(async ({ playwright }) => {
    admin = await playwright.request.newContext();
    await loginViaApi(admin, config.users.admin);
    fname = uniqueFname("files");
    await publishPortlet(admin, {
      fname,
      title: "Files of a spec",
      portletName: "esup-filemanager",
      webapp: "/esup-filemanager",
      preferences: { defaultPortletView: "wai" },
    });
  });

  test.afterAll(async () => {
    await deletePortlet(admin, fname);
    await admin.dispose();
  });

  test("a file uploaded in the accessible view is listed and downloads unchanged", async ({
    page,
  }) => {
    const name = `${fname}-wai.bin`;
    const file = page
      .locator("#jqueryFileTreeWai li")
      .filter({ hasText: name });
    await loginViaUrl(page, config.users.admin);
    await page.goto(`${config.url}p/${fname}/max/render.uP`);
    await page.locator("a.fileTreeRef", { hasText: "Homedir" }).click();
    await page.locator("a.fileTreeRef", { hasText: "local rw" }).click();

    await page.locator("#toolbar-upload-wai").click();
    await page.locator("input[name=qqfile]").setInputFiles(uploadFile(name));
    await page.locator("input[name=upload]").click();
    await expect(file).toHaveCount(1);

    await expectDownload(page, file.locator("a").click());

    await file.locator("input[type=checkbox]").check();
    await page.locator("#toolbar-delete-wai").click();
    await expect(file).toHaveCount(0);
  });

  test("a file uploaded in the standard view is listed and downloads unchanged", async ({
    page,
  }) => {
    const name = `${fname}-standard.bin`;
    const browser = page.locator("#browserMain");
    const file = browser.locator("a.file", { hasText: name });
    await loginViaUrl(page, config.users.student);
    await page.goto(`${config.url}p/esup-filemanager-demo/max/render.uP`);
    await browser.locator("a.fileCatRef", { hasText: "Homedir" }).dblclick();
    await browser.locator("a.fileCatRef", { hasText: "local rw" }).dblclick();
    await expect(page.locator("#bigdirectory")).toHaveText("local rw");

    await page
      .locator("#file-uploader input[type=file]")
      .setInputFiles(uploadFile(name));
    await expect(file).toHaveCount(1);

    await expectDownload(page, file.dblclick());

    await file.click();
    await page.locator("#toolbar-delete.enabled").click();
    await page.getByRole("dialog").getByRole("button", { name: "Ok" }).click();
    await expect(file).toHaveCount(0);
  });
});
