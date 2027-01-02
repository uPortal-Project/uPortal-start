// Files for shibboleth.spec.ts: the portal import files under data/, and the people of the identity
// provider

import { appendFile, readdir, readFile } from "node:fs/promises";
import path from "node:path";

/** In the order in which the portal has to import them */
const DATA_TYPES = [
  "pags-group",
  "user",
  "fragment-definition",
  "fragment-layout",
];

/** The data/ files as { name, xml }, in import order. */
export async function readFixtures() {
  const files = [];
  for (const type of DATA_TYPES) {
    const directory = path.join(import.meta.dirname, "data", type);
    for (const name of await readdir(directory)) {
      const xml = await readFile(path.join(directory, name), "utf8");
      files.push({ name, xml });
    }
  }
  return files;
}

/**
 * Lets another person sign in at the identity provider, with the password of the others. The
 * identity provider reads the file at each sign-in.
 */
export async function addPerson(directory, username) {
  const file = path.join(directory, "idp", "people.htpasswd");
  const [, hash] = /^student:(.+)$/m.exec(await readFile(file, "utf8"));
  await appendFile(file, `${username}:${hash}\n`);
}

/** The port of Tomcat's own HTTP connector (tomcatHttpPort), which configure.sh writes down. */
export async function tomcatPort(directory) {
  return readFile(path.join(directory, "tomcat-port"), "utf8");
}
