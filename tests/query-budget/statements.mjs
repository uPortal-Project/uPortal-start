// The statements that one request to a running portal costs, for query-budget.mjs and growth.mjs.
// Tomcat runs with p6spy's log (tests/query-budget/run.sh).

/* global fetch */

import { Buffer } from "node:buffer";
import { readFileSync, statSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { URL } from "node:url";

const BASE = process.env.PORTAL_BASE_URL ?? "http://localhost:8080/uPortal/";

// uPortal appends the user (and for portlets the phase and fname) to the thread name, as in
// http-nio-8080-exec-3-student and uP-PortletExec-12-student-RENDER-[calendar]
const COUNTED_THREAD = /^(http-nio-\d+-exec-\d+|uP-PortletExec-\d+)(-|$)/;

// The connection pool's validationQuery (run.sh reads it from the portal's configuration)
const POOL_CHECK = process.env.POOL_CHECK;

export class Session {
  cookies = new Map();

  async get(path) {
    let url = new URL(path, BASE);
    let bytes = 0;
    for (let hop = 0; hop < 10; hop++) {
      const response = await fetch(url, {
        redirect: "manual",
        headers: {
          cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        },
      });
      for (const header of response.headers.getSetCookie()) {
        const [pair] = header.split(";");
        const eq = pair.indexOf("=");
        this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      const location = response.headers.get("location");
      const body = Buffer.from(await response.arrayBuffer());
      bytes += body.length;
      // Follow redirects within the portal only (logout and CAS go elsewhere)
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, url);
        if (!next.href.startsWith(BASE))
          return { status: response.status, bytes, body };
        url = next;
        continue;
      }
      return { status: response.status, bytes, body };
    }
    throw new Error(`Too many redirects from ${path}`);
  }
}

export async function login(session, user) {
  const { status } = await session.get(
    `Login?userName=${user}&password=${user}`,
  );
  if (status !== 200) throw new Error(`Login of ${user} answered ${status}`);
}

// The statements the counted threads logged after `offset`, waiting until the log is quiet
async function statementsSince(logFile, offset) {
  let size = statSync(logFile).size;
  for (;;) {
    await sleep(300);
    const now = statSync(logFile).size;
    if (now === size) break;
    size = now;
  }
  const text = readFileSync(logFile, "latin1").slice(offset);
  let count = 0;
  for (const line of text.split("\n")) {
    // <timestamp>|<thread>|<category>|<sql>
    const [, thread, category, sql] = line.trimEnd().split("|");
    if (
      category === "statement" &&
      COUNTED_THREAD.test(thread) &&
      sql !== POOL_CHECK
    )
      count++;
  }
  return count;
}

/** Runs the request, and adds the number of its statements to what it returns. */
export async function countStatements(logFile, request) {
  await sleep(500);
  const offset = statSync(logFile).size;
  const result = await request();
  return { ...result, count: await statementsSince(logFile, offset) };
}
