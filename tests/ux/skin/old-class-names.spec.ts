import { test, expect, Locator, Page } from "@playwright/test";
import { config } from "../../general-config";

/*
 * uPortal's skin is on Bootstrap 6 and has a stylesheet for the class names of
 * Bootstrap 3 and 5 (old-class-names.css), so that portlets with older markup
 * keep their look. Here a portlet gets such markup in the browser.
 */
async function showMarkup(page: Page, html: string): Promise<Locator> {
  await page.goto(`${config.url}p/what-is-uportal/max/render.uP`);
  const content = page.locator(".up-portlet-content-wrapper").first();
  await content.evaluate((element, markup) => {
    element.innerHTML = markup;
  }, html);
  return content;
}

const COLUMNS = `<div class="row">
  <div class="col-xs-12 col-md-6">one</div>
  <div class="col-md-4 col-md-offset-2">two</div>
</div>`;

async function boxesOf(
  columns: Locator,
): Promise<{ x: number; y: number; width: number }[]> {
  return columns.evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, width } = element.getBoundingClientRect();
      return { x, y, width };
    }),
  );
}

test("columns are side by side on a wide screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const content = await showMarkup(page, COLUMNS);
  const row = await content.locator(".row").boundingBox();
  const [one, two] = await boxesOf(content.locator(".row > div"));
  expect(two.y).toBe(one.y);
  expect(one.width).toBeLessThan((row?.width ?? 0) / 2);
  expect(two.x + two.width).toBeCloseTo((row?.x ?? 0) + (row?.width ?? 0), 0);
  // The offset leaves two columns free
  expect(two.x - (one.x + one.width)).toBeGreaterThan(one.width / 4);
});

test("columns are below each other on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const content = await showMarkup(page, COLUMNS);
  const [one, two] = await boxesOf(content.locator(".row > div"));
  expect(two.y).toBeGreaterThan(one.y);
  expect(two.width).toBe(one.width);
});

test("buttons, alerts and labels have their colors", async ({ page }) => {
  const content = await showMarkup(
    page,
    `<a class="btn btn-primary" href="#">Save</a>
     <button class="btn btn-danger">Delete</button>
     <div class="alert alert-danger">Text with <b>bold</b> words</div>
     <span class="label label-danger">New</span>
     <span class="hidden">Hidden</span>`,
  );
  const colorOf = (selector: string): Promise<string> =>
    content
      .locator(selector)
      .evaluate(
        (element) => globalThis.getComputedStyle(element).backgroundColor,
      );
  const danger = await colorOf(".btn-danger");
  expect(danger).not.toBe(await colorOf(".btn-primary"));
  expect(await colorOf(".label-danger")).toBe(danger);
  // A link that looks like a button has the text color of a button
  await expect(content.locator(".btn-primary")).toHaveCSS(
    "color",
    "rgb(255, 255, 255)",
  );
  await expect(content.locator(".alert")).toHaveCSS("display", "block");
  await expect(content.locator(".hidden")).toBeHidden();
});

test("the block around a radio button isn't a radio button", async ({
  page,
}) => {
  const content = await showMarkup(
    page,
    `<div class="radio"><label><input type="radio"> A longer choice</label></div>`,
  );
  const box = await content.locator("div.radio").boundingBox();
  expect(box?.width).toBeGreaterThan(200);
});

test("a dialog of Bootstrap 5's scripts opens and closes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const content = await showMarkup(
    page,
    `<button data-bs-toggle="modal" data-bs-target="#old-dialog">Open</button>
     <div class="modal" id="old-dialog" tabindex="-1" aria-label="Old dialog">
       <div class="modal-dialog"><div class="modal-content">
         <div class="modal-body">Body</div>
         <div class="modal-footer"><button data-bs-dismiss="modal">Done</button></div>
       </div></div>
     </div>`,
  );
  const dialog = page.locator("#old-dialog");
  await expect(dialog).toBeHidden();
  await content.getByRole("button", { name: "Open" }).click();
  await expect(dialog).toBeVisible();
  const window = dialog.locator(".modal-content");
  const wide = await window.boundingBox();
  expect(wide?.width).toBe(500);
  // As wide as a phone, but for a margin on both sides
  await page.setViewportSize({ width: 390, height: 800 });
  const narrow = await window.boundingBox();
  expect(narrow?.x).toBe(7);
  expect(narrow?.width).toBe(390 - 2 * 7);
  await expect(dialog).toHaveCSS("position", "fixed");
  // By script, since the backdrop is above a dialog inside a portlet
  await dialog.getByRole("button", { name: "Done" }).dispatchEvent("click");
  await expect(dialog).toBeHidden();
});

test("a part of Bootstrap 5's scripts closes and is gone", async ({ page }) => {
  const content = await showMarkup(
    page,
    `<button data-bs-toggle="collapse" data-bs-target="#old-part">More</button>
     <div class="collapse show" id="old-part"><div style="height: 200px"></div></div>`,
  );
  // The part must not open again between the end of the script's work and the end
  const grown = content.locator("#old-part").evaluate(
    (part) =>
      new Promise<number>((resolve) => {
        let lowest = part.getBoundingClientRect().height;
        let growth = 0;
        const start = globalThis.performance.now();
        const look = (): void => {
          const { height } = part.getBoundingClientRect();
          lowest = Math.min(lowest, height);
          growth = Math.max(growth, height - lowest);
          if (globalThis.performance.now() - start < 1500)
            globalThis.requestAnimationFrame(look);
          else resolve(growth);
        };
        look();
      }),
  );
  await content.getByRole("button", { name: "More" }).click();
  expect(await grown).toBeLessThan(5);
  await expect(content.locator("#old-part")).toBeHidden();
});

test("the links of a bar show on a wide screen and fold on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const content = await showMarkup(
    page,
    `<nav class="navbar navbar-expand-md">
       <button class="navbar-toggler" data-bs-toggle="collapse"
         data-bs-target="#old-bar" aria-label="Links"></button>
       <div class="collapse navbar-collapse" id="old-bar">
         <ul class="navbar-nav"><li class="nav-item">
           <a class="nav-link" href="#">Saved Jobs</a></li></ul>
       </div>
     </nav>`,
  );
  const link = content.getByRole("link", { name: "Saved Jobs" });
  const toggle = content.getByRole("button", { name: "Links" });
  await expect(link).toBeVisible();
  await expect(toggle).toBeHidden();

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(link).toBeHidden();
  await toggle.click();
  await expect(link).toBeVisible();
});

test("names that Bootstrap 6 has for something else keep their meaning", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const content = await showMarkup(
    page,
    `<div class="form-group"><button class="btn">A</button> <button class="btn">B</button></div>
     <div class="form-group row"><label class="col-sm-4">C</label><div class="col-sm-8">D</div></div>
     <ol class="breadcrumb"><li class="breadcrumb-item">One</li><li class="breadcrumb-item">Two</li></ol>
     <button class="btn dropdown-toggle">Menu</button>
     <select class="form-select"></select><select class="form-select is-invalid"></select>
     <div class="d-none md:d-block">From a width on</div>
     <div class="d-none d-md-block">The same in Bootstrap 5</div>`,
  );
  for (const pair of [".form-group > .btn", ".form-group.row > *"]) {
    const [one, two] = await boxesOf(content.locator(pair));
    expect(two.y, pair).toBe(one.y);
  }
  const drawn = (selector: string, pseudo: string): Promise<string> =>
    content
      .locator(selector)
      .last()
      .evaluate(
        (element, name) => globalThis.getComputedStyle(element, name).content,
        pseudo,
      );
  expect(await drawn(".breadcrumb-item", "::before")).toBe('"/"');
  expect(await drawn(".dropdown-toggle", "::after")).toBe('""');
  const border = await content
    .locator(".form-select")
    .first()
    .evaluate((element) => globalThis.getComputedStyle(element).borderColor);
  await expect(content.locator(".is-invalid")).not.toHaveCSS(
    "border-color",
    border,
  );
  await expect(content.getByText("From a width on")).toBeVisible();
  await expect(content.getByText("The same in Bootstrap 5")).toBeVisible();
});

test("the page stays light on a computer in dark mode", async ({ page }) => {
  const colors = (): Promise<string[]> =>
    page.evaluate(() => {
      const button = document.querySelector(".btn");
      if (button === null) throw new Error("The page has no button");
      return [document.body, button].flatMap((element) => {
        const style = globalThis.getComputedStyle(element);
        return [style.color, style.backgroundColor];
      });
    });
  const markup = `<button class="btn">Button</button>`;
  await showMarkup(page, markup);
  const light = await colors();
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await colors()).toEqual(light);
});
