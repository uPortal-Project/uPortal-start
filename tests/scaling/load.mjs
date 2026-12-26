// Signed-in users who browse the portal while tests/scaling/scale.sh adds and removes instances.
//
//   node tests/scaling/load.mjs --url http://localhost:8480/uPortal --users 20 --out build/scaling
//
// Each user signs in, opens pages with a pause between them, checks that the portal still knows
// who they are, signs out after a while and starts again. A request fails when the connection
// breaks, when the answer is 400 or higher, or when the session is no longer the user's. Runs until
// SIGTERM, then lets every user finish the request in hand and writes requests.csv (one line for
// each request: time, user, kind, status, ms, instance) and failures.txt. Exits 1 on a failure.
//
// The instance is the value of the load balancer's cookie (--cookie, default uportal-instance).

/* global AbortSignal, URL, console, fetch, process, setTimeout */

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:8480/uPortal" },
    users: { type: "string", default: "20" },
    out: { type: "string", default: "build/scaling" },
    cookie: { type: "string", default: "uportal-instance" },
    session: { type: "string", default: "40" },
  },
});
const BASE = values.url.replace(/\/$/, "");
const ACCOUNTS = ["student", "staff", "faculty", "admin"];
const SESSION_MS = Number(values.session) * 1000;

mkdirSync(values.out, { recursive: true });
const REQUESTS = `${values.out}/requests.csv`;
const FAILURES = `${values.out}/failures.txt`;
writeFileSync(REQUESTS, "time,user,kind,status,ms,instance\n");
writeFileSync(FAILURES, "");

let stopping = false;
let requests = 0;
let failures = 0;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Browser {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
  }

  // One page as a person sees it: with its redirects, timed as one
  async open(kind, path) {
    const start = Date.now();
    let status = 0;
    let body = "";
    let problem = "";
    try {
      let url = BASE + path;
      for (let i = 0; i < 10; i++) {
        const response = await fetch(url, {
          redirect: "manual",
          headers: {
            cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          },
          signal: AbortSignal.timeout(30_000),
        });
        for (const line of response.headers.getSetCookie()) {
          const [pair] = line.split(";");
          const at = pair.indexOf("=");
          this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
        }
        status = response.status;
        body = await response.text();
        const location = response.headers.get("location");
        if (!location) break;
        url = new URL(location, url).href;
      }
      if (status !== 200) problem = `HTTP ${status}`;
    } catch (error) {
      problem = `${error.message} ${error.cause?.message ?? ""}`;
    }
    requests++;
    const time = new Date(start).toISOString();
    const instance = this.cookies.get(values.cookie) ?? "";
    appendFileSync(
      REQUESTS,
      `${time},${this.name},${kind},${status},${Date.now() - start},${instance}\n`,
    );
    if (problem) this.fail(kind, problem);
    return problem ? null : body;
  }

  fail(kind, problem) {
    failures++;
    const line = `${new Date().toISOString()} ${this.name} ${kind}: ${problem}`;
    console.error(line);
    appendFileSync(FAILURES, `${line}\n`);
  }

  // The session is still the user's
  async check() {
    const body = await this.open("session", "/api/session.json");
    if (body !== null && !body.includes(`"userName":"${this.name}"`)) {
      this.fail("session", `not signed in any more: ${body.slice(0, 200)}`);
      return false;
    }
    return body !== null;
  }
}

async function user(number) {
  // The first sign-ins are spread, as those of people are
  await sleep(number * 300);
  while (!stopping) {
    const account = ACCOUNTS[number % ACCOUNTS.length];
    const browser = new Browser(account);
    await browser.open(
      "sign-in",
      `/Login?userName=${account}&password=${account}`,
    );
    const end = Date.now() + SESSION_MS * (0.5 + Math.random());
    while (!stopping && Date.now() < end) {
      await sleep(500 + Math.random() * 1500);
      await browser.open("page", "/");
      if (!(await browser.check())) break;
    }
    await browser.open("sign-out", "/Logout");
  }
}

await Promise.all(
  Array.from({ length: Number(values.users) }, (_, number) => user(number)),
);
console.log(`${requests} requests, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
