# HTTP differential replay and security matrix

The replay answers one question for every change to uPortal or its stack: does the portal still
answer every request the way uPortal 5.17 did? It records what 5.17 answers once and keeps the
normalised answers as fixtures in `tests/replay/fixtures/5.17/`. Later builds are compared with
them. A difference fails the check unless it is listed, with its reason, in
`tests/replay/intended-differences.json`. The same run compares who may open what (the security matrix).
This page is for anybody whose change makes the replay fail, or who has to extend it.

It is aimed at changes that the Playwright suite can miss because the page still works:

* Spring 6 drops suffix pattern matching (`/api/groups.json`) and trailing-slash matching
  (`/api/groups/`), and changes how path variables with dots are read;
* Jackson 3 changes defaults such as date formats and property order;
* Tomcat 10.1 and 11 change cookie attributes, URL parsing and error pages;
* Spring Security 5 to 7 change CSRF, security headers, the HTTP firewall and session handling.

## What is requested

The replay sends each request as each quickstart role, in a fixed order, on a portal that `dataInit` has just
filled (the state matters, so the recorder and the replayer both reset the portal first):

| Role | Account |
| --- | --- |
| guest | none (anonymous session) |
| student | `student` |
| staff | `staff` |
| faculty | `faculty` |
| admin | `admin` (Portal Administrators) |

The requests come from two sources.

1. **The route crawl** (`tests/replay/routes.json`). Its routes come from uPortal's servlet-side
   controller mappings, plus the portal URL syntax. uPortal has 34 servlet controller classes, and
   33 are deployed in the webapp (`SoffitRendererController` is not). They are spread over 7
   dispatcher servlets: `/api/*`, `/api/analytics`, `/Login` and `/Logout`, `/health-check`,
   `/f/*` `/p/*` `*.uP` `/index.jsp`, `/layout.json` and `/s/*`. The crawl includes:
   * the read routes of every controller, with real values from the quickstart data, and unknown
     values (`does-not-exist`);
   * path-matching variants: trailing slashes, `.json` and `.xml` suffixes, a dot in the last path
     variable, a path without its required trailing slash;
   * URL parsing cases: a doubled slash, `;` path parameters, encoded dot segments and slashes,
     and a malformed escape;
   * hidden resources (`WEB-INF`, `META-INF`) and static resources;
   * every bundled portlet that does not fetch content from the internet, in the `max` and
     `exclusive` window states, plus one that does not exist;
   * the CSRF probes, which run last. They check that 6.0 refuses unsafe requests that don't have
     the session's token, and check the answers to unusual methods. They use unknown ids and empty or
     invalid bodies, so they don't change any data.
2. **The Playwright suite**. When the reference is recorded, the whole suite runs against 5.17 with a
   network trace (`tests/replay/suite-pw.config.mjs`). `tests/replay/harvest.mjs` then lists every
   request it made to the portal's host, with the role that was logged in at the time, the
   `Accept`, `X-Requested-With` and `Content-Type` headers, and the number of tests that made it.
   The replay records page views (`isPageView` in `tests/replay/lib.mjs`). Login and logout requests and
   requests with a CAS ticket in them are left out, because the security checks cover login. GET
   requests that name something by a generated id (`local.22`, `14.admin`, `/permissions/13/`,
   `pP_portletId=97`) are in the list, but they aren't replayed. The report counts them.

   The answer to a request can depend on the ones before it: the portal redirects to the canonical URL at
   most 5 times in a row, and counts in a cookie. `redirects` in `suite-requests.json` sets that count
   before a request, where the list alone doesn't lead to it.

## What is compared

For each request:

| Part | Compared as |
| --- | --- |
| Status | exactly |
| Redirect target | `Location`, made relative to the portal host |
| Headers | `Content-Type` with its charset, `Content-Encoding`, `Cache-Control`, `Pragma`, `Expires`, `Last-Modified` and `ETag` (shape only), `Vary`, `Allow`, `WWW-Authenticate`, the CORS headers, and the security headers (`X-Frame-Options`, `X-Content-Type-Options`, `X-XSS-Protection`, `Strict-Transport-Security`, `Content-Security-Policy`, `Referrer-Policy`, `Permissions-Policy`, and the `Cross-Origin-*` headers) |
| Cookies | the name of each `Set-Cookie`, whether its value is empty, and its attributes (`Path`, `HttpOnly`, `Secure`, `SameSite`, `Max-Age`, whether `Expires` is set) |
| JSON bodies | parsed, keys sorted, volatile values masked |
| HTML bodies | an outline: one line per element that has an id, a landmark tag (`form`, `input`, headings, `nav` and so on), a stylesheet or external script, or a portal class (`up-*`, `portlet`, `region` and so on); with its classes, `name`, `type`, `method`, `action`, `href` and `src` (path and parameter names only), and the text of titles, headings and buttons |
| Other bodies | a hash and the length rounded up to 64 bytes |

### Masks

The values below differ between two runs of the same build, so they are replaced before the
comparison. `tests/replay/lib.mjs` gives the reason for each one:

* session ids (`JSESSIONID`, `;jsessionid=`), which are random per session;
* CAS tickets (`ST-`, `TGT-`, `LT-` and so on) and CAS login-flow execution keys, which are random
  and single-use;
* UUIDs, which are generated;
* the salt and hash of a password that uPortal 6 stored (`{pbkdf2-sha256-600000}...` in the export
  of a user). The salt is random. The algorithm, the iterations and the length still show;
* the host and port of the portal, also inside other URLs, which become `{origin}`;
* jQuery's `_=<time>` cache-busting parameter;
* transient portlet subscribe ids (`search.ctf1`), which count up in the order portlets render on
  parallel threads;
* the names of aggregated skin resources, which are hashes of their content;
* dates and times. In JSON strings, headers and HTML, every digit becomes 9, so a changed format
  still shows. HTTP dates become `{http-date}`. In JSON, so does an RFC 1123 date with a one-digit
  day, which java.time writes on days 1 to 9 (the health check's time). A header date must keep
  its two-digit day. JSON numbers between the years 2000 and 2100 in milliseconds become
  `{epoch-ms:number}`, so a switch from numbers to strings still shows;
* `ETag` values, which hash the body or the size and modification time of a deployed file. The
  tag's length and whether it is weak are compared;
* the signed token from `/api/v5-1/userinfo`, whose header and claims are compared without its
  times and signature;
* the health checks' response times and memory figures, and the session key;
* arrays that 5.17 builds from hash sets (groups, permission assignments, entity search results,
  marketplace entries, portlet lists), which are sorted first;
* two values that 5.17 itself returns differently from run to run: the marketplace's random
  sample of related portlets (only its size is compared), and the names of permission targets, which
  5.17 looks up by a number that a group and a portlet can share;
* cookie values, which are never stored.

### Renamed classes

uPortal 6.0's own pages use the class names of Bootstrap 6, such as `btn-solid theme-primary` in place of
`btn-primary`. Two lines of an outline that differ only by such a new name count as equal
(`RENAMED_CLASSES` in `tests/replay/lib.mjs`). A portlet that keeps the old name is equal too, and a
change back to an old name shows.

### Generated ids

5.17 imports the files of each entity type in parallel, in the order the file system lists them
(`JaxbPortalDataHandlerService` with `ConcurrentDirectoryScanner`). So the ids of users, groups,
portlets, portlet types and entity types differ between two machines that import the same data. So
do the user part of layout node ids (`u26l1n210` on one machine, `u22l1n210` on another) and every
list that 5.17 orders by those ids, such as the fragments in a page and the portlets in a category.
A new GitHub runner image can list the files in another order too: the same uPortal build gave the
IPerson entity type the id 14 on one image and 13 on the next. The replay handles this in four ways:

* layout node ids in recorded URLs get this portal's user part before they are sent. It comes
  from the role's own `layout.json` and welcome page, which the crawl requests first anyway, by
  the portlet's fname, or else by the node part;
* generated ids in responses are masked: `u{id}l1n210`, `local.{id}`, `PORTLET_ID.{id}`,
  `{type}.local.`, the entity type of every `principalString` (`{type}.admin`), Pluto namespaces,
  and numeric `id`, `chanID`, `typeId` and similar fields;
* lists of objects in JSON, and the lines of an HTML outline, are compared without their order;
* requests that name a generated id are not replayed (see above), and the crawl names groups by
  their PAGS key (`pags.Authenticated Users`).

With these rules in place, the replay does not report a change in how ids are generated, or a change in the order
of an id-ordered list.

The masks are applied again to the recording when comparing, so a mask added later works without
a re-record. A mask has to give the same result when it runs twice.

When recording, the 5.17 portal replays its own recording against itself after another reset. That
self-check must pass. When it fails, a value needs a mask.

## Security checks

* **Security matrix** (`fixtures/5.17/security-matrix.json`): for every crawled route and
  every role, the status and its auth outcome (`allowed`, `redirect-to-login`, `redirect`,
  `unauthorized`, `forbidden`, `not-found`, `method-not-allowed`, `client-error`, `server-error`).
  The replay checks each cell. A changed cell is unexplained unless the registry lists the status
  or location difference for that request (a redirect's outcome depends on where it points).
* **Local accounts**: every local account with a password in the 5.17 data (`admin`, `student`,
  `staff`, `faculty`, `developer`, each with the password hash that 5.17 wrote) must still log in
  with its password and be refused with a wrong one. This is checked both through uPortal's own
  `/uPortal/Login` and through the CAS login form. uPortal-start no longer deploys CAS. The CAS
  logins are refused now, and the registry says why.
* **Session cookie**: the attributes of the cookies the portal sets when a user logs in.
* **Security header snapshot**: the security headers and cookies of representative pages, for
  guest and admin.

## Expected answers

A request with `expect` in `routes.json` has to get exactly that answer from 6.0, such as `403 forbidden`.
It isn't compared with 5.17, and no recording has it. These are:

* the writes without the session's CSRF token, for every role: 403. 6.0 needs the token on every unsafe request,
  under `/api` as well as for portal POSTs such as portlet actions (MOD-I130).
  `PortalCsrfSecurityRequestMatcher` has the exceptions: `/Login`, `/Logout`, the OIDC endpoints and
  `/api` requests with a Bearer token;
* a GET of `/api/updatePermission`, which takes POST only: 404;
* a guest's GET of the ratings of a portlet that a guest may not see: 404;
* the POST that creates a portlet list for the later requests. It sends the session's CSRF header like the
  portal's own scripts (`"csrfHeader": true`), with the token from the last page the session loaded: 201.

The recording of 5.17 has one kind of write, a portlet action with a valid token. It and the HEAD, OPTIONS
and TRACE probes are compared with 5.17.

## Intended differences

`tests/replay/intended-differences.json` lists the differences that are reviewed and intended.
Each entry matches requests by `path` (a glob in which `*` matches anything), and optionally by
`roles`, `method` or `methods`, `set` (`crawl` or `suite`) and `status`, the status the request
answers now. It matches one kind of difference by `field`:
`status`, `location`, `header:<name>`, `cookie:<name>`, `body`, or a glob of these. Optional
`from` and `to` values must match exactly, so a later change of the new value is reported again.
`fromMatch` and `toMatch` are regular expressions for long values, and `detail` is a regular
expression that every changed line of a JSON or HTML body must match. A body that changed for more
than one reason, such as a guest page with the CSRF meta tags and the new Sign In link, is
explained when every changed line matches the `detail` of some entry. The report shows at most 40 lines
of a body without an entry, but all changed lines are judged. An entry with `security`
instead of `path` matches a change in the security checks by its path, such as
`logins.admin.cas.password`.

Every entry has these fields:

| Field | Meaning |
| --- | --- |
| `reason` | why the difference is intended |
| `log` | where it comes from: a number in uPortal's `docs/developer/change-register.md`, or the subject of the commit |
| `visible` | whether a user, an admin or an API client sees the change |
| `upgrading` | the heading of the section in uPortal's `docs/UPGRADING-6.0.md` that tells adopters about it. Required when `visible` is true and for lost access |
| `where`, `whereReason` | for an entry that applies only on some machines, where it applies and why |

```json
{
    "id": "api-unmapped-404-status",
    "path": "/uPortal/api/*",
    "field": "status",
    "from": 405,
    "to": 404,
    "reason": "An unmapped GET under /api answered 405 on 5.17 ...",
    "log": "uPortal \"refactor(mvc): map servlet controllers with requestmappinghandlermapping\"",
    "visible": true,
    "upgrading": "Servlet controllers are mapped by RequestMappingHandlerMapping"
}
```

## Rules

`tests/replay/evaluate.mjs` applies these rules, and `tests/replay/evaluate.check.mjs` shows each
of them failing a run with a seeded violation (the job "Replay rules" of the workflow runs it).

1. **No privilege gain.** A request that 5.17 did not serve (401, 403, 404, 405, or a redirect to
   the login page) and that is served now (a 2xx answer) fails the run. No registry entry can
   excuse it, in the crawl, in the suite's requests or in the security matrix.
2. **Lost access is a breaking change.** A request that 5.17 served and that is not served now
   fails unless the registry entry for its status gives an UPGRADING-6.0.md section.
3. **Adopters can read about visible changes.** An entry with `"visible": true` names its
   UPGRADING-6.0.md section in `upgrading`. In CI the replay job checks out that file from the
   uPortal ref it built and fails when the section does not exist (`--upgrading`).
4. **Stale entries fail.** An entry that doesn't match any difference fails the run, unless `where` and
   `whereReason` say on which machines it applies. The reference's own self-check skips this rule
   (`--self-check true`), because nothing is expected to differ there.
5. **Every other difference fails**, and each mask that hides one is backed by evidence (see
   "Unreported changes").
6. **An expected answer decides alone.** A request with `expect` fails the run with any other answer, and
   when it isn't sent. No registry entry can excuse it.

## Unreported changes

The masks and the order-free comparisons hide some differences on purpose. Each says in
`tests/replay/lib.mjs` which run showed that 5.17 itself varies there ("Seen:") or that the value
is random or the time by design. The replay does not report a change in:

* generated ids: user, group, portlet, portlet type and entity type ids, the user part of layout
  node ids, Pluto namespaces, transient subscribe ids (`ctf`);
* the order of lists of objects in JSON, and the order of elements in a page;
* the order of the Set-backed APIs: groups, permission assignments, entity children and search
  results, marketplace entries and their categories, portlet lists;
* the values of dates and times (their format is still compared), of the health checks'
  measurements, of the session key and host name, and of the userinfo token's times;
* permission target names (5.17 names them ambiguously), the marketplace's related portlets
  beyond their number, and the calendar demo's answers for one day;
* the names of aggregated skin resources, which follow the build (their pages are compared);
* session ids, CAS tickets, UUIDs and cookie values;
* the order of a cookie's attributes, and how a cookie is deleted: with `Max-Age=0`, or with an
  `Expires` in the past. A cookie that should be deleted and isn't still fails;
* requests that are not replayed (see "What is requested").

## Running it

You need a portal that `dataInit` has just filled, and Node.js (`npm ci`).

```bash
./gradlew portalInit tomcatStart                  # or: tests/replay/portal.sh reset .
node tests/replay/replay.mjs replay --origin http://localhost:8080
```

The report goes to `build/replay/report.md` (and to the job summary on GitHub Actions, with an
error annotation for every unexplained difference). `build/replay/actual.json` holds everything
the replay saw. The exit status is 1 when there are unexplained differences. A replay takes a few
minutes. Requests run one after another, because some of them change state that later ones see
(who is online, say).

`tests/replay/portal.sh reset <checkout> [gradle args]` stops Tomcat, empties HSQLDB, runs `dataInit`,
starts Tomcat and waits for the portal. Run it before every replay, because a replay changes state (it
logs users in, and the Playwright requests render portlets). The script does two things that a reset by
hand can miss:

* It deletes the database first. `dataInit` creates uPortal's tables again and keeps those that a
  portlet creates when it starts. NotificationPortlet then fails on its own foreign key, and the
  emergency alert is missing.
* It waits for `/uPortal/health-check`, then for every portlet to register, and then
  `PORTAL_SETTLE_SECONDS` (30) more. When you record 5.17, don't open a page while the portlets start,
  because the recording has to have every portlet.

[CI](developer/ci-jobs.md) says when the workflow **HTTP replay** (`replay.yml`) runs.

## Recording the reference

The reference is the last commit of uPortal-start before 6.0, `2a519ad7f`: uPortal 5.17.9
(`uPortalVersion` in its `gradle.properties.example`) on Tomcat 8.5, Gradle 6.9.4 and Java 11. Gradle 6.9.4 can't run
on JDK 21, so recording needs a JDK 11 as `JAVA_HOME`. The portal under test runs on JDK 21.
Recording is never run implicitly. To re-record, run the **HTTP replay** workflow by hand with
`record` checked (this needs the workflow on the default branch). Check `commit` too to have the run
commit the fixtures to the branch (never to the default branch).

The suite's global setup (`tests/global-setup.ts`) signs in a user and imports others that exist for
uPortal 6.0 only, and stops on 5.17 before the first spec. The suite's requests are then missing.
Skip those users in the global setup for a recording. The workflow only warns when specs fail, so
compare the number of requests in the new `suite-requests.json` with the old one before you commit
it.

The record job:

1. checks out that commit (or `reference-ref`) next to this checkout, and runs `portalInit` and
   `tomcatStart` there;
2. runs this checkout's whole Playwright suite against it with network traces, and harvests the
   requests;
3. resets that portal, then records the crawl, the suite's requests and the security checks into
   `tests/replay/fixtures/5.17/`;
4. resets it again and replays the recording against it (the self-check, whose report is
   kept as `self-check.md`);
5. uploads the fixtures as the `replay-fixtures-5.17` artifact.

Requests with `expect` are left out of the recording. Of these, 5.17 gets only the POST that creates a
portlet list.

Re-record after changing `routes.json` or a normaliser in `lib.mjs` (then bump
`NORMALISER_VERSION`; a replay refuses fixtures from another version), or when the Playwright
suite gains specs whose requests should be covered. Review the fixture diff like code: a
recording replaces the reference.

To record locally against a 5.17 portal of your own (uPortal-start at `2a519ad7f` on port
8080):

```bash
npx playwright test --config=tests/replay/suite-pw.config.mjs   # with PORTAL_BASE_URL if not 8080
node tests/replay/harvest.mjs build/replay/suite-results build/replay/suite-requests.json http://localhost:8080
tests/replay/portal.sh reset ../uPortal-start-5.17
node tests/replay/replay.mjs record --origin http://localhost:8080 --suite build/replay/suite-requests.json
```

## Faults that the replay catches

Each of these was put into a portal that passes without it. The replay failed each time:

| Fault | What the replay reported |
| --- | --- |
| Suffix and trailing-slash matching turned off for `/api` | 28 requests and 22 cells of the matrix. `/api/session.json/` answered 405 where 5.17 answers 200. |
| The session cookie without `HttpOnly` | 3 requests and 2 security checks |
| Another date format in the JSON of a portlet list | 4 requests, also from the suite |
| Method security turned off for `/api` | 35 requests and 35 cells. A registry entry that tried to excuse them didn't help, because of rule 1. |

uPortal's `META-INF/context.xml` (`useHttpOnly`) decides about `HttpOnly`. It takes precedence over
`WEB-INF/web.xml` and over Tomcat's `conf/context.xml`, so look there first when that check fails.

The replay runs on HSQLDB and without a browser. It doesn't cover other databases.

## Route sources

The crawl was built from a survey of every `@RequestMapping` (and `@GetMapping`, `@PostMapping`
and so on) on uPortal's servlet-side controllers, the servlet mappings in `web.xml`, and the
dispatcher contexts in `uPortal-webapp/src/main/resources/properties/contexts/servlet/`. These details
matter when you extend it:

* `/api/*` is a `DispatcherServlet` with `<mvc:annotation-driven/>`. Spring doesn't match file
  extensions or a slash at the end. uPortal's `TrailingSlashConfiguration` takes the slash off,
  except for the collection of portlet lists.
* `/api/analytics` and `/api/analytics/level` are exact mappings of a separate dispatcher, so
  `/api/analytics/` goes to the `/api/*` dispatcher instead.
* Spring Security has one URL rule, `intercept-url pattern="**" access="permitAll"`.
  Authorization happens in the controllers and through `@PreAuthorize`, `@PostAuthorize` and
  `@PostFilter`, so the matrix has one cell per route and role.
* `/api/updatePermission` takes POST only. The crawl's GET of it answers 404.
