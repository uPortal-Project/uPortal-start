import base from "./uportal-pw.config";

/*
 * The Shibboleth specs (docs/shibboleth-tests.md). The usual global setup
 * signs in every test user with the portal's own login, which these specs
 * hardly use, and takes longer than they do.
 */
export default {
  ...base,
  testDir: "./shibboleth",
  globalSetup: undefined,
};
