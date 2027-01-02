import { test, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { Account, importNamedAccount } from "./local-account-utils";

export type { Account } from "./local-account-utils";

/*
 * Users of a spec's own (MOD-I380). A spec that changes what the portal saves
 * for the user it signs in as, such as the layout or the language, signs in
 * as one of these. With a shared user, a spec that signs in as the same user
 * at the same time sees the change.
 *
 * global-setup.ts imports each one for every worker slot before the first
 * test, one import after another: imports that overlap can deadlock on
 * MariaDB. The worker's parallel index is part of the name, so within one
 * Playwright run against a portal, two workers that run at the same time
 * never sign in as the same one, and neither do two copies of a spec under
 * --repeat-each. Two runs against one portal at once would share them. Each
 * is a local account in no group, so its only tab is Welcome (Bookmarks,
 * Calendar and My Drives).
 */
const OWN_USERS = {
  favorites: "Fay",
  options: "Olive",
  language: "Lena",
  channel: "Cora",
  search: "Sol",
  timeout: "Tess",
  locale: "Lou",
  bystander: "Bea",
  layouterror: "Ella",
  columns: "Cleo",
  customize: "Cam",
  background: "Nina",
  news: "Ned",
  // The two-session races (two-sessions.ts), one user each
  pairsignin: "Pia",
  pairlogout: "Lars",
  pairlayout: "Lia",
  pairtabs: "Tad",
  pairprefs: "Pru",
  pairwindow: "Wim",
} as const;

export type OwnUser = keyof typeof OWN_USERS;

/** The running worker's account of that name. */
export function ownUser(name: OwnUser): Account {
  const username = `e2e-${name}-${test.info().parallelIndex}`;
  return {
    username,
    password: config.users.student.password,
    displayName: `${OWN_USERS[name]} ${username}`,
  };
}

/** Imports every own user for each of the run's worker slots, as admin. */
export async function importOwnUsers(
  admin: APIRequestContext,
  workers: number,
): Promise<Account[]> {
  const accounts: Account[] = [];
  for (const [name, givenName] of Object.entries(OWN_USERS)) {
    for (let slot = 0; slot < workers; slot++) {
      const username = `e2e-${name}-${slot}`;
      accounts.push(await importNamedAccount(admin, username, givenName));
    }
  }
  return accounts;
}
