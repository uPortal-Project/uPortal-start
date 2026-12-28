import { test, Browser, BrowserContext, Page, Request } from "@playwright/test";
import { config } from "../../general-config";
import {
  sessionCsrfHeaders,
  trackPortalRequests,
  waitForPortalRequestsToSettle,
} from "./ux-general-utils";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/*
 * Races between two requests of one user, on purpose (MOD-I439,
 * docs/browser-tests.md). Most product bugs that showed up only as a spec
 * passing on a retry were such races: layout saves that overlap, a logout
 * that overlaps a page load, a sign-in that overlaps a background request,
 * saves of the language and of a preference from two tabs. Each was found
 * when two Playwright workers happened to collide.
 *
 * raceTwoSessions() runs a flow in two sessions of one user, repeated for a
 * number of rounds. Each round opens two browser contexts (two browsers of
 * the user), or two pages of one context (two tabs of one browser, which
 * share the session cookie), runs each side's `prepare`, and then starts
 * both sides' `act` together, once both are prepared. Then it compares what
 * `check` expected with what it found, and fails naming the round and each
 * value that differed.
 *
 * With `hold`, the round is ordered instead of simultaneous: the held side's
 * act starts first, the first request of that side that `hold.match`
 * accepts is held in the browser, the other side's act runs to its end, and
 * then the held request goes on. With `staleCookie`, it goes on with the
 * session cookie it had when it was held, as a request the browser had
 * already sent would. Without it, Chromium sends the cookie the browser has
 * when the request is released.
 *
 * Rounds: the spec's default, or TWO_SESSION_ROUNDS when set. The test's
 * timeout grows with the rounds, since each round does the work of a test.
 */

export type SessionIndex = 0 | 1;

export interface Session {
  index: SessionIndex;
  /** "first" or "second", for messages */
  name: string;
  context: BrowserContext;
  page: Page;
}

export type Pair = [Session, Session];

export interface Hold {
  /** The side whose request is held */
  session: SessionIndex;
  /** A description of the request, for messages */
  description: string;
  /** Which request to hold: the first one this accepts after the act starts */
  accepts: (request: Request) => boolean;
  /** Send it with the session cookie it had when it was held */
  staleCookie?: boolean;
}

/** What happened to the held request */
export interface Held {
  url: string;
  /** The session id it was sent with */
  sentSession: string;
  /** HTTP status, or 0 when it failed */
  status: number;
  /** The session id its response set, or "" when it set none */
  setSession: string;
}

export interface Observed {
  expected: Record<string, unknown>;
  actual: Record<string, unknown>;
}

export interface RoundInfo {
  round: number;
  /** Each act's result */
  results: [unknown, unknown];
  /** The held request, when the race holds one */
  held?: Held;
}

export interface Race {
  /** Names the race in messages */
  title: string;
  rounds: number;
  /** Two tabs of one browser, which share the session cookie */
  sameBrowser?: boolean;
  /** Seconds a round may take; the test's timeout is the rounds' sum plus 30 s */
  roundSeconds?: number;
  /**
   * Each side's steps up to the race: for both sides at once, or for two
   * tabs of one browser the first's and then the second's
   */
  prepare: (session: Session, round: number) => Promise<void>;
  /** The two sides' racing steps */
  act: [
    (session: Session, round: number) => Promise<unknown>,
    (session: Session, round: number) => Promise<unknown>,
  ];
  hold?: Hold;
  /** What should hold after the round, and what does */
  check: (sessions: Pair, info: RoundInfo) => Promise<Observed>;
  /** Run after each round, passed or not, while both sessions are open */
  cleanup?: (sessions: Pair, round: number) => Promise<void>;
}

/**
 * For a side's prepare: waits until the page's own requests have finished
 * and reads the session's CSRF token, so that a request the act sends after
 * the start leaves at once, not when its page has settled.
 */
export async function readyToRace({ page }: Session): Promise<void> {
  await waitForPortalRequestsToSettle(page);
  await sessionCsrfHeaders(page.request);
}

/** The rounds to run: TWO_SESSION_ROUNDS when set, else the spec's default. */
export function raceRounds(fallback: number): number {
  const value = Number(process.env.TWO_SESSION_ROUNDS);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const PORTAL_PATH = new URL(config.url).pathname;

/** The portal's session id in this browser context, or "". */
export async function portalSession(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies(config.url);
  const session = cookies.find(
    (cookie) =>
      cookie.name === config.sessionCookie &&
      PORTAL_PATH.startsWith(cookie.path),
  );
  return session?.value ?? "";
}

/** The session id a response sets, or "". */
export async function setSession(response: {
  headersArray():
    | { name: string; value: string }[]
    | Promise<{ name: string; value: string }[]>;
}): Promise<string> {
  const headers = await response.headersArray();
  for (const { name, value } of headers) {
    if (
      name.toLowerCase() === "set-cookie" &&
      value.startsWith(`${config.sessionCookie}=`)
    ) {
      return value.slice(`${config.sessionCookie}=`.length).split(";")[0];
    }
  }
  return "";
}

/** The page's session cookie replaced by `session`, in a Cookie header. */
function withSession(cookieHeader: string, session: string): string {
  const others = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(
      (part) => part !== "" && !part.startsWith(`${config.sessionCookie}=`),
    );
  return [`${config.sessionCookie}=${session}`, ...others].join("; ");
}

function shown(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

/** "key: expected X, got Y" for each key whose values differ. */
export function differences(observed: Observed): string[] {
  const keys = new Set([
    ...Object.keys(observed.expected),
    ...Object.keys(observed.actual),
  ]);
  const lines: string[] = [];
  for (const key of keys) {
    const expected = shown(observed.expected[key]);
    const actual = shown(observed.actual[key]);
    if (expected !== actual) {
      lines.push(`${key}: expected ${expected}, got ${actual}`);
    }
  }
  return lines;
}

/** A promise with its resolve function. */
class Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void = () => {
    throw new Error("not yet set");
  };

  constructor() {
    this.promise = new Promise<T>((resolve) => {
      this.resolve = resolve;
    });
  }
}

/** Resolves once `count` callers have arrived. */
function barrier(count: number): () => Promise<void> {
  let arrived = 0;
  const open = new Deferred<boolean>();
  return async () => {
    arrived += 1;
    if (arrived === count) open.resolve(true);
    await open.promise;
  };
}

interface HeldRequest {
  /** Resolves when the request is held */
  seen: Promise<void>;
  release: () => void;
  /** Resolves when the released request has finished or failed */
  done: Promise<Held>;
}

async function outcome(
  request: Request,
): Promise<{ status: number; setSession: string }> {
  try {
    const response = await request.response();
    if (response === null) return { status: 0, setSession: "" };
    // The browser stores the response's cookie once it has read the response
    await response.finished();
    return {
      status: response.status(),
      setSession: await setSession(response),
    };
  } catch {
    return { status: 0, setSession: "" };
  }
}

/** Holds the first request of the context that the hold accepts. */
async function holdRequest(
  context: BrowserContext,
  hold: Hold,
  timeout: number,
): Promise<HeldRequest> {
  const held = new Deferred<boolean>();
  const released = new Deferred<boolean>();
  const done = new Deferred<Held>();
  let taken = false;
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (taken || !hold.accepts(request)) {
      await route.fallback();
      return;
    }
    taken = true;
    const sentSession = await portalSession(context);
    held.resolve(true);
    await released.promise;
    if (hold.staleCookie) {
      // Chromium ignores a Cookie header given to route.continue(), so the
      // request is sent from Node with the old cookie and its response,
      // cookie and all, is handed to the browser
      const headers = await request.allHeaders();
      headers.cookie = withSession(headers.cookie ?? "", sentSession);
      try {
        const response = await route.fetch<unknown>({
          headers,
          maxRedirects: 0,
        });
        const set = await setSession(response);
        await route.fulfill({ response });
        done.resolve({
          url: request.url(),
          sentSession,
          status: response.status(),
          setSession: set,
        });
      } catch {
        done.resolve({
          url: request.url(),
          sentSession,
          status: 0,
          setSession: "",
        });
      }
      return;
    }
    const finished = outcome(request);
    try {
      await route.continue();
    } catch {
      // The page went away while the request was held
    }
    done.resolve({ url: request.url(), sentSession, ...(await finished) });
  });
  const seen = async (): Promise<void> => {
    try {
      await Promise.race([
        held.promise,
        context.waitForEvent("request", {
          predicate: (request) => hold.accepts(request),
          timeout,
        }),
      ]);
      await held.promise;
    } catch {
      throw new Error(`${hold.description} was never sent`);
    }
  };
  return {
    seen: seen(),
    release: () => released.resolve(true),
    done: done.promise,
  };
}

async function openSessions(browser: Browser, sameBrowser: boolean) {
  const first = await browser.newContext();
  const second = sameBrowser ? first : await browser.newContext();
  const pages = [await first.newPage(), await second.newPage()];
  for (const page of pages) await trackPortalRequests(page);
  const sessions: Pair = [
    { index: 0, name: "first", context: first, page: pages[0] },
    { index: 1, name: "second", context: second, page: pages[1] },
  ];
  return {
    sessions,
    close: async () => {
      await first.close();
      if (second !== first) await second.close();
    },
  };
}

function inRound(race: Race, round: number, step: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(
    `Round ${round} of ${race.rounds} (${race.title}), ${step}: ${message}`,
  );
}

/**
 * Runs the race for its rounds; throws on the first round in which an act
 * failed or the check found a difference.
 */
export async function raceTwoSessions(
  browser: Browser,
  race: Race,
): Promise<void> {
  const roundSeconds = race.roundSeconds ?? 15;
  test.setTimeout(30_000 + race.rounds * roundSeconds * 1000);
  for (let round = 1; round <= race.rounds; round++) {
    const { sessions, close } = await openSessions(
      browser,
      race.sameBrowser ?? false,
    );
    // The round's failure is the one to report; a cleanup that fails after
    // it would otherwise hide it
    let failure: Error | undefined;
    try {
      await runRound(race, sessions, round, roundSeconds * 1000);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    try {
      await race.cleanup?.(sessions, round);
    } catch (error) {
      failure ??= inRound(race, round, "cleaning up", error);
    } finally {
      await close();
    }
    if (failure) throw failure;
  }
}

async function runRound(
  race: Race,
  sessions: Pair,
  round: number,
  roundTimeout: number,
): Promise<void> {
  const prepare = async (session: Session): Promise<void> => {
    try {
      await race.prepare(session, round);
    } catch (error) {
      throw inRound(race, round, `preparing the ${session.name}`, error);
    }
  };
  if (race.sameBrowser) {
    // Two tabs share one session: the second is prepared in what the first
    // left, as a user opens a second tab
    await prepare(sessions[0]);
    await prepare(sessions[1]);
  } else {
    await Promise.all(sessions.map(async (session) => prepare(session)));
  }

  const act = async (session: Session): Promise<unknown> => {
    try {
      return await race.act[session.index](session, round);
    } catch (error) {
      throw inRound(race, round, `${session.name} session`, error);
    }
  };

  let results: [unknown, unknown];
  let held: Held | undefined;
  if (race.hold) {
    const heldIndex = race.hold.session;
    const other = sessions[heldIndex === 0 ? 1 : 0];
    const holder = await holdRequest(
      sessions[heldIndex].context,
      race.hold,
      roundTimeout,
    );
    const heldAct = act(sessions[heldIndex]);
    // A failure of the held side is reported when it is awaited, below
    heldAct.catch(() => false);
    try {
      await holder.seen;
    } catch (error) {
      throw inRound(race, round, `holding`, error);
    }
    const otherResult = await act(other);
    holder.release();
    const heldResult = await heldAct;
    held = await holder.done;
    results =
      heldIndex === 0 ? [heldResult, otherResult] : [otherResult, heldResult];
  } else {
    const ready = barrier(2);
    const [first, second] = await Promise.all(
      sessions.map(async (session) => {
        await ready();
        return act(session);
      }),
    );
    results = [first, second];
  }

  let observed: Observed;
  try {
    observed = await race.check(sessions, { round, results, held });
  } catch (error) {
    throw inRound(race, round, "checking", error);
  }
  const differing = differences(observed);
  if (differing.length > 0) {
    throw new Error(
      `Round ${round} of ${race.rounds} (${race.title}) differed:\n  ` +
        differing.join("\n  "),
    );
  }
}
