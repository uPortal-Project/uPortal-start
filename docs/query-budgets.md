# Query-count budgets

`tests/query-budget/run.sh` counts the SQL statements uPortal runs for each of a set of key
requests and compares them with the budgets in `tests/query-budget/budgets.json`. It catches the
N+1 queries and lost fetch joins that a Hibernate upgrade (4.3 → 5.2 → 6 → 7) commonly brings,
which no functional test notices until a portal is slow under load.

## How statements are counted

Only the deployed test portal changes; the overlay, the WAR and every production setting stay as
they are, and the next `tomcatDeploy` or `portalInit` removes the instrumentation. The script:

1. copies [p6spy](https://github.com/p6spy/p6spy) 3.9.1 (pinned by SHA-256) into
   `.gradle/tomcat/webapps/uPortal/WEB-INF/lib` and adds a `spy.properties` that logs each
   executed statement through slf4j;
2. points uPortal's connection (`hibernate.connection.driver_class` and `.url` in
   `${portal.home}/uPortal.properties`, which the portlets do not read) at p6spy's driver, which
   wraps the real one;
3. logs those statements to `logs/portal/sql.log` as `<time>|<thread>|<category>|<sql>`;
4. starts Tomcat and runs `tests/query-budget/query-budget.mjs`.

A request's statements are the ones its Tomcat thread (`http-nio-*`) and the portlet threads it
starts (`uP-PortletExec-*`) log while it runs. Background jobs (event flushing, aggregation and
the other scheduled tasks on `uP-TaskExec-*`, `uP-TaskSched-*` and `uP-LockExec-*`) and the cache
removals between servers (`uP-CacheInvalidation*`) are not counted. The connection pool's check of a
connection isn't either: the pool runs it on any thread that borrows a connection, when the last check
is some time ago. Plain JDBC (the layout, group and permission stores) is counted as well as
Hibernate's statements.

Each request is made three times in a row: `first` is the count of the first time and `warm` the
count of the third, once the caches are filled. The requests always run in the same order after a
warm-up request, so `first` is repeatable too.

## Budgets and tolerance

A count may exceed its budget by 10 %, and at least by 2 statements. More than that fails. When
a count drops below 80 % of its budget minus 2, the run prints a note to lower the budget (a
ratchet).

| Request | Path |
| --- | --- |
| `guest-welcome` | `f/welcome/normal/render.uP` as guest |
| `guest-search` | `api/v5-0/portal/search?q=cartoon` |
| `student-login`, `admin-login` | `Login?userName=...`, landing on the home page (a new session each time) |
| `student-home`, `admin-home` | the home page |
| `student-layout-json` | `api/v4-3/dlm/layout.json` |
| `student-portlet-registry` | `api/v4-3/dlm/portletRegistry.json` |
| `student-portlet-list` | `api/portlet-list/` |
| `student-maximized-portlet` | `p/what-is-uportal/max/render.uP` |
| `admin-portlet-manager`, `admin-groups-manager` | the admin portlets, maximised |
| `admin-permission-assignments` | `api/permissionAssignments?owner=UP_ERROR_CHAN&activity=VIEW` |
| `admin-people-search` | `api/v5-0/portal/search?q=steven&type=people` |

## Running it

```bash
./gradlew portalInit                 # Tomcat stopped, HSQLDB running
tests/query-budget/run.sh            # compare with budgets.json
tests/query-budget/run.sh --record   # write the observed counts to budgets.json
```

Results are in `build/query-budget/results.txt`, with the statement log next to them. A change
that is meant to add statements updates `budgets.json` in the same commit, with the reason in
the commit message. `.github/workflows/integration.yml` runs the check (job `query-budgets`) in each
of its runs, against uPortal built from source ([CI](developer/ci-jobs.md) says when it runs). A
failure prints the observed counts as JSON, in the format of `budgets.json`.

## Growth

The budgets are for a portal with little data. A request that runs a few statements for each
portlet, person or group passes there and is slow on a large site. `tests/query-budget/growth.sh`
looks for those. It measures some requests with 10 generated portlets, a group of 10 people and 10
other groups. The group has a permission on each of those, and each has one on it. Then it imports
more until there are 310 of each, and measures again. Tomcat is started before each of the two, so
both begin with empty caches.

The check looks at the difference between the two, and measures no times. For each
request it compares the statements of the first call, those of the third call (warm) and the bytes
of the answer:

| Request | First call | Warm | Bytes |
| --- | --- | --- | --- |
| `student-login`, `admin-login` | + 10 | + 5 | not measured |
| `student-portlet-registry` | + 1.1 for each portlet, + 10 | + 5 | + 700 for each portlet |
| `student-search`, `admin-portlet-manager` | + 10 | + 5 | + 50 for each portlet |
| `admin-large-group` | + 10 | + 5 | + 400 for each person |
| `admin-group-permissions` | + 10 | + 5 | + 350 for each group |
| `admin-group-permission-holders` | + 1.1 for each group, + 10 | + 5 | + 350 for each group |

The bytes may also grow by 2,000 in each row. The registry reads the categories of each portlet
with a statement of its own, and the list of who has permissions on a group reads the permissions of
each of them. Both are known and allowed.

The registry, the large group and both lists of permissions have to grow by at least 100 bytes for
each portlet, person or group. If they don't, the import didn't work, and the check fails. The search
and the portlet manager show one page, so their answers have to list a portlet. The check also fails
if no request counts a statement.

Each generated portlet has 8 preferences, more than most have. That way 310 portlets need as many
entries in the caches of the preferences as a site with many more portlets. When a cache is too
small, the warm calls read the portlets from the database again and the check fails.

```bash
tests/query-budget/run.sh            # first: it sets up the statement log
tests/query-budget/growth.sh         # leaves the generated data; ./gradlew dataInit removes it
```

The result is in `build/query-budget/growth.txt`, the statements of the two runs in
`growth-small.log` and `growth-large.log` next to it. The job `query-budgets` runs it after the
budgets. A change that is meant to add statements for each portlet, person or group changes the
limits in `tests/query-budget/growth.mjs`, with the reason in the commit message.
