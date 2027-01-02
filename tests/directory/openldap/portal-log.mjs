// The end of the portal's log, for secure-ldap.spec.ts.

/* global TextDecoder */
import { open, stat } from "node:fs/promises";
import path from "node:path";

const LOG = path.join(
  import.meta.dirname,
  "../../../.gradle/tomcat/logs/portal/portal.log",
);

export async function logSize() {
  const { size } = await stat(LOG);
  return size;
}

/** What the portal has logged since the log had that size. */
export async function logSince(start) {
  const file = await open(LOG);
  try {
    const { size } = await file.stat();
    const { buffer } = await file.read({
      buffer: new Uint8Array(size - start),
      position: start,
    });
    return new TextDecoder().decode(buffer);
  } finally {
    await file.close();
  }
}
