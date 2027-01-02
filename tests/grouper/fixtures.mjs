// Reads the portal import files under data/ for grouper-group.spec.ts. They are kept here, not in
// ../data, because the portal refuses a fragment for a group it does not have, and the portals of
// the other jobs have no Grouper group.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** In the order in which the portal has to import them */
const DATA_TYPES = [
  "user",
  "portlet-definition",
  "fragment-definition",
  "fragment-layout",
];

/** The data/ files as { name, xml }, in import order. */
export async function readFixtures() {
  const files = [];
  for (const type of DATA_TYPES) {
    const directory = path.join(import.meta.dirname, "data", type);
    const names = await readdir(directory);
    for (const name of names.sort()) {
      files.push({
        name,
        xml: await readFile(path.join(directory, name), "utf8"),
      });
    }
  }
  return files;
}
