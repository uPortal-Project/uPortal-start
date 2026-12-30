# Database upgrade harness

The harness answers one question for every supported database: does this uPortal build create
exactly the recorded schema, and back its generated IDs with exactly the recorded database objects?
There are two recordings, or baselines: the schema of uPortal 5.17 and that of 6.0.

For each vendor, the harness:

1. starts a throwaway database container (or uses one that is already running);
2. deploys uPortal with that vendor's JDBC driver and points `global.properties` at the database;
3. runs `dataInit` (schema creation plus the base and quickstart data);
4. takes a snapshot of the schema and of every ID generator;
5. compares the snapshot with the recorded baseline in `tests/db/snapshots/<baseline>/<vendor>/`.

## Which databases

uPortal 6.0 runs on, and is tuned for, current database servers. Older servers are only
**migration sources**: 5.17 runs on them, and the copy migration (`dbMigrate`,
below) reads them and writes a current server. Each column below names files in
`tests/db/vendors`.

| Vendor | 6.0 runtime: the minimum version | Migration sources (5.17) |
| --- | --- | --- |
| PostgreSQL | 18 (`postgres-18`) | 14, 15, 16 (`postgres-14`, `postgres-15`, `postgres-16`) |
| MySQL | 9.7 LTS (`mysql-9.7`) | 8.0, 8.4 (`mysql-8.0`, `mysql-8.4`) |
| MariaDB | 12.3 LTS (`mariadb-12.3`) | 10.6, 10.11, 11.4 (`mariadb-10.6`, `mariadb-10.11`, `mariadb-11.4`) |
| SQL Server | 2025 (`sqlserver-2025`) | 2019, 2022 (`sqlserver-2019`, `sqlserver-2022`) |
| Oracle | Free 23.26 (`oracle-23`) | XE 21 (`oracle-xe-21`), the closest freely available stand-in for 19c |
| HSQLDB | 2.7.4, development only (`hsqldb`) | 2.5.1, 2.7.4 (`hsqldb-2.5.1`, `hsqldb`) |

* The harness runs on the six runtime databases.
* The copy-migration check (`G-migrate`, see "Copy migration in CI") copies used 5.17 databases on
  the migration sources into the runtime databases.
* uPortal's own `db-integration.yml` runs its JPA/DAO tests on the five runtime servers on every
  push, and nightly on the next releases (PostgreSQL 19 beta, MySQL 26 Innovation, MariaDB 13) as
  canaries that are allowed to fail.

The vendor file pins each image as `name:tag@sha256:digest`. Renovate moves digests and
patch versions; a new release series is a change to this table, with its own baseline.

## Running it

You need Docker, a JDK 21 for the portal and Gradle (see "Prerequisites" in `README.md`),
and a `gradle.properties` (copy `gradle.properties.example`).

```bash
tests/db/harness.sh postgres-18                       # one vendor
tests/db/harness.sh hsqldb postgres-18 mysql-9.7 mariadb-12.3 sqlserver-2025 oracle-23
tests/db/harness.sh --portal postgres-18              # also start the portal and run the API specs
tests/db/harness.sh --full-suite postgres-18          # every overlay and every Playwright spec
tests/db/harness.sh postgres-18 -- -PtomcatHttpPort=8180 -PtomcatShutdownPort=8105 -PhsqlPort=8987
```

Arguments after `--` go to every Gradle call, so give a checkout that runs next to another portal
its own ports there. Options:

| Option | Effect |
| --- | --- |
| `--record` | Write the snapshots as the baseline instead of comparing with it (needs `--baseline`) |
| `--baseline X` | Use `tests/db/snapshots/X` (default: see "Choosing the baseline") |
| `--external` | The database is already running (CI service container); don't start a container |
| `--keep` | Leave the container running afterwards |
| `--skip-init` | Do not run `dataInit`; snapshot the database as it is |
| `--no-deploy` | Reuse the Tomcat and uPortal already deployed for this vendor |
| `--portal` | Also start Tomcat against the database and run `tests/api` (needs `npm ci`) |
| `--full-suite` | Like `--portal`, but deploy every overlay, create the portlets' tables after the snapshot, and run the whole Playwright suite (also needs `npx playwright install chromium`) |

Each container is named `uportal-dbh-<vendor>` and maps the vendor's `host.port` (15xxx).
When a container stops within 10 seconds of its start, `start_database` in `tests/db/lib.sh` prints
its log and starts a new one, up to 3 times in all. `gindex.sh` starts its PostgreSQL and MariaDB
without this.

SQL Server 2025 needs it. In some starts it crashes before it opens a database, more often on a
busy machine: version 17.0.5075.4 crashed in 1 of 150 starts with idle CPUs and in 9 of 150 with busy
ones. In an earlier test it crashed in 15 of 140 starts, and 17.0.5005.3 in 9 of 233. SQL Server 2022
didn't crash in 219. The reason in the log is a fatal error in `lsass.exe`, or `Failed to load LSA`.
After 19 of these crashes, a new container started 17 times, and the old one only 4 times.

The `hsqldb` vendor uses the bundled HSQLDB on `hsqlPort` and **deletes `.gradle/hsqldb` first**,
like any `dataInit` would wipe it (`hsqldb-2.5.1` does the same with its own port and directory,
from its `gradle.args`). Everything a run produces is in `build/db-harness/<vendor>/`, including
`harness.log` and, after a comparison, `drift-report.txt`.

`.github/workflows/integration.yml` runs the harness against uPortal built from source, which it
installs into `~/.m2`. [CI](developer/ci-jobs.md) says which uPortal that is and when the workflow
runs. A full run has the harness with `--portal` on the six runtime databases, the harness with
`--full-suite` on PostgreSQL 18 and MariaDB 12.3 (nightly on MySQL 9.7 as well), and the G-migrate
pairs. The scripts start every database themselves from its vendor file, because MySQL and MariaDB
need a server option (`lower_case_table_names=1`) that a service container cannot be given. On GitHub
Actions the harness also shows a failed vendor's drift report and failed specs as annotations on the
run.

No workflow compares the released 5.17.9 with the `5.17` baselines. The G-migrate jobs create and use a
5.17.9 database on the older servers.

With `--full-suite` the snapshot is taken right after uPortal's `dataInit`, as with the other
options, so it covers uPortal's schema only. The portlets' own `dataInit` tasks (Announcements,
Calendar, News Reader, Simple Content) run afterwards, because the bundled portlets keep their
tables in the same database.

### Using the Gradle tasks directly

`-PdbVendor=<name>` selects `tests/db/vendors/<name>.properties`. With it set, the vendor's JDBC
driver is added to the overlays' `jdbc` configuration, and `tomcatConfig` (run by `tomcatInstall`)
appends the vendor's connection settings to `.gradle/tomcat/portal/global.properties`. Users sign
in with uPortal's local login, which checks passwords in that same database
([authentication.md](authentication.md)).
`-PdbHost`, `-PdbPort`, `-PdbUrl`, `-PdbUser` and `-PdbPassword` override the defaults, also as
`ORG_GRADLE_PROJECT_dbPassword` and so on. The same switch runs a whole portal against a database:

```bash
docker run -d --name pg -p 15418:5432 -e POSTGRES_DB=uportal -e POSTGRES_USER=uportal \
    -e POSTGRES_PASSWORD=uportal postgres:18-alpine
./gradlew -PdbVendor=postgres-18 tomcatInstall :overlays:uPortal:tomcatDeploy \
    dbWait dbSetup :overlays:uPortal:dataInit dbSnapshot dbVerify
./gradlew -PdbVendor=postgres-18 tomcatStart
```

| Task | What it does |
| --- | --- |
| `dbWait` | Retries a JDBC connection until the database accepts it (`-PdbWaitSeconds`, default 300). It fails at once when the container `uportal-dbh-<vendor>` has stopped, unless `-PdbHost`, `-PdbPort`, `-PdbUrl` or `-PdbExternal=true` says that the database is elsewhere |
| `dbSetup` | Runs the vendor's `setup.sql.N` statements, such as `CREATE DATABASE` on SQL Server |
| `dbSnapshot` | Writes `schema.txt`, `schema-normalized.txt` and `generators.txt` |
| `dbVerify` | Compares them with the baseline and fails on any drift |
| `dbVerifyCopy` | Checks the schema and the generators of a database that `dbMigrate` filled |
| `dbSeed` | G-migrate: adds rows to the tables of a 5.17 database that a short use leaves empty |
| `dbVerifySeed` | G-migrate: checks that those rows are in the target |
| `dbRecord` | Copies them into the baseline directory |
| `dbLobReport` | PostgreSQL only: which columns hold large-object OIDs, and what `vacuumlo` would delete |

`dbSnapshot` reads the entity classes of the deployed uPortal (`.gradle/tomcat/webapps/uPortal`),
so deploy uPortal before taking a snapshot. The code is in
`buildSrc/src/main/groovy/org/apereo/portal/start/db/`.

## The snapshot files

Each file has one complete fact per line, sorted, in `[section]` blocks. Lines starting with `#`
(database and driver versions, the dialect) are informational and are not compared.

* `schema.txt` lists tables, columns (type, size, nullability, default, auto-increment), primary
  keys, unique constraints, foreign keys (with their rules), check constraints, indexes, sequences
  (increment, bounds, cache and current value), the row count of every table, and every row of
  every generator table (`UP_SEQUENCE`, `hibernate_sequences`, and any table with a `next_val`
  column). Names that the database invents for itself, such as `SYS_C0012345` on Oracle,
  `SYS_IDX_10093` on HSQLDB or `PK__UP_USER__1234ABCD` on SQL Server, are shown as
  `<db-generated>`. They are not chosen by uPortal and would otherwise change on every run.
* `schema-normalized.txt` has the same facts, with identifiers upper-cased and constraint and
  index names removed. A foreign key is then identified by its table, columns and target.
* `generators.txt` has one line for each of the 51 entities with a generated ID. Each line gives
  the generator definitions the entity declares (in 5.17, 49 declare both a `@SequenceGenerator`
  and a `@TableGenerator` under one name; see "Removed generator definitions"), the object that actually backs the ID in the database, and
  that object's increment and current value, next to the table's row count and `max(id)`. The
  file also has a per-vendor summary and the `UP_SEQUENCE` counters.
* `lob-report.txt` (PostgreSQL) lists every `text` and `oid` column, how many of its values are
  OIDs of live large objects, and how many large objects `vacuumlo` would delete.

## What "zero drift" means

`dbVerify` compares each file as a set of lines and reports four things separately:

| Report line | Compares | Drift means |
| --- | --- | --- |
| `STRUCTURE` | `schema-normalized.txt` | A table, column (type, size, nullability, default), key, constraint, index or sequence definition changed |
| `DATA` | `schema-normalized.txt` | Only row counts, sequence values or generator-table rows changed |
| `NAMES` | `schema.txt` | The same constraint or index exists under another name; each rename is listed |
| `GENERATORS` | `generators.txt` | An ID is backed by a different object, increment or value |

On SQL Server the schema files also say whether an index is clustered and what its filter is, and on
Oracle whether the length of a text column counts characters or bytes. The snapshots
of the other databases don't have these two sections.

Zero drift means all four match the baseline. Column order is not compared, because Hibernate 6.2+
orders columns differently in new tables and the order does not matter to an existing database.
A rerun on unchanged code must not show any drift.

`DATA` counts rows and compares no values. `docs/migration-equivalence.md` describes the check that
compares the data itself: 5.17 and the build under test export the same database with `dataExport`.

### Sequence values

Sequence values are compared exactly, because a changed value has caught a real change in how
IDs are allocated: the `UP_SEQUENCE` counters of two builds of 5.17 differed (MOD-I72, see
"5.17 reference results").

Oracle is the exception. The snapshot reads `LAST_NUMBER`, the high-water mark of the sequence's
cache. Because Oracle sizes that cache by how fast the sequence is used, the value changes from run
to run of the same build: `UP_PORTLET_DEF_PARAM_SEQ` read 1201, 546 and 931 in three runs, with
403 rows and a `max(id)` of 403 each time. So `oracle-23.properties` sets
`verify.sequenceValues=invariant`. `dbVerify` then leaves sequence values out of the comparison
and checks two rules on this run's `generators.txt` instead:

* every sequence that backs an ID is above `max(id)` of each table it serves, so the next ID it
  hands out is not taken;
* its increment equals the `allocationSize` of the mapping that names it.

A broken rule counts as `GENERATORS` drift and is listed in the report. The rest is still compared
exactly: the sequence definitions (increment, bounds, cache), row counts and `max(id)`. A vendor
file without the key uses `verify.sequenceValues=exact`.

### Intended data changes

A change to uPortal-start's data changes the rows of a fresh database. Publishing Favorites as a
Web Component channel adds one `UP_PORTLET_TYPE` row and two `UP_PORTLET_DEF_PARAM` rows
(MOD-I134). The baselines keep what was recorded. The change goes in `tests/db/snapshots/<baseline>/intended-changes.txt`, one table per line:

```text
# <TABLE> rows <+n|-n> <MOD reference>
UP_PORTLET_TYPE rows +1 MOD-I134
UP_PORTLET_DEF_PARAM rows +2 MOD-I134
```

`dbVerify` reads the file next to the vendor directories of its baseline and applies it to every
vendor before comparing:

* It adds each delta to the table's row count in the baseline, in `[row counts]` and on the
  table's `generators.txt` line.
* It masks the current value of every generator that serves a listed table (its sequence,
  generator table or generator-table row) and the table's `max(id)`, in both snapshots. These move
  with the new rows by amounts that depend on each database's sequence semantics and caches. In
  their place, each of those generators must show a value of at least `max(id)` in this run.

The report lists every entry after the four drift lines, as in
`~ UP_PORTLET_TYPE rows +1 (MOD-I134): baseline 9, expected 10, this run 10: found`. On GitHub
Actions the harness shows the found entries as a notice on the job.

The rest of the comparison is unchanged. A row added to a table that isn't listed still fails as
`DATA` drift. A listed change that the run doesn't show fails too: the table's row count then
differs from the adjusted baseline, and its entry reads `NOT FOUND`. A malformed line, a table
listed twice or a table missing from the baseline also fails `dbVerify`. Remove an entry once a
new baseline directory is recorded from data that has the change.

### Removed generator definitions

`generators.txt` lists the generator definitions each entity declares (`declared=`), next to the
object that actually allocates its IDs (`backing=`). When uPortal removes a definition that never
allocated IDs, the same file lists it:

```text
# generators declared -table(<TABLE>) <MOD reference>
generators declared -table(hibernate_sequences) MOD-D33
```

With Hibernate 5.2, uPortal removed the 49 `@TableGenerator` definitions in `hibernate_sequences`, each
under the name of the entity's `@SequenceGenerator`. Hibernate always used the sequence definition, and no
database ever had a `hibernate_sequences` table (MOD-D33, ADR 0006). The `6.0` baseline has no such definitions. `dbVerify` drops the
`table(hibernate_sequences[...],alloc=n)` parts from the baseline's `declared=` text and compares
the rest of each line exactly: the backing object, its increment and value, the row count and
`max(id)`. The entry is listed in the report like an intended data change. It reads `NOT FOUND`,
and fails the run, when this run still declares such definitions or when the baseline backs any ID
with that table, because removing a definition that allocated IDs is a real change.

### Added indexes

The same file lists an index that uPortal added since the baseline:

```text
# index <NAME> on <TABLE>(<COLUMN>,...) <MOD reference>
index IDX_UP_LAYOUT_STRUCT__USER on UP_LAYOUT_STRUCT(USER_ID) MOD-D12
```

`dbVerify` takes the index out of the run's snapshot and compares the rest as before. A listed index
that the run doesn't have, or has on other columns, reads `NOT FOUND` and fails the run. So does one
that the baseline already has, so remove the line when a new baseline is recorded. An index that
isn't listed is still drift.

MySQL and MariaDB create an index for each foreign key, and drop it when a declared index has the
same columns. The report then says which index of the baseline the new one replaces. HSQLDB keeps both.

## Choosing the baseline

Without `--baseline` (or `-PdbBaseline` for the Gradle tasks), the harness compares with
`tests/db/snapshots/<major.minor.patch of uPortalVersion>` when that directory exists. Otherwise a
released uPortal 5, such as `5.17.9`, is compared with `5.17`, and any other version with `6.0`.
That includes `5.17.10-SNAPSHOT`, the version that uPortal's 6.0 code has before its release. The
`HARNESS_BASELINE` environment variable sets the default for `--baseline`.

### Recording a baseline in CI

SQL Server and Oracle do not fit next to a portal in a small container, so record new baselines
on GitHub Actions instead of locally. On GitHub Actions the harness attaches the snapshot files
(as a base64 `tar.gz`) to the job as notice annotations titled `snapshot of <vendor>` whenever it
records (`--record`) or doesn't find a baseline to compare with, and annotations can be read
wherever the GitHub API can, even where artifacts cannot be downloaded:

1. Point the run of `integration.yml` at the uPortal branch to record.
2. Run the harness for the vendor with `--record --baseline <directory>` (or simply without a
   baseline for it), on a push or a manual run.
3. `tests/db/fetch-ci-snapshot.sh <owner/repo> <run id> <directory> [<vendor>...]` reads the
   annotations and writes `schema.txt`, `schema-normalized.txt`, `generators.txt` and, for
   PostgreSQL, `lob-report.txt` into `tests/db/snapshots/<directory>/<vendor>/`, the files
   `dbRecord` would write. When two jobs of the run snapshot the same vendor, it checks that the
   two are identical. It never overwrites a recorded file.
4. Commit them, and push again: the next run compares with the new files by itself and has to show
   zero drift on a fresh database before the baseline counts as reproduced.

Never re-record a baseline; a new uPortal version or an intentional schema change gets a new
directory, and a new database server a new vendor directory. `dbRecord` refuses to overwrite a
recorded baseline unless `-PdbRecordReplace` is given. There were two exceptions. `hsqldb` was recorded
again when uPortal-start moved from HSQLDB 2.5.1 to 2.7.4, which changed only the names of indexes
(MOD-I83). All `5.17` baselines were replaced because they were not those of a release (see "5.17
reference results").

## After a change to persistence

Point `uPortalVersion` at the new build, run the harness for every vendor, and treat any drift against
`6.0` as a failure. A new index goes in `intended-changes.txt` (see "Added indexes"). Any other change
that is meant to change the schema records a new baseline in its own directory (e.g.
`--record --baseline 6.1`) in the same PR, with the drift report in the PR description. Never re-record
`5.17` or `6.0`.

## Copy migration (`dbMigrate`)

uPortal 6.0 upgrades by copying: uPortal's copy tool reads a whole uPortal
database, typically on an old server, and writes it into an empty uPortal schema on a current
server of the same or another vendor, positions every ID generator and verifies every table. The
source is only read. The 6.0 schema changes plug in as mapping rules. The first one: 5.17 stored
seven timestamp columns as the clock time of the portal JVM's zone, and 6.0 stores them in UTC, so a
copy into 6.0 (`--target-profile 6.0`, the tool's default) converts them from the zone that
`--source-zone` names (MOD-I141). Without it, a copy whose source holds such a value stops before it
writes anything. A copy between two 5.17 databases passes `--target-profile 5.17`.

The tool is a standalone Spring Boot 4 / Spring Batch 6 command-line application built by uPortal
(`org.jasig.portal:uPortal-db-migrate:<version>:exec`, Java 21). `dbMigrate` runs that executable
jar on the JDK 21 that Gradle itself uses, with the two vendors' JDBC drivers on its
`loader.path`. Outside uPortal-start it runs the same way:
`java -Dloader.path=postgresql.jar,mariadb-java-client.jar -jar uPortal-db-migrate-<version>-exec.jar --help`.

```bash
# The target schema: deploy for the target vendor, dataInit, and start the portal once, because
# Bookmarks, Feedback and Notification create their tables on first start, not in dataInit
./gradlew -PdbVendor=mariadb-12.3 tomcatInstall tomcatDeploy dbWait dataInit tomcatStart
./gradlew -PdbVendor=mariadb-12.3 tomcatStop
# Copy (dataInit's rows are deleted first), then verify; the report is in build/db-migrate/.
# The zone is the one the 5.17 portal's JVM ran in.
./gradlew dbMigrate -PsourceDbVendor=postgres-16 -PtargetDbVendor=mariadb-12.3 -PdbMigrateClearTarget \
    -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone=America/New_York
```

`-PsourceDbVendor` and `-PtargetDbVendor` name files in `tests/db/vendors`, and `-PsourceDbHost`,
`-PsourceDbPort`, `-PsourceDbUrl`, `-PsourceDbUser`, `-PsourceDbPassword` (and the same for
`targetDb`) override their settings, like `-PdbHost` and so on do for `-PdbVendor`. The task passes
the credentials to the tool in files under `build/db-migrate/`, never on the command line.

| Property | Tool option | Effect |
| --- | --- | --- |
| `-PdbMigrateClearTarget` | `--clear-target` | Delete the rows of every target table the copy loads (needed after `dataInit`) |
| `-PdbMigrateArgs='--discard-target-changes'` | `--discard-target-changes` | With `-PdbMigrateClearTarget`, also delete the rows of a target whose copy has finished, or whose portal has run after the source's. Only for a target with nothing to keep, such as in a rehearsal |
| `-PskipRawEvents` | `--skip-raw-events` | Do not copy `UP_RAW_EVENTS` (raw event history) |
| `-PdbMigrateDryRun` | `--dry-run` | Plan, check and count rows only; don't write anything |
| `-PdbMigrateVerifyOnly` | `--verify-only` | Compare a copied target with its source again |
| `-PdbMigrateTargetProfile=6.0` | `--target-profile` | The target's schema version: `6.0` (the tool's default) or `5.17` |
| `-PdbMigrateSourceZone=<zone>` | `--source-zone` | The IANA zone of the 5.17 portal's JVM, which a copy into 6.0 converts timestamps from (MOD-I141) |
| `-PdbMigrateArgs='--resume'` | `--resume` | Go on with a copy that stopped. It keeps the tables and parts that are finished and copies the others. Everything is verified. Leave out `-PdbMigrateClearTarget`. It deletes what differs from the source, so it refuses a target whose copy has finished or that a portal has used |
| `-PdbMigrateArgs='--raw-events recent'` | `--raw-events` | With everything else, copy only the raw events that the portal still has to count. `--raw-events older` copies the others afterwards, while 6.0 may run on the target |
| `-PdbMigrateArgs='...'` | anything | e.g. `--include`, `--exclude`, `--batch-size`, `--threads`, `--part-rows`, `--missing-lob skip-row` |
| `-PdbMigrateHeap`, `-PdbMigrateVersion` | | JVM heap (default `512m`); tool version (default `uPortalVersion`) |

What the tool does, in order (exit status 0 only when everything matched):

1. **Plan.** Tables and columns are matched by name, case-insensitively, within the configured
   schema. A source table or column without a target fails the plan (exit status 2, nothing
   written) unless a rule excludes, skips or renames it; so does a NOT NULL target column that
   nothing fills. The PostgreSQL checks run here too: `text` columns that hold large-object OIDs
   must be declared (`lob-oid`), and OIDs whose large object is gone (`vacuumlo`, MOD-I24) fail the
   plan unless `--missing-lob skip-row`.
2. **Copy** as a Spring Batch job: one chunk-oriented step per table (a JDBC cursor reader with a
   fetch size, a batched JDBC writer, one target transaction per chunk), the tables of one
   foreign-key level in parallel (`--threads`), level after level, with constraints left on.
   On PostgreSQL, a superuser's copy leaves out the foreign key check for each row and checks each key
   once afterwards.
   A table with more than 250,000 rows (`--part-rows`) is split by its numeric primary key, and its
   parts are copied, and later verified, in parallel.
   Self-references and cycles are broken at nullable foreign keys, loaded in a second pass.
   Timestamps are read and written as wall-clock values, so the JVM time zone cannot shift them. 6.0
   keeps microseconds on every server. A target column with fewer digits, as in a 5.17 schema on
   MySQL, MariaDB or SQL Server, gets truncated values, and the report lists those columns.
   PostgreSQL large objects are resolved on the server (`lo_get`) and written as text into a 6.0
   schema. For a PostgreSQL target of 5.17 they are created again, with their OID in the `text`
   column.
3. **Generators.** Every sequence or one-row `*_SEQ` table ends up at or above
   `max(id) + allocationSize` of the columns it serves (safe under Hibernate's pooled optimizers),
   and never below the source generator's own position. uPortal's mapping comes from its entity
   annotations; the bundled portlets' from `tests/db/migrate/uportal-start-portlets.rules`.
   `UP_SEQUENCE` is copied as data. MySQL has no sequences, so on MySQL (and on MariaDB, SQL
   Server under 5.17) the generators are the one-row `*_SEQ` tables, positioned the same way.
4. **Verify.** Per table, both databases are read again and compared by row count and an
   order-independent hash of normalized values (numbers without scale, booleans, timestamps as
   instants at the lower precision, LOB contents, CHAR without padding).

Reference runs (each target created by `dataInit` plus one
portal start, then copied with `-PdbMigrateClearTarget`; every table and generator verified):

| Source (old server) | Target (current server) | Tables / rows | Copy + verify | Full Playwright suite on the target |
| --- | --- | --- | --- | --- |
| PostgreSQL 16, after a full Playwright run | MariaDB 12.3 | 114 / 14,619 (7,712 raw events in large objects) | 10.8 s + 1.6 s | 120 passed, 2 failed (the web proxy specs, on a machine without internet access) |
| MariaDB 11.4, after a full Playwright run | PostgreSQL 18 | 114 / 24,853 | 10.0 s + 2.9 s | 120 passed, 2 failed (the same) |
| HSQLDB 2.7.4, after the API and smoke specs | PostgreSQL 18 (schema-only copy) | 114 / 9,765 | 7.7 s + 3.5 s | not run |
| PostgreSQL 16, a campus of 100,000 people without raw events (4 cores) | PostgreSQL 18 | 113 / 16,870,724 | 395 s + 64 s, at most 302 MiB heap | not run |
| The same campus | MariaDB 12.3 | 113 / 16,870,724 | 163 s + 74 s | not run |
| PostgreSQL 16, 1,000,000 synthetic raw events (one step per table) | MariaDB 12.3 | 1 / 1,000,000 | 148.5 s + 108.6 s, at most 94 MiB heap | not run |

The tool adds a small table of its own to the target, `UP_DB_MIGRATE`. It says whether the first
copy has finished, after which the tool refuses to copy over the target, and where that copy split
the raw events. `dbSnapshot` and `dbVerify` leave the table out, so a migrated database is compared
like a fresh one.

uPortal's `docs/UPGRADING-6.0.md` has the plan for a large site ("Plan the copy of a large
database"), with a practice run and times by size.

### Copy migration in CI (G-migrate)

`tests/db/migrate.sh [--playwright] [--raw-events] <source> <target>` checks one pair the way an adopter
upgrades:

1. It starts both databases.
2. It fills the source with uPortal 5.17.9 (`OLD_UPORTAL_VERSION`), like a used portal: every overlay
   is deployed for the source, `dataInit` runs on the old server, and the portal is started once. Four
   users then sign in, look at pages, and add a tab and a portlet list. That leaves events, layouts,
   portlet lists and the tables that Bookmarks, Feedback and Notification create on their first start.
   `./gradlew dbSeed` adds rows to the tables that this leaves empty, such as the statistics and their
   dates and times. One of its events has over 32,768 characters of Unicode text (windows-1252 text on
   SQL Server, the code page of 5.17's columns there, and 9,000 characters on HSQLDB).
3. It prepares the target with the build under test: deploy, `dataInit`, and one portal start (MOD-I92).
4. `./gradlew dbMigrate -PsourceDbVendor=<source> -PtargetDbVendor=<target> -PdbMigrateClearTarget
   -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone=UTC` must exit with 0: every table copied
   and verified, every generator positioned. The zone is UTC because the script runs every JVM in it (MOD-I141). The same command
   without `--discard-target-changes` must then be refused, because the copy has finished.
   With `--raw-events` this takes three runs, as on a large site: `--raw-events recent`, then
   `older` with a target that has just purged (nothing is left to copy), and `older` again with one
   that keeps its events for longer. The script counts the raw events after each.
5. `./gradlew dbVerifySeed dbSnapshot dbVerifyCopy` checks the target. It must have those rows, and the
   text of that event as it was written. The tables of the events, portlet lists and layout nodes must
   have more rows than in a fresh database. It must have the schema of the `6.0` baseline, without extra
   columns or `UP_` tables. The next value of each generator must be at least the highest id plus the
   allocationSize. `dbMigrate` itself compares every row with the source.
6. The portal starts on the target, and `tests/db/migrate/copied-data.spec.ts` checks through its API,
   without a browser, that each user has the tab from the source and that the admin pages list the rows
   of `dbSeed`. It removes the tabs, because the suite expects the tabs of the quickstart data.
7. With `--playwright`, the whole Playwright suite then runs on the migrated portal.

In every set, MariaDB → PostgreSQL 18 copies its raw events that way.

The script prints how long each step took and, on GitHub Actions, annotates the first failure.
The pairs live in `tests/db/migrate/matrix.json`, and `tests/db/migrate/matrix.mjs` turns them into
the `integration.yml` job matrix, failing when a set misses its rules:

* **Push set** (each push to `master`, and a manual run without `nightly`): the six pairs listed in
  `matrix.json`: four upgrades within a vendor from its newest source (PostgreSQL 16 → 18, MySQL 8.4 →
  9.7, SQL Server 2022 → 2025, Oracle XE 21 → Free 23.26) and two across vendors (MariaDB 11.4 →
  PostgreSQL 18, PostgreSQL 15 → MariaDB 12.3). The whole Playwright suite runs after PostgreSQL 16 → 18 and
  PostgreSQL 15 → MariaDB 12.3.
* **Nightly** (the schedule, or a manual run with `nightly`): every (source vendor, target vendor)
  pair once, 36 in all. The versions of each source vendor alternate, so every source version is
  read at least once, and every target is written six times. The whole Playwright suite runs on
  each target once, after a copy from another vendor.

In a nightly run with about 3,200 rows in 114 tables per source, each of the 36 copies took 1 to 4 s
and its verification under 2 s. A job takes 10 to 20 minutes, almost all of it deploying the portal
twice and filling both databases.

SQL Server needs care in three places, which the build and the scripts take:

* Data tasks that run in parallel deadlock there. The overlays' data tasks run one at a time for that
  reason (`PortalDatabaseService`, MOD-I107).
* The Feedback portlet needs a dialect of its own (MOD-I108, see `portlet.<file>.<key>` in
  `hsqldb.properties`).
* `datetime` rounds to 1/300 s, so the verification applies that rounding before the precision of the
  target (MOD-I109).

`hsqldb-2.5.1` reads a database that HSQLDB 2.5.1, which uPortal-start bundled before 2.7.4,
created. HSQLDB 2.7.4 can open such files but converts them when it does so. A migration source
should only be read. So the vendor file runs uPortal-start's own HSQLDB server at 2.5.1, on its own
port and in its own directory. An adopter serves an existing 2.5.1 database the same way:

```bash
./gradlew -PhsqldbVersion=2.5.1 -PhsqlPort=15925 -PhsqlDatabaseDir=<directory> hsqlStart
./gradlew dbMigrate -PsourceDbVendor=hsqldb-2.5.1 -PtargetDbVendor=postgres-18 -PdbMigrateClearTarget \
    -PdbMigrateTargetProfile=6.0 -PdbMigrateSourceZone=<the 5.17 portal's zone>
```

## 6.0 reference results

Recorded from uPortal 6.0 (Hibernate 7.4) with the quickstart data. uPortal's
`docs/UPGRADING-6.0.md` lists how the schema differs from 5.17. On `hsqldb` and `oracle-23`, the
harness shows each difference with `--baseline 5.17`. The other servers of 6.0 have no `5.17` baseline.
uPortal has one dialect per database
(`org.apereo.portal.utils.hibernate7.dialects`), and `PortalDialectResolver` picks it:

| Vendor | Dialect | Generated IDs are backed by |
| --- | --- | --- |
| `hsqldb` | `PortalHsqlDialect` | sequences |
| `postgres-18` | `PortalPostgreSQLDialect` | sequences |
| `mysql-9.7` | `PortalMySQLDialect` | one-row tables, because MySQL has no sequences |
| `mariadb-12.3` | `PortalMariaDBDialect` | sequences |
| `sqlserver-2025` | `PortalSQLServerDialect` | sequences |
| `oracle-23` | `PortalOracleDialect` | sequences |

There are no `6.0` baselines for the older servers, because uPortal 6.0 doesn't run on them.

## 5.17 reference results

Recorded with the released uPortal 5.17.9 (Hibernate 4.2.21) and the quickstart data of 6.0, in run
52425107712 of 2026-12-29 (its workflow is gone). A second 5.17.9, initialized outside CI on each of the
seven databases, was the same. HSQLDB is 2.7.4, the version that uPortal-start bundles.

The baselines before these were recorded from uPortal's `master` as 5.17.10-SNAPSHOT, which already had
Hibernate 4.3.11 and was never released (MOD-I72, MOD-I919). A database of 5.17.9 differs from them:

* The five `UP_SEQUENCE` counters stand at 110 instead of 60. 5.17.9 stores the end of a block of ids
  (`POOLED`), and that code the start (`POOLED_LO`). Both hand out the same ids.
* MySQL and MariaDB have 34 more indexes. Hibernate 4.2 creates an index with each foreign key, even
  where a primary key, a unique key or another index starts with the column.
* On MySQL and MariaDB, 11 booleans are `tinyint(1)` instead of `bit(1)`. The snapshot shows it for
  `mariadb-11.4` only. MySQL Connector/J, which `mysql-8.4` and `mariadb-10.6` use, reports both types as
  `BIT`.
* `UP_PORTLET_PREF_SEQ` stood at 131 on PostgreSQL, one block above the 121 of that code, when the
  quickstart data had 121 preferences. With Hibernate 4.2 a value of 131 stands for the ids 121 to 130,
  and since 4.3 for 122 to 131. With the 113 preferences of today it is 121 in both.

The files differ from the old ones in two more ways that have other causes. `sqlserver-2022` has the
section `[index options]` and `oracle-23` has `[text columns]`, because the snapshot code that writes them
is newer than the old files. And `UP_PORTLET_DEF_PARAM_SEQ` on Oracle went from 1201 to 1101, although the
table has 20 more rows. That is the cache of the sequence, see "Sequence values".

There are no `5.17` baselines for the newer servers, because the upgrade reads 5.17 from the older ones.

uPortal never sets `hibernate.dialect`. It picks its dialect from the JDBC metadata, first with
`PortalDialectResolver` and then with Hibernate's `StandardDialectResolver`. The
`hibernate.dialect` in the vendor files is used only by the bundled portlets. The dialect
depends on the server version that the driver reports, and so on the driver. The `# dialect` line of
these snapshots says "unresolved", because the task that writes it can't ask Hibernate 4.2. `dataInit`
logged these:

| Vendor | JDBC driver | Dialect uPortal uses | Generated IDs (49 + 2 UUID) are backed by |
| --- | --- | --- | --- |
| `hsqldb` 2.7.4 | hsqldb 2.7.4 | `HSQLDialect` (standard) | 49 sequences |
| `postgres-16` | pgjdbc 42.7.11 | `PostgreSQL82Dialect` (standard) | 49 sequences |
| `mysql-8.4` | MySQL Connector/J 8.4.0 | `MySQL5Dialect` (standard; `PortalDialectResolver` only handles MySQL 5) | 49 one-row tables `up_*_seq (next_val)` |
| `mariadb-10.6` | MySQL Connector/J 8.4.0 | `MySQL5InnoDBCompressedDialect` (`PortalDialectResolver`, because MariaDB 10 reports its version as `5.5.5-10.6`); every entity and legacy table is `ROW_FORMAT=COMPRESSED` | 49 one-row tables |
| `mariadb-11.4` | MariaDB Connector/J 3.5.6, `useMysqlMetadata=true` | `MySQL5Dialect` (standard) | 49 one-row tables |
| `sqlserver-2022` | mssql-jdbc 13.4.0 | `SQLServer2005Dialect` (`PortalDialectResolver`) | 49 one-row tables `UP_*_SEQ (next_val)` |
| `oracle-23` (Free 23.26) | ojdbc11 23.9 | `Oracle12ForceClobDialect` (`PortalDialectResolver`); `varchar` columns longer than 4000 become `CLOB` | 49 sequences |

On every vendor the sequence definition takes precedence over the `@TableGenerator` that 49
entities also declare: no `hibernate_sequences` table exists anywhere, so those `@TableGenerator`s are dead.
Where the dialect has no sequences (MySQL, MariaDB, SQL Server), Hibernate emulates each sequence
with a table of the sequence's name. Where real sequences exist, every sequence increment equals
the mapping's `allocationSize`. The two UUID ids (`PortletList`, `PortletListItem`) have no database object.

Setup requirements the harness found, which existing adopters must already meet:

* MySQL and MariaDB on Linux need `lower_case_table_names=1`. uPortal's import scripts use
  `up_group` while the tables are created as `UP_GROUP`, and with case-sensitive names the import of
  the base data fails ("Table 'uportal.up_group' doesn't exist"). Table names are then stored in
  lower case.
* MariaDB Connector/J needs `useMysqlMetadata=true`. Without it the driver reports the product
  `MariaDB`, Hibernate cannot pick a dialect ("Unable to determine Dialect to use
  [name=MariaDB, majorVersion=11]"), and `dataInit` fails.

PostgreSQL large objects (MOD-I24): `UP_RAW_EVENTS.EVENT_DATA` and `UP_ANALYTICS_EVENTS.EVENT_DATA`
are `@Lob String` fields mapped to `text` columns, and Hibernate 4 writes their values as large
objects whose OIDs it stores in the `text` column. Right after `dataInit` both are empty
(`lob-report.txt`). After one portal start plus the API specs (`--portal`), `UP_RAW_EVENTS` held
720 such OIDs (670 in a second run), no `oid` or `lo` column referenced them, and `vacuumlo -n`
reported "Would remove 720 large objects": every stored raw event would lose its data. `PREF_VALUE` and
`PREF_NAME` are `varchar(100000)` on PostgreSQL, because of their `@Type(StringType)` override,
and so are not affected today.
