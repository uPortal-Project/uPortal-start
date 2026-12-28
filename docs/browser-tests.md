# Writing browser and API tests

This page is for anybody who adds or changes a Playwright spec in `tests/`. It says which user a
spec signs in as and how to test a pair of sessions that overlap. It also covers known defects and
the specs of the administration tools. The [README](../README.md#how-to-run-integration-tests) says
how to run the suite. Other browsers, accessibility and screenshots have [suites of their
own](browser-a11y-tests.md).

## Folders

| Folder | What is in it |
| --- | --- |
| `tests/api` | Requests without a browser |
| `tests/ux/smoke`, `auth`, `skin`, `i18n` | Pages, layout, sign-in and languages, which concern every user |
| `tests/ux/portlets` | One spec for each portlet. `portlet-modes.spec.ts` opens every published portlet in each mode that it declares, maximized and in normal state, and checks that it renders without an error, apart from the exceptions listed in the file. |
| `tests/ux/admin` | The administration tools |
| `tests/ux/utils` | The helpers that this page names |

A new portlet in `data/` needs a row in `tests/ux/portlets/portlet-modes.data.ts`, or
`portlet-modes.spec.ts` fails.

`npm run lint` checks the types, asks for a type on everything (`type-coverage` at 100 %) and runs
ESLint. `npm run format` formats the files.

## Users

Spec files run in parallel, by default on half of the CPU threads. A spec that changes what the
portal saves for its user, such as the layout or the language, must not sign in as a shared user
(`config.users` in `tests/general-config.ts`). Another spec that signs in as that user meanwhile
sees the change, or overwrites it with its older copy of the layout. Choose the user like this:

| The spec | Its user |
| --- | --- |
| only reads pages | `config.users.student`, `staff`, `faculty` or `admin` |
| changes its user's layout, language or preferences | `ownUser("<name>")` from `own-users.ts` |
| changes an account, a password or permissions, or needs a user who has never signed in | a new account from `importLocalAccount()` in `local-account-utils.ts` |

To add an own user, add a name to `OWN_USERS`. `tests/global-setup.ts` imports an account
`e2e-<name>-<slot>` for each worker before the first test, and signs each in once. The slot is
Playwright's `parallelIndex`, so parallel workers and the copies that `--repeat-each` makes never
share an account. A retry gets the same account again. For that reason a test sets up its own start
state. When a second run uses the same portal in parallel, the runs do share the accounts.

These accounts are in no group. They have one tab, Welcome, with Bookmarks, Calendar and My Drives. They
aren't in `data/quickstart`, because a change there also changes the reference of
[the migration equivalence check](migration-equivalence.md). The global setup imports them one after
the other, because imports of new users that overlap can deadlock on MariaDB.

A few specs still change a shared user, the `developer`. `pluto-testsuite.spec.ts` adds a tab, because
the portlets of that test suite are for the group Portal Developers. `api/reset-my-layout.spec.ts`
resets the layout, and `smoke/reset-my-layout.spec.ts` changes the language. Use an account of your own
in a new spec.

## Waiting for the page

Sign in with `loginViaUrl()`. It returns once the page's own requests to the portal have finished.
Call `waitForPortalRequestsToSettle(page)` before you leave a page for a `/p/<fname>` URL, so that
requests of the earlier page don't overlap with the new one. In 5.17 such a request could make the new
page render without its portlet. In 6.0 each request has its own choice of portlet (MOD-I56).
`openPortlet()`,
`clickToNavigate()` and `clickToLoad()` in `ux-admin-utils.ts` do this for you.

A component that reloads the page after a save needs a wait for that `load` event. Otherwise the next
`page.goto()` runs into the reload and ends with `net::ERR_ABORTED`.

In CI, a test that fails and then passes on a retry fails the run (`failOnFlakyTests`). The retry is
only there to record a video and a trace.

## Races between sessions

Requests from different tabs or browsers of one user can overlap in the portal, such as when both save
the layout. `raceTwoSessions()` in `tests/ux/utils/two-sessions.ts` makes them overlap on purpose:

```ts
await raceTwoSessions(browser, {
  title: "two languages",
  rounds: raceRounds(3),
  prepare: async (session) => {
    await loginViaUrl(session.page, user);
    await readyToRace(session);
  },
  act: [
    async ({ page }) => save(page, "fr_FR"),
    async ({ page }) => save(page, "es_ES"),
  ],
  check: async (sessions, { results }) => ({
    expected: { first: 200, second: 200 },
    actual: { first: results[0], second: results[1] },
  }),
});
```

* Each round prepares both sides, starts both `act` functions together and compares `expected` with
  `actual`. The error message has the round and each value that differed.
* The sides are two browsers of the user. With `sameBrowser: true` they are two tabs of one browser,
  which share the session.
* `readyToRace()` waits for the page and reads the CSRF token first. Both requests then leave at the
  start.
* The environment variable `TWO_SESSION_ROUNDS` sets the number of rounds. A normal
  run has 3. Use 20 to look for a rare race or to test a fix for one.
* `hold` puts a round in order: a request of one side waits until the other side is done. With
  `staleCookie` it then goes on with the session id that it had before. Chromium ignores a `Cookie`
  header given to `route.continue()`, so the helper sends that request from Node and hands the
  answer to the browser.
* The helper prepares two tabs one after the other. When both open the first page of a new browser at
  once, both run the portal's cookie check, and one can end up without the Sign In button.

A new spec should expect this of the portal:

* Each session has a copy of the user's whole layout and saves all of it. The last save replaces the
  earlier one, even when they don't overlap in time. An edit of another session is lost unless the
  user signed in somewhere in between, because each sign-in makes the user's other sessions load the
  layout again. `two-session-layout.spec.ts` checks what holds.
* The status is 4xx for a change to a tab that was lost this way (`two-session-tab-rename.spec.ts`).
* A page load that a sign-out overtakes ends on the portal's home page, or finishes without the portlets
  that had not rendered yet (`SignOutDuringRenderFilter` in uPortal, `logout-page-load-race.spec.ts`).

## Known defects

A spec can assert broken behavior, so that a fix shows up. Give that assertion the message of
`defect()` from `tests/ux/utils/known-defect.ts`, with the area from the table below and what the test
has to expect after the fix. The assertion fails once the defect is fixed, and its message says what to
change.

| Area | Defect | Spec |
| --- | --- | --- |
| Skins | With "Dynamic Skins" on, the page has no style sheet of the skin. The portlet Dynamic Respondr Skin compiles LESS, and `defaultSkin` is SCSS (MOD-I619). Its form is on the page twice. The colors show even while the option is off, because Bootstrap 5 has no class `hidden`. | `dynamic-skin.spec.ts` |
| Tenants | Removing a tenant leaves its fragments and groups behind, because the portal can't delete those types (MOD-I620). | `tenant-manager-changes.red.spec.ts` |
| Permissions, Directory | A directory search with `*` finds nobody, although the label of the field offers it (MOD-I621). | `directory.spec.ts` |
| Entity picker | The older `entity-selector` flow doesn't let a stored choice be taken out. The picker of the admin pages does (MOD-I622). | `entity-picker.spec.ts` |

## Red specs

Normal runs leave out a file called `*.red.spec.ts` (`testIgnore` in `tests/uportal-pw.config.ts`). Set
`RUN_RED_SPECS=1` to run it. A file gets this name for one of these reasons:

* It shows behavior that the portal doesn't have, and fails. `two-session-layout-lost-edits.red.spec.ts`
  expects that no layout edit is lost. The portal keeps the last save on purpose, so this file is a
  record of that, and it is meant to fail.
* It passes and leaves data behind that other specs would see. `tenant-manager-changes.red.spec.ts` is
  one. The Integration workflow runs it by name after the rest of the suite.

A spec for a bug that you are about to fix doesn't need this. Commit it with the fix.

## Administration tools and portlets

* **Page objects.** Each tool has a class in `tests/ux/admin/pages` (or a `*.page.ts` next to the
  spec in `tests/ux/portlets`) with its selectors. The spec itself uses roles, labels and texts.
  When a portlet becomes an admin page (`docs/developer/admin-pages/README.md` in uPortal), only the
  page object changes. `isAdminPage()` tells the two apart. `admin-pages.spec.ts` checks what all
  admin pages share.
* **Permissions.** `grantPortlet()` lets one account open one tool. The account doesn't have to join
  Portal Administrators, so the spec also shows that the permission is enough.
* **Portlets of a spec's own.** `publishPortlet()` in `published-portlets.ts` publishes a portlet with a
  name from `uniqueFname()`, for administrators only. Delete it in `afterEach` with `deletePortlet()`.
  `TEXT_PORTLET` is for specs that need any portlet.
* **Caches.** Don't empty all caches of the portal in a spec. It slows down the specs beside it.
* **SQL in a spec.** [G-index](g-index.md) also audits the statements that the suite runs. A `LIKE` on a
  large table counts as a finding on PostgreSQL. Use a range (`between 'x' and 'xz'`).

## Check that a new spec can fail

Break the feature in your deployed portal, such as with a changed JSP under `.gradle/tomcat/webapps`,
and run the spec. It has to fail at the assertion that is about the feature.
`tomcatDeploy` puts the original back. To look for a test that fails at random, run it with
`--repeat-each=10 --retries=0`.
