#!/usr/bin/env python3
"""What the keys of six SQL Server tables cost at the size of a large campus (MOD-D44).

    sqlserver_keys.py --container C [--scale 1.0] [--seed 42] [--report sqlserver-keys.md]

With nvarchar, the primary keys of these tables can be longer than the 900 bytes of a clustered
index. The script loads the tables with the data of generate.py and runs the portal's statements on
three variants of them:

    v5         the form of 5.17: varchar, primary key clustered
    heap       nvarchar, primary key not clustered
    by_owner   as heap, with a clustered index on the owner's id for the four attribute tables

It reports the pages of each table, and for each statement the mean number of pages read and the
operators of the plan. generate.py has no rows for four of the tables, so the script makes them:
two parameters and one output property for each user who changed the layout, 500 tenants with 10
attributes each, and 5,000 locks. All rows are loaded in random order, as over years of use.

The container is a running SQL Server, for example the image in tests/db/vendors. The script
creates the database gindex_keys in it and drops it at the end. Standard library only.
"""

import argparse
import os
import random
import re
import subprocess
import tempfile

import generate

DATABASE = "gindex_keys"
SAMPLES = 20

# table: columns, primary key, further index, column of the owner
TABLES = {
    "UP_SS_USER_PREF_LAY_ATTR_VAL": (
        [("UP_SS_USER_PREF_LAY_ATTR_ID", "bigint"), ("ATTR_NAME", 500), ("ATTR_VALUE", 2000)],
        "UP_SS_USER_PREF_LAY_ATTR_ID, ATTR_NAME", None, "UP_SS_USER_PREF_LAY_ATTR_ID"),
    "UP_SS_USER_PREF_PARAM": (
        [("SS_USER_PREF_ID", "bigint"), ("PARAM_NAME", 500), ("PARAM_VALUE", 2000)],
        "SS_USER_PREF_ID, PARAM_NAME", None, "SS_USER_PREF_ID"),
    "UP_SS_USER_PREF_OUTPUT_PROP": (
        [("SS_USER_PREF_ID", "bigint"), ("PROP_NAME", 500), ("PROP_VALUE", 2000)],
        "SS_USER_PREF_ID, PROP_NAME", None, "SS_USER_PREF_ID"),
    "UP_TENANT_ATTRIBUTES": (
        [("TENANT_ID", "bigint"), ("ATTR_NAME", 500), ("ATTR_VALUE", 2000)],
        "TENANT_ID, ATTR_NAME", None, "TENANT_ID"),
    "UP_ENTITY_LOCK": (
        [("ENTITY_TYPE_ID", "int"), ("ENTITY_KEY", 240), ("LOCK_TYPE", "int"),
         ("EXPIRATION_TIME", "datetime2(6)"), ("LOCK_OWNER", 240)],
        "ENTITY_TYPE_ID, ENTITY_KEY, LOCK_OWNER, EXPIRATION_TIME", None, None),
    "UP_GROUP_MEMBERSHIP": (
        [("GROUP_ID", 200), ("MEMBER_SERVICE", 80), ("MEMBER_KEY", 200), ("MEMBER_IS_GROUP", 1)],
        "GROUP_ID, MEMBER_SERVICE, MEMBER_KEY, MEMBER_IS_GROUP",
        "MEMBER_KEY, MEMBER_SERVICE, MEMBER_IS_GROUP", None),
}
VARIANTS = ("v5", "heap", "by_owner")

# What generate.py reads from a portal's database, as far as these tables need it: one tab with
# three columns, and the keys of the local groups
REFERENCE = {
    "portlets": [], "fragment_tabs": [], "fragment_channels": [], "template_param": [],
    "template_layout": [], "aggr_groups": [], "quarters": [], "users": [],
    "groups": [["0", "Everyone", "2"], ["1", "Students", "2"], ["2", "Faculty", "2"], ["3", "Staff", "2"]],
    "entity_types": [["2", "org.apereo.portal.security.IPerson"], ["3", "org.apereo.portal.groups.IEntityGroup"],
                     ["4", "org.apereo.portal.portlet.om.IPortletDefinition"]],
    "template_struct": [["1", "2", None, "3", None, None, "Home", "regular", "N", "N", "N"]]
    + [["1", str(n), None, None, None, None, "Column", "regular", "N", "N", "N"] for n in (3, 4, 5)],
    "template_user": [["6"]], "template_profile": [[None] * 6], "template_password": [[None]],
    "ss_descs": [["5", "DLMTabsColumns"]],
}


def sqlcmd(container, text, database=DATABASE):
    """Runs a script with QUOTED_IDENTIFIER on, as JDBC does, and returns what it prints."""
    command = ["docker", "exec", "-i", container, "bash", "-c",
               "/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P \"$MSSQL_SA_PASSWORD\""
               f" -I -b -y 0 -d {database} -i /dev/stdin"]
    done = subprocess.run(command, input=text, capture_output=True, text=True)
    if done.returncode != 0:
        raise SystemExit(f"sqlcmd failed: {done.stdout[-2000:]}{done.stderr[-2000:]}")
    return done.stdout


def rows_of(scale, seed):
    """Every table's rows in random order."""
    s = generate.Scale(scale, generate.Ref(REFERENCE), generate.EPOCH)
    customized = [i for i in range(1, s.users + 1) if s.customized(seed, i)]
    prefs = [generate.ID_BASE + i for i in customized]
    later = generate.EPOCH.replace(year=generate.EPOCH.year + 1).isoformat(sep=" ")
    rows = {
        "UP_SS_USER_PREF_LAY_ATTR_VAL": list(generate.ss_lay_attr_val(s, seed, 0, 1)),
        "UP_SS_USER_PREF_PARAM": [[p, name, value] for p in prefs
                                  for name, value in (("activeTab", "2"), ("skinName", "respondr"))],
        "UP_SS_USER_PREF_OUTPUT_PROP": [[p, "media-type", "text/html"] for p in prefs],
        "UP_TENANT_ATTRIBUTES": [[t, f"attribute.{a}", f"value {a} of tenant {t}"]
                                 for t in range(1, 501) for a in range(10)],
        "UP_ENTITY_LOCK": [[3, str(generate.GROUP_KEY_BASE + k), 1, later, s.username(k + 1)] for k in range(5000)],
        "UP_GROUP_MEMBERSHIP": list(generate.memberships(s, seed, 0, 1)),
    }
    r = random.Random(seed)
    for table in rows.values():
        r.shuffle(table)
    return rows


def ddl(table, variant):
    columns, key, index, owner = TABLES[table]
    text = "varchar" if variant == "v5" else "nvarchar"
    declared = ", ".join(f"{name} {kind if isinstance(kind, str) else f'{text}({kind})'} not null"
                         for name, kind in columns)
    clustering = "clustered" if variant == "v5" else "nonclustered"
    out = [f"create table {variant}.{table} ({declared}, primary key {clustering} ({key}))"]
    if variant == "by_owner" and owner:
        out.append(f"create clustered index CX_{table} on {variant}.{table} ({owner})")
    if index:
        out.append(f"create index IX_{table} on {variant}.{table} ({index})")
    return ";\n".join(out) + ";\n"


def statements(rows, seed):
    """(name, SQL with {v} for the variant, declared parameters, values of each sample)"""
    r = random.Random(seed + 1)

    def sample(table):
        return [r.choice(rows[table]) for _ in range(SAMPLES)]

    out = []
    for table in ("UP_SS_USER_PREF_LAY_ATTR_VAL", "UP_SS_USER_PREF_PARAM", "UP_SS_USER_PREF_OUTPUT_PROP",
                  "UP_TENANT_ATTRIBUTES"):
        columns, _, _, owner = TABLES[table]
        names = ", ".join(name for name, _ in columns)
        out.append((f"{table}: of one owner", f"select {names} from {{v}}.{table} where {owner} = @1", "@1 bigint",
                    [(row[0],) for row in sample(table)]))
        if table.endswith("ATTR_VAL"):
            ids = [f"@{n}" for n in range(1, 17)]
            out.append((f"{table}: of 16 owners", f"select {names} from {{v}}.{table} where {owner} in ({', '.join(ids)})",
                        ", ".join(f"{i} bigint" for i in ids),
                        [tuple(r.choice(rows[table])[0] for _ in ids) for _ in range(SAMPLES)]))
        out.append((f"{table}: change one value",
                    f"update {{v}}.{table} set {columns[2][0]} = @1 where {owner} = @2 and {columns[1][0]} = @3",
                    "@1 nvarchar(4000), @2 bigint, @3 nvarchar(4000)",
                    [(row[2], row[0], row[1]) for row in sample(table)]))
    text = "nvarchar(4000)"
    members = sample("UP_GROUP_MEMBERSHIP")
    out.append(("UP_GROUP_MEMBERSHIP: groups of a member",
                "select GROUP_ID from {v}.UP_GROUP_MEMBERSHIP where MEMBER_SERVICE = @1 and MEMBER_KEY = @2"
                " and MEMBER_IS_GROUP = @3", f"@1 {text}, @2 {text}, @3 {text}", [tuple(m[1:]) for m in members]))
    out.append(("UP_GROUP_MEMBERSHIP: members of a group",
                "select MEMBER_SERVICE, MEMBER_KEY from {v}.UP_GROUP_MEMBERSHIP where GROUP_ID = @1 and"
                " MEMBER_IS_GROUP = @2", f"@1 {text}, @2 {text}",
                [(m[0], m[3]) for m in members if int(m[0]) >= generate.GROUP_KEY_BASE]))
    out.append(("UP_GROUP_MEMBERSHIP: is a member",
                "select count(*) from {v}.UP_GROUP_MEMBERSHIP where GROUP_ID = @1 and MEMBER_SERVICE = @2 and"
                " MEMBER_KEY = @3 and MEMBER_IS_GROUP = @4", f"@1 {text}, @2 {text}, @3 {text}, @4 {text}",
                [tuple(m) for m in members]))
    out.append(("UP_ENTITY_LOCK: of one entity",
                "select LOCK_TYPE, EXPIRATION_TIME, LOCK_OWNER from {v}.UP_ENTITY_LOCK where ENTITY_TYPE_ID = @1 and"
                " ENTITY_KEY = @2 and EXPIRATION_TIME > @3", f"@1 int, @2 {text}, @3 datetime2",
                [(m[0], m[1], generate.EPOCH.isoformat(sep=" ")) for m in sample("UP_ENTITY_LOCK")]))
    return out


def call(sql, declared, values):
    literals = ", ".join(str(v) if isinstance(v, int) else "N'" + str(v).replace("'", "''") + "'" for v in values)
    return f"exec sp_executesql N'{sql}', N'{declared}', {literals};\n"


def measure(container, rows, seed):
    results = []
    for name, sql, declared, samples in statements(rows, seed):
        found = {}
        for v in VARIANTS:
            calls = [call(sql.format(v=v), declared, values) for values in samples]
            printed = sqlcmd(container, "set nocount on; set statistics io on;\n" + "".join(calls))
            pages = sum(int(n) for n in re.findall(r"logical reads (\d+)", printed))
            plan = sqlcmd(container, f"set statistics profile on;\n{calls[0]}")
            operators = re.findall(r"\|--([A-Z][A-Za-z ]*(?:Seek|Scan|Lookup))\(", plan)
            found[v] = (pages / len(samples), " + ".join(operators))
        results.append((name, found))
    return results


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--container", required=True)
    p.add_argument("--scale", type=float, default=1.0)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--report", default="sqlserver-keys.md")
    args = p.parse_args()

    rows = rows_of(args.scale, args.seed)
    drop = f"if db_id('{DATABASE}') is not null drop database {DATABASE};\n"
    sqlcmd(args.container, f"{drop}create database {DATABASE};\ngo\n", "master")
    try:
        for v in VARIANTS:
            sqlcmd(args.container, f"create schema {v};\ngo\n")
        with tempfile.TemporaryDirectory() as folder:
            for table, data in rows.items():
                path = os.path.join(folder, table)
                with open(path, "w", encoding="utf-8", newline="") as f:
                    f.writelines("\t".join(map(str, row)) + "\n" for row in data)
                os.chmod(path, 0o644)
                subprocess.run(["docker", "cp", "-q", path, f"{args.container}:/tmp/{table}"], check=True)
                for v in VARIANTS:
                    # In batches, as a table grows, and not as one sorted load
                    sqlcmd(args.container, ddl(table, v) + f"go\nbulk insert {v}.{table} from '/tmp/{table}' with"
                           " (fieldterminator = '\\t', rowterminator = '0x0a', batchsize = 1000);\n"
                           f"update statistics {v}.{table} with fullscan;\n")
        size = sqlcmd(args.container, "set nocount on; select concat(schema_name(t.schema_id), '|', t.name, '|',"
                      " sum(p.used_page_count)) from sys.tables t join sys.dm_db_partition_stats p on"
                      " p.object_id = t.object_id group by t.schema_id, t.name;\n")
        used = {tuple(line.split("|")[:2]): int(line.split("|")[2]) for line in size.split() if line.count("|") == 2}
        results = measure(args.container, rows, args.seed)
    finally:
        sqlcmd(args.container, drop, "master")

    head = "| " + " | ".join(VARIANTS) + " |"
    lines = [f"### SQL Server keys: scale {args.scale}, seed {args.seed}", "",
             "Pages of each table with its indexes:", "", f"| Table | Rows {head}", "| --- |" + " ---: |" * 4]
    lines += [f"| {t} | {len(rows[t]):,} | " + " | ".join(f"{used[v, t]:,}" for v in VARIANTS) + " |" for t in rows]
    lines += ["", f"Mean pages read by a statement ({SAMPLES} samples), and how it reads them:", "",
              f"| Statement {head}", "| --- |" + " --- |" * 3]
    lines += [f"| {name} | " + " | ".join(f"{found[v][0]:.1f} ({found[v][1]})" for v in VARIANTS) + " |"
              for name, found in results]
    with open(args.report, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
