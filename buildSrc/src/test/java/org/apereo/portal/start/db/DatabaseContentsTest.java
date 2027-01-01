package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.io.File;
import java.nio.file.Files;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class DatabaseContentsTest {

    @TempDir File directory;
    private Connection connection;

    @BeforeEach
    void connect() throws Exception {
        connection = DriverManager.getConnection("jdbc:hsqldb:mem:contents", "SA", "");
    }

    @AfterEach
    void shutDown() throws Exception {
        execute("SHUTDOWN");
        connection.close();
    }

    private void execute(String... statements) throws Exception {
        try (Statement statement = connection.createStatement()) {
            for (String sql : statements) {
                statement.execute(sql);
            }
        }
    }

    private List<String> contents(String table) throws Exception {
        DatabaseContents.read(connection).write(directory);
        return Files.readAllLines(new File(directory, table + ".txt").toPath());
    }

    @Test
    void anIdIsReplacedByTheNameOfItsRow() throws Exception {
        execute(
                "CREATE TABLE UP_ENTITY_TYPE (ENTITY_TYPE_ID INTEGER, ENTITY_TYPE_NAME VARCHAR(50))",
                "CREATE TABLE UP_GROUP (GROUP_ID VARCHAR(9), ENTITY_TYPE_ID INTEGER,"
                        + " GROUP_NAME VARCHAR(50), DESCRIPTION VARCHAR(50))",
                "INSERT INTO UP_ENTITY_TYPE VALUES (2, 'person')",
                "INSERT INTO UP_GROUP VALUES ('14', 2, 'Staff', NULL)");
        List<String> before = contents("UP_GROUP");
        assertEquals(
                List.of("DESCRIPTION= | ENTITY_TYPE_ID=person | GROUP_NAME=Staff"), before);

        execute(
                "UPDATE UP_ENTITY_TYPE SET ENTITY_TYPE_ID = 7",
                "UPDATE UP_GROUP SET ENTITY_TYPE_ID = 7, GROUP_ID = '99', DESCRIPTION = ''");
        assertEquals(before, contents("UP_GROUP"));
    }

    @Test
    void aLostRowAndAMovedMemberAreDifferences() throws Exception {
        execute(
                "CREATE TABLE UP_GROUP (GROUP_ID VARCHAR(9), GROUP_NAME VARCHAR(9))",
                "CREATE TABLE UP_GROUP_MEMBERSHIP (GROUP_ID VARCHAR(9), MEMBER_SERVICE VARCHAR(9),"
                        + " MEMBER_KEY VARCHAR(9), MEMBER_IS_GROUP VARCHAR(1))",
                "INSERT INTO UP_GROUP VALUES ('1', 'Staff'), ('2', 'News')",
                "INSERT INTO UP_GROUP_MEMBERSHIP VALUES ('1', 'local', 'amy', 'F'),"
                        + " ('1', 'local', 'bob', 'F'), ('1', 'local', '2', 'T')");
        List<String> before = contents("UP_GROUP_MEMBERSHIP");
        assertEquals(3, before.size());

        execute("UPDATE UP_GROUP_MEMBERSHIP SET GROUP_ID = '2' WHERE MEMBER_KEY = 'bob'");
        List<String> moved = contents("UP_GROUP_MEMBERSHIP");
        assertEquals(3, moved.size());
        assertNotEquals(before, moved);

        execute("DELETE FROM UP_GROUP_MEMBERSHIP WHERE MEMBER_KEY = 'bob'");
        assertEquals(2, contents("UP_GROUP_MEMBERSHIP").size());
    }

    /** An export or import leaves a row in them, and its comparison mustn't see that. */
    @Test
    void theCacheRemovalsOfTheServersAreLeftOut() throws Exception {
        execute(
                "CREATE TABLE UP_CACHE_SERVER (SERVER_ID VARCHAR(36))",
                "CREATE TABLE UP_CACHE_BATCH (SERVER_ID VARCHAR(36))",
                "CREATE TABLE UP_MUTEX (ID INTEGER)");
        List<String> before = contents("not-exported");
        execute(
                "INSERT INTO UP_CACHE_SERVER VALUES ('a server')",
                "INSERT INTO UP_CACHE_BATCH VALUES ('a server')");
        assertEquals(before, contents("not-exported"));
        assertFalse(new File(directory, "UP_CACHE_SERVER.txt").exists());
        assertFalse(new File(directory, "UP_CACHE_BATCH.txt").exists());
    }

    @Test
    void aTableWithoutAnEntryIsWrittenAsItIs() throws Exception {
        execute("CREATE TABLE UP_NEW (NEW_ID INTEGER)", "INSERT INTO UP_NEW VALUES (3)");
        assertEquals(List.of("NEW_ID=3"), contents("UP_NEW"));
    }

    /** A PAGS group can have several test groups, and it matters which tests are in the same one. */
    @Test
    void aTestThatMovesToAnotherTestGroupIsADifference() throws Exception {
        execute(
                "CREATE TABLE UP_PAGS_GROUP (PAGS_GROUP_ID INTEGER, NAME VARCHAR(50))",
                "CREATE TABLE UP_PAGS_TEST_GROUP (PAGS_TEST_GROUP_ID INTEGER, PAGS_GROUP_ID INTEGER)",
                "CREATE TABLE UP_PAGS_TEST (PAGS_TEST_ID INTEGER, PAGS_TEST_GROUP_ID INTEGER,"
                        + " ATTRIBUTE_NAME VARCHAR(9), TESTER_CLASS VARCHAR(9), TEST_VALUE VARCHAR(9))",
                "INSERT INTO UP_PAGS_GROUP VALUES (1, 'Staff')",
                "INSERT INTO UP_PAGS_TEST_GROUP VALUES (10, 1), (11, 1)",
                "INSERT INTO UP_PAGS_TEST VALUES (20, 10, 'a', 'T', '1'), (21, 10, 'b', 'T', '2'),"
                        + " (22, 11, 'c', 'T', '3')");
        List<String> before = contents("UP_PAGS_TEST");

        execute("UPDATE UP_PAGS_TEST SET PAGS_TEST_GROUP_ID = 21 - PAGS_TEST_GROUP_ID");
        assertEquals(before, contents("UP_PAGS_TEST"));

        execute("UPDATE UP_PAGS_TEST SET PAGS_TEST_GROUP_ID = 10 WHERE PAGS_TEST_ID = 21");
        assertNotEquals(before, contents("UP_PAGS_TEST"));
    }

    /** (a OR b) AND (c OR d) isn't (a OR c) AND (b OR d). */
    @Test
    void anEvaluatorThatMovesToAnotherParenIsADifference() throws Exception {
        execute(
                "CREATE TABLE UP_DLM_EVALUATOR (EVALUATOR_ID INTEGER, EVALUATOR_TYPE VARCHAR(9),"
                        + " FRAGMENT_NAME VARCHAR(9), GROUP_NAME VARCHAR(9), PAREN_TYPE VARCHAR(9))",
                "CREATE TABLE UP_DLM_EVALUATOR_PAREN (PAREN_EVAL_ID INTEGER, CHILD_EVAL_ID INTEGER,"
                        + " EVAL_INDEX INTEGER)",
                "INSERT INTO UP_DLM_EVALUATOR VALUES (1, 'fragment', 'Staff', NULL, NULL),"
                        + " (2, 'paren', NULL, NULL, 'AND'), (3, 'paren', NULL, NULL, 'OR'),"
                        + " (4, 'paren', NULL, NULL, 'OR'), (5, 'group', NULL, 'a', NULL),"
                        + " (6, 'group', NULL, 'b', NULL), (7, 'group', NULL, 'c', NULL),"
                        + " (8, 'group', NULL, 'd', NULL)",
                "INSERT INTO UP_DLM_EVALUATOR_PAREN VALUES (1, 2, 0), (2, 3, 0), (2, 4, 1),"
                        + " (3, 5, 0), (3, 6, 1), (4, 7, 0), (4, 8, 1)");
        List<String> before = contents("UP_DLM_EVALUATOR_PAREN");

        execute(
                "UPDATE UP_DLM_EVALUATOR_PAREN SET PAREN_EVAL_ID = 4, EVAL_INDEX = 0"
                        + " WHERE CHILD_EVAL_ID = 6",
                "UPDATE UP_DLM_EVALUATOR_PAREN SET PAREN_EVAL_ID = 3, EVAL_INDEX = 1"
                        + " WHERE CHILD_EVAL_ID = 7");
        assertNotEquals(before, contents("UP_DLM_EVALUATOR_PAREN"));
    }
}
