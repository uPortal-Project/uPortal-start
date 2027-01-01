# G-index: large-campus workload and index audit

G-index answers one question for the uPortal 6.0 schema: does every index a high-traffic portal
needs exist, and which indexes cost writes without serving a query? This page is for anybody who
changes uPortal's tables, queries or indexes. Its last part lists [the index
changes](#index-changes) that G-index has led to and those that are still open.

For one database (PostgreSQL 18 or MariaDB 12.3), `tests/db/gindex/gindex.sh`:

1. starts the database with statement statistics on (`pg_stat_statements` and `auto_explain` on
   PostgreSQL, `performance_schema` on MariaDB);
2. deploys every overlay against it and runs `dataInit`;
3. starts the portal, has the quickstart `student` customize their layout through the layout API
   (a new tab with two columns, a favorite), stops the portal and reads that layout as the template
   for generated users. The student's layout is then reset to the one the Playwright specs
   expect;
4. generates a synthetic campus with a seeded generator and bulk-loads it (`COPY` on PostgreSQL,
   `LOAD DATA` on MariaDB), with foreign keys on, then positions every ID generator and counter
   above the new keys and analyzes the tables;
5. starts the portal and runs the workload: the portal's own start, the whole Playwright suite, the
   browsing and login driver, and the analytics jobs the portal schedules (raw-event aggregation,
   the raw-event and event-session purges and the expired-cookie purge, set to run every ~20 s);
6. audits the captured statements, their executed plans and every index.

```bash
tests/db/gindex/gindex.sh postgres-18                       # 1/100 campus, as the push set in CI
tests/db/gindex/gindex.sh --scale 0.05 --duration 600 mariadb-12.3
tests/db/gindex/gindex.sh --keep postgres-18                # keep the loaded database ...
tests/db/gindex/gindex.sh --reuse --no-suite postgres-18    # ... and re-run workload and audit on it
tests/db/gindex/gindex.sh --reuse --ddl change.sql postgres-18   # try an index change
tests/db/gindex/gindex.sh --reuse --fault drop-index:idx_upp_prefs_id postgres-18   # must fail
```

`--reuse` starts the webapps already deployed in the checkout, and each is built with one vendor's
JDBC driver: after a run on another vendor, run `./gradlew -PdbVendor=<vendor> tomcatDeploy` first.
`gindex.sh --help` lists the options. It needs what `tests/db/harness.sh --full-suite` needs, that is
Docker, a JDK 21, `npm ci`, Chromium for Playwright, and Python 3 (standard
library only). Everything a run writes is in `build/g-index/<vendor>/`: `load.md` (rows and seconds
per table), `workload.md` (what ran, and how often each analytics job's statements did),
`summary.md` and `findings.json` (the audit), the Playwright and driver logs and, on PostgreSQL,
`plans.jsonl` (every executed plan).

## The synthetic campus

Scale 1 is a campus of 100,000 people. `--scale` takes a fraction of it.

| Data | Scale 1 | Push set (0.01) |
| --- | --- | --- |
| Local accounts (`UP_PERSON_DIR`, five attributes each); 80 % students, 8 % faculty, 12 % staff | 100,000 | 1,000 |
| Users who have logged in (`UP_USER`, `UP_USER_PROFILE`); the other 10 % log in for the first time during the workload | 90,000 | 900 |
| Users with a customized layout: the template's DLM rows (own tab, columns, `dlm:positionSet`, favorites), stylesheet preferences and two portlet entities with preferences | 27,000 | 270 |
| Local groups, nested five deep (Everyone, colleges, departments, courses, sections); students in three sections, staff and faculty in a department and their affiliation group | 21,400 | 260 |
| Portlet permissions of the departments | 4,800 | 480 |
| Raw events: 5,000,000 a day for 31 days, in visits of about 35 events (login, three tab renders with their portlets, actions, resources, searches, logouts) with a daily curve | 155 M | 1.47 M |
| Event sessions and portal cookies of the last two days (up to) | 285,000 | 2,700 |
| Aggregations of the last 2 years (login, portlet execution, tab render, portlet layout, search, concurrent users) at the configured intervals, for the aggregated groups | 14 M | 1.8 M |

Everything is a function of `(seed, table, row)`: a table or a part of one can be generated alone
and comes out the same each time. `--now` pins the dataset's present. The default is the current
minute, which gives the analytics jobs fresh events to process. The generator keeps the portal
working on the data: values that uPortal stores through `NullSafeStringColumnConverter` get its `_`
prefix, profiles point at a layout only when the user has one of their own, raw events newer than 20
minutes are left for the aggregation job, and the aggregation status says where the jobs left off.
Aggregations have a row per interval and portlet (or search term). Below scale 0.1 the number of
portlets and terms shrinks with the scale, since a smaller campus has as many intervals but fewer
portlets in use.

## The checks

| Check | Fails the audit | How |
| --- | --- | --- |
| `seq-scan` | yes | A `Seq Scan` in a plan the workload executed (`auto_explain` with `ANALYZE, BUFFERS`) on a table with at least `--min-rows` rows (1,000). The statement is planned again with sequential scans disabled. Without an index condition on the table in that plan, the finding reports "no usable index" with a suggested index from the scan's filter or join condition. With one, the scan counts only on a table ten times the threshold, and the summary lists the scans left out with the rows of their table. |
| `fk-no-index` | yes | A foreign key whose columns are not the leading columns of an index |
| `duplicate-index` | yes | Indexes with the same key columns (a plain index never makes a unique one redundant) |
| `redundant-index` | yes | A plain index whose key columns are a left prefix of another index's |
| `unused-index` | no, reported | `idx_scan = 0` after the workload: removal candidates, marked when they back a constraint |
| `top-total`, `top-mean` | no, reported | The workload's statements with the highest total and mean time |

MariaDB gets the same checks from `performance_schema` (statement digests that ran without an index,
index I/O per index) and `information_schema`. InnoDB creates an index for every foreign key, which
keeps `fk-no-index` empty there. Those indexes show up as redundant when another index covers them.

Only uPortal's own tables (`up_*`) are audited (`audit.py --tables`); the bundled portlets keep
their tables in the same database and their 5.x schema in 6.0. To see theirs too, run `audit.py` with
`--tables '*'`.

### The allowlist

`tests/db/gindex/allowlist.txt` lists the findings that do not fail the audit, each with a reason:
`<check> <subject glob> [vendor=x] [required] -- <reason>`. The subject is
`<table>.<constraint or index>`, or `<table>@<statement>` for a sequential scan, where the eight hex
digits identify one SQL statement (shown in the summary). They're an md5 of the statement's text in
lower case, without quoting, spacing or the aliases Hibernate numbers (`localaccou0_`,
`USER_DIR1_13_0_`, `l1_0`), so a Hibernate upgrade that renumbers its aliases keeps them. Entries
marked `6.0:` give the number of a change in [Index changes](#index-changes) that isn't made yet.
Delete them together with that change. A new statement that scans a large table fails the audit
until it is fixed or reviewed into the list, and so do new foreign keys and duplicate indexes the
checks report. The summary lists the entries that didn't match a finding. An entry marked `required`
fails the audit when it doesn't match a finding, so it comes out with the change that fixes it and
can't cover a later scan of the same table.

On GitHub Actions the load, workload and audit tables go to the job summary and every failing
finding becomes an annotation with its suggested DDL.

## CI

`.github/workflows/g-index.yml` builds uPortal from source. [CI](developer/ci-jobs.md) says which
uPortal that is and what starts the workflow. It has these sets:

* **push** (a push to `master`, or a manual run): PostgreSQL 18 at scale 0.01 with the
  whole Playwright suite and four minutes of the driver, then, on the same database, the seeded
  faults (`idx_upp_prefs_id` dropped, a second index on `UP_USER (USER_NAME)`), which must fail the
  audit with those findings;
* **nightly** (and on a manual run with `nightly`): PostgreSQL 18 and MariaDB 12.3 at scale 0.05,
  ten minutes of the driver. A manual run can set any scale;
* **nightly, sign-in:** `gindex.sh --sign-in` on PostgreSQL 18 at scale 1, with next to no events. It
  imports a shared tab for four colleges and a PAGS group of the members of a college
  (`tests/db/gindex/sign-in/`), signs four students in and fails when the last one runs more
  than 500 statements. That is the number that must not grow with the number of groups.

An allowlist entry for a statement can come from a spec, because the suite is part of the workload. A
spec's own SQL counts too (see [Writing browser and API tests](browser-tests.md)).

## The keys of SQL Server

G-index doesn't run on SQL Server. `nvarchar` makes some primary keys there longer than the 900
bytes of a clustered index, so some tables of uPortal have one that isn't clustered (MOD-D44).
`tests/db/gindex/sqlserver_keys.py --container <container>` measures what that costs: it loads those
tables with data of the synthetic campus and counts the pages that the portal's statements read. Run
it by hand after a change to these keys. CI doesn't run it.

## Full scale

The whole campus (scale 1) needs a machine with about 16 cores, 64 GB of memory and 200 GB of disk.
155 million raw events take about 60 GB in PostgreSQL plus their indexes. Generating them uses about
one CPU-hour, split into up to 32 parts that load in parallel. Run it with a longer driver and more
users:

```bash
tests/db/gindex/gindex.sh --scale 1 --duration 1800 --concurrency 200 --keep postgres-18
```

## Index changes

The allowlist and `tests/db/gindex/proposed-6.0-postgres.sql` name these changes by their number.
The SQL file has most of the open ones as PostgreSQL statements. `gindex.sh --reuse --ddl` applies
it to a loaded database, so that you can measure them.

uPortal 6.0 has these changes:

| Number | Change | Reason |
| --- | --- | --- |
| R1 | `IDX_UP_PERSON_ATTR__USER_DIR` on `UP_PERSON_ATTR(USER_DIR_ID)` | Each sign-in of a local account reads its attributes |
| R10 | On MariaDB and MySQL, keys and declared indexes are created before the foreign keys | InnoDB adds an index of its own for a foreign key that has none yet. The MariaDB schema of 5.17.9 has 43 indexes that repeat others or are covered by them (MOD-I189). |
| R12 | `IDX_UP_GROUP_MEMBERSHIP__KEY` on `UP_GROUP_MEMBERSHIP(MEMBER_KEY, MEMBER_SERVICE, MEMBER_IS_GROUP)` | The groups of a person or group, at each sign-in and permission check. The primary key starts with the group. |
| R16 | `IDX_UP_LAYOUT_STRUCT__USER` on `UP_LAYOUT_STRUCT(USER_ID)` | Counts and deletes of a user's layout nodes. The primary key starts with the layout. |

These are open:

| Number | Change | Reason |
| --- | --- | --- |
| R2 | Index `UP_PORTLET_ENT` by `PORTLET_DEF_ID` and by `PORTLET_PREFS_ID` | Deleting a portlet or preferences reads the whole table |
| R3 | Index `UP_PORTLET_COOKIES` by the portal cookie | The hourly purge of cookies |
| R4 | Index the references to `UP_UNIQUE_STR` | Each closed interval of the statistics deletes its strings |
| R5 | Index `UP_PORTLET_DEF_PARAM` and `UP_PORTLET_LIFECYCLE` by `PORTLET_DEF_ID` | They are read by portlet |
| R6 | People search: on PostgreSQL a `pg_trgm` GIN index on `lower(ATTR_VALUE)`, everywhere an index on `ATTR_NAME` | A `LIKE '%term%'` can't use another index. Not measured yet. |
| R7 | Read `UP_AGGR_GROUP_MAPPING` in `JpaBaseAggregationDao.getAggregatedGroupMappings()` | The statistics and Portal Activity select the distinct groups from a whole aggregation table, which grows with its history |
| R8 | Drop indexes that another one covers: `IDX_UP_PLT_EXEC_AGGR_DTI`, `IDX_UP_TAB_REND_AGGR_DTI`, `IDX_MESSAGE__CODE` and, after R7, the `IDX_UP_*_GRP` ones | They cost writes. Without R7, dropping the `GRP` ones turns that query into a full scan. |
| R9 | Drop every index of `UP_RAW_EVENTS` but the one on `TIMESTAMP` | The workload doesn't read them, and each event is inserted and updated once |
| R11 | Drop the `*_INTRVL` indexes, most of those on the date and time dimensions, and those of `UP_ANALYTICS_EVENTS` | The workload doesn't read them. The reports of the Statistics portlet have to be in it first. |
| R13 | Group search by name: index `upper(GROUP_NAME)` on PostgreSQL, and compare without `UPPER` on MariaDB | The search reads all groups |
| R14 | Index `UP_USER_LAYOUT` by `USER_ID` | The primary key starts with the layout. Deleting a user reads the whole table, and so does the first layout that a user saves. Both are rare, so 6.0 doesn't get this index. |
| R15 | On PostgreSQL, index `USER_NAME` with `text_pattern_ops` | The unique index can't serve a `LIKE 'prefix%'` |

R1 to R5, R8 without the `GRP` indexes, and R9 were measured together on PostgreSQL 18, with 100,018
local accounts and 8 users for 150 s:

| Statement | Before | After |
| --- | ---: | ---: |
| A local account by its user name | 67.0 ms | 0.19 ms |
| Insert of a raw event | 0.036 ms | 0.013 ms |
| Update of its flag `AGGREGATED` | 0.101 ms | 0.047 ms |
| Time in the database, all statements | 88.1 s | 52.0 s |

With 1,000 accounts, the first statement gains about 1 ms.

Other ideas for `UP_RAW_EVENTS`:

* **Partitions by day** would turn the purge of old events into dropping a partition. The copy tool
  can fill a partitioned table on PostgreSQL. This isn't measured.
* **A BRIN index on `TIMESTAMP`** can't answer the `min(TIMESTAMP)` and `max(TIMESTAMP)` that the
  portal asks for. It would need a B-tree index beside it.
* **A partial index for events that aren't aggregated** isn't used, because the portal binds the
  flag as a parameter and PostgreSQL can't match a parameter with the condition of the index.

On MariaDB, a statement of more than 4,096 characters can't be explained (`max_digest_length`). The
finding then lists every large table of the statement.
