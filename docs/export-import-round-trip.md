# Export and import keep the data

`tests/db/round-trip.sh` exports a portal's database with `dataExport` and imports the files into an empty
one with `dataInit`. Then the contents of the two must be the same. The first database must also be the same
before and after the export, because an export must only read.

```bash
tests/db/round-trip.sh                   # HSQLDB. It replaces the database of this checkout
tests/db/round-trip.sh postgres-18       # needs Docker
ROUND_TRIP_PEOPLE=5000 ROUND_TRIP_GROUPS=1000 tests/db/round-trip.sh
```

The workflow Migration equivalence runs it on HSQLDB. The files, the reports and the logs are in
`build/db-round-trip`.

This differs from the check of the [migration](migration-equivalence.md), which compares two exports. What
an export leaves out is missing from both of those.

## The data

* The quickstart data.
* The fixture of the migration check, with text in several scripts, long values, a changed layout and nested
  groups.
* Generated people and groups (`tests/db/round-trip/generate.py`), 500 and 100 unless you set other numbers.
  Nine of ten people are in one group. The groups are nested, and every tenth has permissions. A few groups
  and profiles have no description.

## The comparison

`./gradlew dbContents -PdbVendor=<vendor> -PcontentsDir=<dir>` writes each table of uPortal as a text file with a
sorted line for each row. An import gives new ids to most rows. So the id of another row is replaced by its
name, and a node of a layout by its place in the layout. `DatabaseContents.groovy` says how to write each
table. It writes a table that it doesn't know as it is, and a new table with generated ids then shows up as
a difference.

These columns aren't compared:

| Column | Reason |
| --- | --- |
| `ENTITY_VERSION`, `UP_USER.NEXT_STRUCT_ID`, `UP_USER.LST_CHAN_UPDT_DT` | Counters and marks of the running portal |
| `UP_PORTLET_PREF.PREF_ORDER` | The export sorts the preferences by name. A portlet finds them by name |
| `UP_USER_PROFILE.LAYOUT_ID` | 0 for a user without a layout, and 1 after an import. The portal reads both alike |
| The average in `UP_PORTLET_DEF` | The ratings aren't exported |
| `UP_USER_LAYOUT.INIT_STRUCT_ID`, `UP_LAYOUT_STRUCT.NEXT_STRUCT_ID` and `CHLD_STRUCT_ID` | Ids of nodes. The place of each node in the layout is compared |
| `UP_PERMISSION.EFFECTIVE` and `EXPIRES` | Permission dates aren't compared yet |

A missing description is the same as an empty one. The comparison can't tell groups apart that have the same type
and name. If their members are exchanged, it finds no difference.

## What no export covers

A move to another database with these files loses the rows of these tables. The copy tool (`dbMigrate`) keeps them.

| Tables | Data |
| --- | --- |
| `UP_PORTLET_RATING` | Ratings and reviews |
| `UP_PORTLET_LIST`, `UP_PORTLET_LIST_ITEM` | Lists of portlets |
| `UP_USER_LOCALE`, `UP_PROFILE_SELECTION` | The language and the profile that a user chose |
| `UP_TENANT`, `UP_TENANT_ATTRIBUTES` | Tenants. Their groups, users and fragments are exported |
| `UP_MESSAGE`, `UP_PORTLET_DEF_MDATA` | Translations that administrators entered |
| `UP_RAW_EVENTS`, `UP_EVENT_SESSION`, the tables with `AGGR` in the name and what they refer to | Statistics |

The records of the running portal aren't exported either, and a new portal makes its own: locks
(`UP_ENTITY_LOCK`, `UP_MUTEX`), cookies (`UP_PORTAL_COOKIES`, `UP_PORTLET_COOKIES`), `UP_SEQUENCE`,
`UP_ENTITY_CACHE_INVALIDATION`, `UP_JGROUPS_AUTH` and `UP_JGROUPS_SERVER`. The servers' cache removals
(`UP_CACHE_SERVER`, `UP_CACHE_BATCH`) aren't exported either. The comparison doesn't read these two
tables, because each import and export writes to them.

The bundled portlets have tables and exports of their own.
