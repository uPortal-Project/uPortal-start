import {
  expect,
  request,
  APIRequestContext,
  BrowserContext,
} from "@playwright/test";
import { config } from "../general-config";
import { Account, grantPermission } from "../ux/utils/local-account-utils";

/*
 * The Redis or Valkey server behind the portal, through control.mjs. Spring
 * Session keeps two keys for each session: the session, and a marker without
 * content that expires when the session does. It keeps the session for five
 * more minutes, so that the portal can still read it when it hears of the end.
 */

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };
declare const Buffer: { from(text: string, encoding: "base64"): object };

/** Where control.mjs takes requests. The specs are skipped without it. */
export const CONTROL = process.env.REDIS_CONTROL_URL ?? "";

const SESSIONS = "spring:session:sessions:";
const USERS =
  "spring:session:index:org.springframework.session.FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME:";

async function control(path: string, data: string[] = []): Promise<string[]> {
  const context = await request.newContext();
  try {
    const response = await context.post<{ lines?: string[] }>(
      `${CONTROL}${path}`,
      { data, timeout: 60_000 },
    );
    if (!response.ok()) throw new Error(await response.text());
    const { lines } = await response.json();
    return lines ?? [];
  } finally {
    await context.dispose();
  }
}

/** Runs a command, such as redis("TTL", key), and returns the answer's lines. */
export async function redis(...command: string[]): Promise<string[]> {
  return control("command", command);
}

export async function stopRedis(): Promise<void> {
  await control("stop");
}

export async function startRedis(): Promise<void> {
  await control("start");
}

/** The id of the browser's portal session. The cookie holds it as Base64. */
export async function sessionId(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies(config.url);
  const cookie = cookies.find(({ name }) => name === config.sessionCookie);
  expect(cookie, `the cookie ${config.sessionCookie}`).toBeDefined();
  return String(Buffer.from(cookie?.value ?? "", "base64"));
}

/** Whether Redis has a session of this id that hasn't ended. */
export async function isLive(id: string): Promise<boolean> {
  const [count] = await redis("EXISTS", `${SESSIONS}expires:${id}`);
  return count === "1";
}

/** Seconds until the session ends, if nothing is requested meanwhile. */
export async function secondsLeft(id: string): Promise<number> {
  const [seconds] = await redis("TTL", `${SESSIONS}expires:${id}`);
  return Number(seconds);
}

/** How many sessions Redis lists for this user. */
export async function sessionsOf(username: string): Promise<number> {
  const [count] = await redis("SCARD", `${USERS}${username}`);
  return Number(count);
}

/** Lets the user's sessions end after this many seconds, or never with -1. */
export async function setTimeLimit(
  admin: APIRequestContext,
  user: Account,
  seconds: number,
): Promise<void> {
  await grantPermission(admin, user.username, "UP_SYSTEM", "MAX_INACTIVE", [
    String(seconds),
  ]);
}
