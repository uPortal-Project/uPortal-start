import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { convert, describe } from "../convert.mjs";

const TEMPLATE = readFileSync(
  new URL("../respondr-5.17/variables.less", import.meta.url),
  "utf8",
);

const ENTRY = `@import "common/common.less";
@import "mine/less/variables.less";
@import "mine/less/skin.less";
`;

async function converted(variables, rules, more = {}) {
  const skins = mkdtempSync(path.join(tmpdir(), "skin-"));
  try {
    const files = {
      "mine.less": ENTRY,
      "mine/less/variables.less": variables,
      "mine/less/skin.less": rules,
      ...more,
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(skins, file)), { recursive: true });
      writeFileSync(path.join(skins, file), text);
    }
    const { target, notes } = await convert(skins, "mine");
    return { css: readFileSync(target, "utf8"), notes };
  } finally {
    rmSync(skins, { recursive: true });
  }
}

test("a skin without changes has no variables and no rules", async () => {
  const generated = readFileSync(
    new URL("../../skinName/less/variables.less", import.meta.url),
    "utf8",
  );
  for (const variables of [TEMPLATE, generated]) {
    const { css, notes } = await converted(variables, "");
    assert.deepEqual(notes, []);
    assert.doesNotMatch(css, /[{}]/);
  }
});

test("only changed variables are written, with their values", async () => {
  const { css } = await converted(
    TEMPLATE.replace(/@color1:.*/, "@color1: #7A0019; // maroon").replace(
      /@detached-header-backbround-color:.*/,
      "@detached-header-backbround-color: darken(@color1, 10%);",
    ),
    "",
  );
  assert.match(css, /--up-color1: #7A0019;/i);
  assert.match(css, /--up-detached-header-background-color: #470?00?f;/i);
  // It follows the color by itself
  assert.doesNotMatch(css, /--up-color1-dark/);
});

test("the site's rules are compiled, and uPortal's and Bootstrap's aren't", async () => {
  const { css } = await converted(
    TEMPLATE,
    `@brand: #123456;
     .portal { .mine { color: lighten(@brand, 10%); .box-shadow(0 1px 2px #000); &:hover { top: 0 }
       @media (min-width: @screen-md-min) { .clearfix(); } } }`,
  );
  assert.match(css, /\.portal \.mine \{\s*color: #1b4d80;/);
  assert.match(css, /\.portal \.mine:hover/);
  assert.match(css, /@media \(min-width: 992px\)/);
  assert.doesNotMatch(css, /\.btn|portal-header/);
});

test("addresses of images are right from the new place", async () => {
  const { css } = await converted(
    TEMPLATE.replace(
      /@portal-page-body-background-image:.*/,
      "@portal-page-body-background-image: url(./mine/images/back.png);",
    ),
    `.a { background: url("mine/images/a.png"); }
     .b { background: url(./common/images/b.png); }
     .c { background: url(/uPortal/c.png); }
     .d { background: url("data:image/png;base64,AA=="); }`,
  );
  assert.match(
    css,
    /\.portal #portalPageBody::before \{\s*background-image: url\("\.\.\/images\/back\.png"\)/,
  );
  assert.match(css, /\.a \{\s*background: url\("\.\.\/images\/a\.png"\)/);
  assert.match(
    css,
    /\.b \{\s*background: url\("\.\.\/\.\.\/common\/images\/b\.png"\)/,
  );
  assert.match(css, /url\(\/uPortal\/c\.png\)/);
  assert.match(css, /url\("data:image\/png;base64,AA=="\)/);
});

test("what has no place in uPortal 6 is in the notes", async () => {
  const { css, notes } = await converted(
    `${TEMPLATE.replace(/@grayscale1:.*/, "@grayscale1: #fafafa;")}\n@brand-primary: #0a0;`,
    "#portalNavigation ul.menu { top: 0 }",
  );
  assert.equal(notes.length, 3);
  for (const word of ["@grayscale1", "@brand-primary", "fl-tabs"])
    assert.ok(
      notes.some((note) => note.includes(word)) && css.includes(word),
      word,
    );
});

test("the files that the entry file imports count too", async () => {
  const { css } = await converted(
    `@import "colors";\n${TEMPLATE.replace(/@color1:.*/, "")}
     @font-face { font-family: Mine; src: url(mine/mine.woff2); }`,
    "",
    {
      "mine.less": `${ENTRY}.main { top: 0 }\n`,
      "mine/less/colors.less": "  @color1: #7a0019; @img: 'mine';",
    },
  );
  assert.match(css, /--up-color1: #7a0019;/);
  assert.doesNotMatch(css, /--up-color1-dark/);
  assert.match(css, /@font-face \{[^}]*url\("\.\.\/mine\.woff2"\)/);
  assert.match(css, /\.main \{/);
});

test("an @import of CSS comes before the first rule", async () => {
  const { css } = await converted(
    TEMPLATE.replace(/@color1:.*/, "@color1: #7a0019;"),
    '.a { top: 0 }\n@import url("//fonts.example.edu/brand.css");',
  );
  assert.ok(css.includes('@import url("//fonts.example.edu/brand.css");'));
  assert.ok(css.indexOf("@import") < css.indexOf(":root"));
});

test("rules of uPortal or Bootstrap that the skin needs are reported", async () => {
  const { css, notes } = await converted(
    TEMPLATE,
    ".mine { &:extend(.btn); top: 0 }",
  );
  assert.match(css, /\.mine \{/);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /:extend\(\.btn\) is left out/);

  await assert.rejects(converted(TEMPLATE, "\n.a { .btn-skin; }"), (error) => {
    assert.match(describe(error), /skin\.less, line 2: \.a \{ \.btn-skin; \}/);
    assert.match(describe(error), /Write its declarations out/);
    return true;
  });
});

test("a skin without LESS files is refused", async () => {
  await assert.rejects(convert(tmpdir(), "nothing-here"), /There is no/);
});
