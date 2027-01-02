/*
 * Turns the LESS skin of a site into a skin in plain CSS for uPortal 6.
 *
 *   node convert.mjs <media/skins/respondr> <skinName>
 *
 * It compiles <skinName>.less without uPortal's own rules, because the new skin loads uPortal's
 * stylesheet, and writes <skinName>/css/skin.css. The variables that the site changed become CSS
 * variables. README.md says what else is here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The package is the one of the overlay, where npm runs this script
const less = createRequire(path.join(process.cwd(), "package.json"))("less");
const HERE = path.dirname(fileURLToPath(import.meta.url));

const BOOTSTRAP = "bootstrap-3.4.1/less/variables.less";
const RESPONDR = "respondr-5.17/variables.less";
// The template of skinGenerateLess has a few other values than uPortal
const TEMPLATE = "../skinName/less/variables.less";

const COMMENT = /\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/\n?/g;
const words = (comment) => comment.replace(/[\s*/]+/g, " ").trim();
/** Each skin has the comments of its template, which are about LESS */
const templateComments = new Set(
  [RESPONDR, TEMPLATE, "../skinName/less/skin.less"].flatMap((file) =>
    (readFileSync(path.join(HERE, file), "utf8").match(COMMENT) ?? []).map(
      words,
    ),
  ),
);

/** What the skin gets in place of uPortal's styles */
const BASE = [
  BOOTSTRAP,
  "bootstrap-3.4.1/less/mixins.less",
  RESPONDR,
  "respondr-5.17/mixins.less",
]
  .map((file) => `@import (reference) "${posix(path.join(HERE, file))}";`)
  .join("\n");

/** Variables that uPortal's stylesheet no longer has */
const GONE =
  /^(grayscale1|color[12]-(lightest|darkest)|color3-light|border|search-button-.*|portal-global-background-gradient|(navbar|tabgroup)-item-active-hover-text-color|contrasted-.*)$/;
const RENAMED = {
  "detached-header-backbround-color": "detached-header-background-color",
  "up-flex-constant-width": "flex-constant-width",
};
/** In a variable, the browser would look for the image beside uPortal's file */
const IMAGES = {
  "portal-page-body-background-image": ".portal #portalPageBody::before",
  "body-background-image": "body #wrapper",
};

function posix(file) {
  return file.split(path.sep).join("/");
}

/** The variables of one of the files here, as they are written */
function definitions(file) {
  const text = readFileSync(path.join(HERE, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[\s;])\/\/.*$/gm, "$1");
  return new Map(
    [...text.matchAll(/^@([\w-]+)\s*:\s*([^;{]+);/gm)].map(
      ([, name, value]) => [name, value.trim()],
    ),
  );
}

/** The LESS file that the build of uPortal 5 compiled */
function readSkin(skins, name) {
  const entry = path.join(skins, `${name}.less`);
  if (existsSync(entry)) {
    return readFileSync(entry, "utf8").replace(
      /^\s*@import\s[^;]*["'](?:\.\/)?(?:common\/common|defaultSkin\/less\/variables)(?:\.less)?["'][^;]*;/gm,
      "",
    );
  }
  const files = ["variables", "skin"]
    .map((kind) => `${name}/less/${kind}.less`)
    .filter((file) => existsSync(path.join(skins, file)));
  if (files.length === 0)
    throw new Error(`There is no ${name}.less and no ${name}/less in ${skins}`);
  return files.map((file) => `@import "${file}";`).join("\n");
}

/** Addresses were relative to the directory of all skins, and are now to <skinName>/css. */
function moveAddresses(css, name) {
  return css.replace(
    /url\(\s*(["']?)(?!["']|[a-z][a-z\d+.-]*:|\/|#)([^"')]+)\1\s*\)/gi,
    (all, quote, address) => {
      const moved = path.posix.relative(
        `${name}/css`,
        path.posix.normalize(address.trim()),
      );
      return `url("${moved}")`;
    },
  );
}

export async function convert(skins, name) {
  const skin = readSkin(skins, name);
  const notes = [];
  const compile = async (source) => {
    const { css } = await less.render(source, {
      filename: path.join(skins, `${name}.less`),
    });
    return css;
  };

  // A variable is changed if it isn't what its old definition gives with the other variables now.
  // A shade of a changed color follows the color, and needs no value of its own.
  const respondr = definitions(RESPONDR);
  const template = definitions(TEMPLATE);
  const bootstrap = definitions(BOOTSTRAP);
  const known = new Map([...bootstrap, ...template, ...respondr]);
  const values = await compile(
    `${BASE}\n${skin}\nconverter-values {\n${[...known.keys()]
      .flatMap((variable) =>
        [
          ["now", `@${variable}`],
          ["old", known.get(variable)],
          ["template", template.get(variable)],
        ]
          .filter(([, value]) => value !== undefined)
          .map(([kind, value]) => `  ${kind}-${variable}: ${value};`),
      )
      .join("\n")}\n}`,
  );
  const block = values.slice(values.lastIndexOf("converter-values {"));
  const valueOf = (kind, variable) =>
    new RegExp(`^  ${kind}-${variable}: ([\\s\\S]*?);$`, "m").exec(block)?.[1];

  const variables = [];
  const images = [];
  for (const variable of known.keys()) {
    const value = valueOf("now", variable);
    if (
      value === undefined ||
      [valueOf("old", variable), valueOf("template", variable)].some(
        (old) => old?.toLowerCase() === value.toLowerCase(),
      )
    )
      continue;
    if (!respondr.has(variable) && !template.has(variable)) {
      notes.push(
        `@${variable} (${value}) is a variable of Bootstrap 3. Bootstrap 6 has others, which start with --bs-.`,
      );
    } else if (GONE.test(variable)) {
      notes.push(`@${variable} (${value}) has no effect in uPortal 6.`);
    } else if (variable in IMAGES && value.includes("url(")) {
      images.push(
        `${IMAGES[variable]} {\n  background-image: ${moveAddresses(value, name)};\n}\n`,
      );
    } else {
      variables.push(`  --up-${RENAMED[variable] ?? variable}: ${value};`);
    }
  }

  const listener = {
    warn: (message) => {
      const [, selector] =
        /extend '\s*(.*?)' has no matches/.exec(message) ?? [];
      notes.push(
        selector === undefined
          ? message
          : `:extend(${selector}) is left out. It is not a rule of this skin. Write its declarations out.`,
      );
    },
  };
  less.logger.addListener(listener);
  let rules;
  try {
    rules = await compile(`${BASE}\n${skin}`);
  } finally {
    less.logger.removeListener(listener);
  }
  // CSS reads an @import only before the first rule
  const imports = [];
  rules = moveAddresses(rules, name)
    .replace(/^@import [^;]+;\n?/gm, (line) => {
      imports.push(line.trim());
      return "";
    })
    .replace(COMMENT, (comment) =>
      templateComments.has(words(comment)) ? "" : comment,
    );
  // A mixin of the template without parameters is a rule as well
  const ofTemplate = (
    await compile(`${BASE}\n@import "${posix(path.join(HERE, TEMPLATE))}";`)
  ).replace(COMMENT, "");
  rules = rules.replace(ofTemplate, "");
  if (/\.menu(?![\w-])/.test(rules))
    notes.push(
      'The list of page tabs has the class "fl-tabs" in place of "menu".',
    );

  const css = [
    "/*\n * Converted from LESS. Rules that only repaired the look of Bootstrap 3 may not be needed any more.\n",
    ...(notes.length > 0 ? [" *\n * Look at these:\n"] : []),
    ...notes.map((note) => ` * - ${note.replaceAll("*/", "* /")}\n`),
    " */\n",
    ...imports.map((line) => `${line}\n`),
    ...(variables.length > 0
      ? [`:root {\n${variables.join("\n")}\n}\n\n`]
      : []),
    ...images.map((image) => `${image}\n`),
    rules,
  ].join("");
  const target = path.join(skins, name, "css/skin.css");
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, css);
  return { target, notes };
}

/** What a person needs to find the place, and not where in the compiler it happened */
export function describe(error) {
  if (error.line === undefined) return error.message;
  const hint =
    error.type === "Name" && /^\..* is undefined/.test(error.message)
      ? "\nA rule of uPortal 5 or Bootstrap 3 that is used as a mixin isn't here. Write its declarations out."
      : "";
  return `${error.message}\n  in ${error.filename}, line ${error.line}: ${(error.extract?.[1] ?? "").trim()}${hint}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , skins, name] = process.argv;
  try {
    const { target, notes } = await convert(path.resolve(skins), name);
    console.log([`Wrote ${target}`, ...notes].join("\n"));
  } catch (error) {
    console.error(`\nThe skin can't be converted yet: ${describe(error)}\n`);
    process.exitCode = 1;
  }
}
