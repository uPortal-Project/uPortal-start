"""Tests of audit.py's statement ids and index check: python3 -m unittest discover -s tests/db/gindex -p 'test_*.py'"""

import json
import unittest

from audit import describe_left_out, explain_without_seqscan, statement_id

# The lazy load of a local account's attributes, as Hibernate 4 and Hibernate 5.2 generate it
ATTRIBUTES_H4 = (
    "select attributes0_.USER_DIR_ID as USER_DIR4_13_1_, attributes0_.id as id1_11_1_, "
    "attributes0_.id as id1_11_0_, attributes0_.ENTITY_VERSION as ENTITY_V2_11_0_, "
    "attributes0_.ATTR_NAME as ATTR_NAM3_11_0_ from UP_PERSON_ATTR attributes0_ "
    "where attributes0_.USER_DIR_ID=$1")
ATTRIBUTES_H52 = (
    "select attributes0_.USER_DIR_ID as USER_DIR4_11_1_, attributes0_.id as id1_11_1_, "
    "attributes0_.id as id1_11_0_, attributes0_.ENTITY_VERSION as ENTITY_V2_11_0_, "
    "attributes0_.ATTR_NAME as ATTR_NAM3_11_0_ from UP_PERSON_ATTR attributes0_ "
    "where attributes0_.USER_DIR_ID=$1")

# The same statements as MariaDB's performance_schema digests them
ATTRIBUTES_H4_DIGEST = (
    "SELECT `attributes0_` . `USER_DIR_ID` AS `USER_DIR4_13_1_` , `attributes0_` . `id` AS `id1_11_1_` , "
    "`attributes0_` . `id` AS `id1_11_0_` , `attributes0_` . `ENTITY_VERSION` AS `ENTITY_V2_11_0_` , "
    "`attributes0_` . `ATTR_NAME` AS `ATTR_NAM3_11_0_` FROM `UP_PERSON_ATTR` `attributes0_` "
    "WHERE `attributes0_` . `USER_DIR_ID` = ?")
ATTRIBUTES_H52_DIGEST = ATTRIBUTES_H4_DIGEST.replace("`USER_DIR4_13_1_`", "`USER_DIR4_11_1_`")


class StatementIdTest(unittest.TestCase):
    def test_hibernate_renumbering_aliases_keeps_the_id(self):
        self.assertNotEqual(ATTRIBUTES_H4, ATTRIBUTES_H52)
        self.assertEqual(statement_id(ATTRIBUTES_H4), statement_id(ATTRIBUTES_H52))

    def test_hibernate_renumbering_table_aliases_keeps_the_id(self):
        self.assertEqual(statement_id(ATTRIBUTES_H52),
                         statement_id(ATTRIBUTES_H52.replace("attributes0_", "attributes1_")))

    def test_hibernate_renumbering_aliases_keeps_a_mariadb_digest_id(self):
        self.assertEqual(statement_id(ATTRIBUTES_H4_DIGEST), statement_id(ATTRIBUTES_H52_DIGEST))

    def test_spacing_and_case_keep_the_id(self):
        self.assertEqual(statement_id(ATTRIBUTES_H52),
                         statement_id("  " + ATTRIBUTES_H52.upper().replace(", ", " ,\n  ") + "\n"))

    def test_another_condition_is_another_statement(self):
        self.assertNotEqual(statement_id(ATTRIBUTES_H52),
                            statement_id(ATTRIBUTES_H52.replace("where attributes0_.USER_DIR_ID=$1",
                                                                "where attributes0_.ATTR_NAME=$1")))

    def test_another_table_is_another_statement(self):
        self.assertNotEqual(statement_id(ATTRIBUTES_H52),
                            statement_id(ATTRIBUTES_H52.replace("UP_PERSON_ATTR", "UP_PERSON_DIR")))

    def test_another_column_is_another_statement(self):
        self.assertNotEqual(statement_id(ATTRIBUTES_H52),
                            statement_id(ATTRIBUTES_H52.replace("attributes0_.ENTITY_VERSION",
                                                                "attributes0_.ATTR_VALUE")))

    def test_column_names_with_digits_are_kept(self):
        self.assertNotEqual(statement_id("select x.col1 from UP_T x where x.a=$1"),
                            statement_id("select x.col2 from UP_T x where x.a=$1"))

    def test_foreign_key_checks_differ_by_table(self):
        check = 'SELECT 1 FROM ONLY "public"."{}" x WHERE $1 OPERATOR(pg_catalog.=) "unique_strings_id" FOR KEY SHARE OF x'
        self.assertNotEqual(statement_id(check.format("up_login_event_aggr")),
                            statement_id(check.format("up_concurrent_user_aggr")))


# How PostgreSQL reads the preferences of many portlets: the whole index in order for a merge join,
# or one lookup for each portlet
FULL_INDEX_SCAN = {"Node Type": "Merge Join", "Plans": [
    {"Node Type": "Index Scan", "Relation Name": "up_portlet_pref", "Index Name": "idx_upp_prefs_id"}]}
LOOKUP = {"Node Type": "Nested Loop", "Plans": [
    {"Node Type": "Index Scan", "Relation Name": "up_portlet_pref", "Index Name": "idx_upp_prefs_id",
     "Index Cond": "(portlet_prefs_id = s.portlet_prefs_id)"}]}


class PlannerStub:
    """Answers with one plan while merge joins are allowed, and with another when they are off."""

    def __init__(self, with_joins, without_joins):
        self.with_joins, self.without_joins = with_joins, without_joins

    def execute(self, sql):
        plan = self.without_joins if "enable_mergejoin = off" in sql else self.with_joins
        if plan is None:
            raise RuntimeError("query failed")
        return "SET\n" + json.dumps([{"Plan": plan}])


class IndexCheckTest(unittest.TestCase):
    def usable(self, with_joins, without_joins, query="select 1"):
        return explain_without_seqscan(PlannerStub(with_joins, without_joins),
                                       {"table": "up_portlet_pref", "query": query})

    def test_an_index_read_in_order_for_a_merge_join_is_usable(self):
        self.assertIs(self.usable(FULL_INDEX_SCAN, LOOKUP), True)

    def test_a_lookup_in_the_first_plan_is_enough(self):
        self.assertIs(self.usable(LOOKUP, FULL_INDEX_SCAN), True)

    def test_full_scans_only_mean_no_usable_index(self):
        self.assertIs(self.usable(FULL_INDEX_SCAN, FULL_INDEX_SCAN), False)

    def test_a_plan_that_cannot_be_read_is_unknown(self):
        self.assertIsNone(self.usable(FULL_INDEX_SCAN, None))
        self.assertIsNone(self.usable(LOOKUP, LOOKUP, query="insert into up_t values (1)"))


class LeftOutTest(unittest.TestCase):
    def test_the_largest_table_comes_first_with_its_rows(self):
        self.assertEqual(
            describe_left_out([{"subject": "up_a@1", "rows": 1200}, {"subject": "up_b@2", "rows": 9100}], 10000),
            "Left out, because an index exists and the table has fewer than 10,000 rows: "
            "`up_b@2` (9,100 rows), `up_a@1` (1,200 rows)")


if __name__ == "__main__":
    unittest.main()
