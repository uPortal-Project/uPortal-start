package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Removed generator definitions ("generators declared -table(...)" in intended-changes.txt): the
 * definitions leave the baseline's declared text, and the rest of generators.txt is still compared
 * exactly. Added indexes ("index ... on ..." in the same file): each listed index leaves this run's
 * snapshot before the comparison.
 */
class SnapshotComparisonTest {

    private static final String WITH_TABLE =
            "concurrency.locking.ClusterMutex table=UP_MUTEX id=MUTEX_ID generator=UP_MUTEX_GEN"
                    + " declared=sequence(UP_MUTEX_SEQ,alloc=1)+table(hibernate_sequences[UP_MUTEX_PROP],alloc=1)"
                    + " backing=TABLE UP_MUTEX_SEQ next_val=1 rows=0 max-id=null";
    private static final String WITHOUT_TABLE =
            "concurrency.locking.ClusterMutex table=UP_MUTEX id=MUTEX_ID generator=UP_MUTEX_GEN"
                    + " declared=sequence(UP_MUTEX_SEQ,alloc=1)"
                    + " backing=TABLE UP_MUTEX_SEQ next_val=1 rows=0 max-id=null";

    @TempDir Path dir;

    @Test
    void removedDefinitionsAreNoDrift() throws IOException {
        SnapshotComparison result = compare(WITH_TABLE, WITHOUT_TABLE, true);
        assertTrue(result.isZeroDrift(), String.join("\n", result.report("test")));
        assertTrue(result.getDeclarationChanges().get(0).isFound());
    }

    @Test
    void withoutTheEntryTheyAreGeneratorDrift() throws IOException {
        SnapshotComparison result = compare(WITH_TABLE, WITHOUT_TABLE, false);
        assertTrue(result.isGeneratorDrift());
        assertFalse(result.isZeroDrift());
    }

    @Test
    void aChangedBackingIsStillDrift() throws IOException {
        String otherValue = WITHOUT_TABLE.replace("next_val=1", "next_val=2");
        SnapshotComparison result = compare(WITH_TABLE, otherValue, true);
        assertTrue(result.isGeneratorDrift());
        assertFalse(result.isZeroDrift());
    }

    @Test
    void definitionsTheRunStillDeclaresAreNotFound() throws IOException {
        SnapshotComparison result = compare(WITH_TABLE, WITH_TABLE, true);
        assertFalse(result.getDeclarationChanges().get(0).isFound());
        assertFalse(result.isZeroDrift());
    }

    @Test
    void aBaselineThatAllocatesFromTheTableIsNotFound() throws IOException {
        String backedByTable =
                WITH_TABLE.replace(
                        "backing=TABLE UP_MUTEX_SEQ next_val=1",
                        "backing=TABLE-ROW hibernate_sequences[UP_MUTEX_PROP] next_val=1");
        String runBackedByTable =
                WITHOUT_TABLE.replace(
                        "backing=TABLE UP_MUTEX_SEQ next_val=1",
                        "backing=TABLE-ROW hibernate_sequences[UP_MUTEX_PROP] next_val=1");
        SnapshotComparison result = compare(backedByTable, runBackedByTable, true);
        assertEquals(1, result.getDeclarationChanges().get(0).getBaselineBacked().size());
        assertFalse(result.isZeroDrift());
    }

    /**
     * Every 5.17 baseline, compared with a copy whose generators.txt lacks only the
     * hibernate_sequences definitions (what Hibernate 5.2's mappings produce), shows zero drift
     * with that entry in intended-changes.txt.
     */
    @Test
    void the517BaselinesWithoutTheDefinitionsAreNoDrift() throws IOException {
        File set = new File("../tests/db/snapshots/5.17").getCanonicalFile();
        File intended = dir.resolve("intended-changes.txt").toFile();
        Files.write(
                intended.toPath(),
                Arrays.asList("generators declared -table(hibernate_sequences) MOD-D33"),
                StandardCharsets.UTF_8);
        File[] vendors = set.listFiles(f -> new File(f, "generators.txt").isFile());
        assertTrue(vendors != null && vendors.length > 0, "no baselines in " + set);
        for (File vendor : vendors) {
            File current = dir.resolve(vendor.getName()).toFile();
            current.mkdirs();
            for (String name : Arrays.asList("schema.txt", "schema-normalized.txt")) {
                Files.copy(vendor.toPath().resolve(name), current.toPath().resolve(name));
            }
            List<String> generators = new java.util.ArrayList<>();
            for (String line :
                    Files.readAllLines(vendor.toPath().resolve("generators.txt"), StandardCharsets.UTF_8)) {
                generators.add(line.replaceAll("\\+table\\(hibernate_sequences\\[[^\\]]*\\],alloc=[^)]*\\)", ""));
            }
            Files.write(current.toPath().resolve("generators.txt"), generators, StandardCharsets.UTF_8);
            SnapshotComparison result =
                    SnapshotComparison.compare(
                            vendor,
                            current,
                            SnapshotComparison.SequenceValues.EXACT,
                            Collections.emptyList(),
                            SnapshotComparison.readDeclarationChanges(intended));
            assertTrue(result.isZeroDrift(), vendor.getName() + "\n" + String.join("\n", result.report("test")));
            assertEquals(49, result.getDeclarationChanges().get(0).getBaselineDeclared(), vendor.getName());
        }
    }

    /** What dbMigrate leaves: other rows, and tables of the portlets, which uPortal's snapshot shows. */
    @Test
    void aCopyIsFineOnEveryDatabase() throws IOException {
        for (File baseline : new File("../tests/db/snapshots/6.0").getCanonicalFile().listFiles(File::isDirectory)) {
            File copy = copyOf(baseline);
            append(copy, "[tables]", "BOOKMARK_STORE");
            append(copy, "[columns]", "BOOKMARK_STORE.ID bigint(19,0) not null");
            append(copy, "[row counts]", "BOOKMARK_STORE 7");
            append(copy, "[sequences]", "UP_ATTACHMENT_SEQ increment=1 min=1 max=9 cycle=N cache=20 value=1");
            assertEquals(Collections.emptyList(), SnapshotComparison.problemsOfCopy(baseline, copy), baseline.getName());
        }
    }

    @Test
    void whatUPortalDoesNotDeclareIsAProblem() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/oracle-23").getCanonicalFile();
        for (String[] extra :
                new String[][] {
                    {"[columns]", "UP_USER.EXTRA NUMBER(19,0)"},
                    {"[columns]", "UP_JGROUPS_SERVER.EXTRA NUMBER(19,0)"},
                    {"[tables]", "UP_EXTRA"},
                    {"[sequences]", "UP_EXTRA_SEQ increment=1 min=1 max=9 cycle=N cache=20 value=1"},
                    {"[indexes]", "UP_USER (USER_DFLT_USR_ID)"},
                }) {
            File copy = copyOf(baseline);
            append(copy, extra[0], extra[1]);
            List<String> problems = SnapshotComparison.problemsOfCopy(baseline, copy);
            assertEquals(1, problems.size(), extra[1] + ": " + problems);
            assertTrue(problems.get(0).startsWith("schema: + " + extra[0]), problems.get(0));
        }
    }

    @Test
    void aMissingColumnIsAProblem() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/oracle-23").getCanonicalFile();
        File copy = copyOf(baseline);
        replace(copy, "schema-normalized.txt", "(?m)^UP_USER\\.USER_NAME .*\\R", "");
        List<String> problems = SnapshotComparison.problemsOfCopy(baseline, copy);
        assertEquals(2, problems.size(), problems.toString());
        assertTrue(problems.get(0).startsWith("schema: - [columns] UP_USER.USER_NAME "), problems.get(0));
        assertTrue(problems.get(1).startsWith("schema: - [text columns] UP_USER.USER_NAME "), problems.get(1));
    }

    /** UP_PORTLET_DEF has ids up to 93 and an allocationSize of 5, so 98 is the first value that is safe. */
    @Test
    void theNextValueHasToLeaveRoomForAWholeAllocation() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/oracle-23").getCanonicalFile();
        assertTrue(read(baseline, "generators.txt").contains("sequence(UP_PORTLET_DEF_SEQ,alloc=5) "));
        assertTrue(read(baseline, "generators.txt").contains(" max-id=93"));
        for (int next : new int[] {1, 93, 94, 97}) {
            File copy = copyOf(baseline);
            replace(copy, "next-values.txt", "(?m)^UP_PORTLET_DEF_SEQ .*", "UP_PORTLET_DEF_SEQ " + next);
            assertEquals(
                    Collections.singletonList(
                            "generator: the next value for UP_PORTLET_DEF is " + next + " and has to be 98 or more"),
                    SnapshotComparison.problemsOfCopy(baseline, copy));
        }
        File copy = copyOf(baseline);
        replace(copy, "next-values.txt", "(?m)^UP_PORTLET_DEF_SEQ .*", "UP_PORTLET_DEF_SEQ 98");
        assertEquals(Collections.emptyList(), SnapshotComparison.problemsOfCopy(baseline, copy));
    }

    /** MySQL has a table with one row for each generator. */
    @Test
    void theRowOfAGeneratorTableIsCheckedToo() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/mysql-9.7").getCanonicalFile();
        File copy = copyOf(baseline);
        replace(copy, "generators.txt", "(?i)(?<prefix>TABLE up_portlet_def_seq next_val=)\\d+", "${prefix}97");
        List<String> problems = SnapshotComparison.problemsOfCopy(baseline, copy);
        assertEquals(1, problems.size(), problems.toString());
        assertTrue(problems.get(0).contains("is 97 and has to be 98 or more"), problems.get(0));
    }

    @Test
    void idsWithoutAGeneratorAreAProblem() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/oracle-23").getCanonicalFile();
        File copy = copyOf(baseline);
        replace(copy, "generators.txt", "backing=SEQUENCE UP_PORTLET_DEF_SEQ increment=\\d+ value=\\d+", "backing=MISSING");
        assertEquals(
                Collections.singletonList("generator: nothing backs UP_PORTLET_DEF, which has ids up to 93"),
                SnapshotComparison.problemsOfCopy(baseline, copy));

        File unread = copyOf(baseline);
        replace(unread, "next-values.txt", "(?m)^UP_PORTLET_DEF_SEQ .*\\R", "");
        assertEquals(1, SnapshotComparison.problemsOfCopy(baseline, unread).size());
    }

    /** RESTART WITH also changes the start of a sequence of SQL Server. */
    @Test
    void aRestartedSequenceIsFineAndAnotherIncrementIsNot() throws IOException {
        File baseline = new File("../tests/db/snapshots/6.0/sqlserver-2025").getCanonicalFile();
        File restarted = copyOf(baseline);
        replace(restarted, "schema-normalized.txt", "(?m)^(UP_PORTLET_DEF_SEQ) start=1 ", "$1 start=98 ");
        assertEquals(Collections.emptyList(), SnapshotComparison.problemsOfCopy(baseline, restarted));
        File other = copyOf(baseline);
        replace(other, "schema-normalized.txt", "(?m)^(UP_PORTLET_DEF_SEQ) start=1 increment=5 ", "$1 start=98 increment=1 ");
        assertEquals(2, SnapshotComparison.problemsOfCopy(baseline, other).size());
    }

    /** A copy of a baseline, with sequences that are far above the ids. */
    private File copyOf(File baseline) throws IOException {
        File copy = Files.createTempDirectory(dir, "copy").toFile();
        for (String name : Arrays.asList("schema.txt", "schema-normalized.txt", "generators.txt")) {
            Files.copy(baseline.toPath().resolve(name), copy.toPath().resolve(name));
        }
        List<String> next = new java.util.ArrayList<>();
        boolean sequences = false;
        for (String line : read(baseline, "schema.txt").split("\\R")) {
            if (line.startsWith("[")) {
                sequences = line.equals("[sequences]");
            } else if (sequences) {
                next.add(line.split(" ")[0] + " 1000000");
            }
        }
        Files.write(copy.toPath().resolve("next-values.txt"), next, StandardCharsets.UTF_8);
        return copy;
    }

    private static void append(File snapshot, String section, String line) throws IOException {
        for (String name : Arrays.asList("schema.txt", "schema-normalized.txt")) {
            String text = read(snapshot, name);
            assertTrue(text.contains(section + "\n"), section);
            write(snapshot, name, text.replace(section + "\n", section + "\n" + line + "\n"));
        }
    }

    private static void replace(File snapshot, String name, String pattern, String replacement) throws IOException {
        String before = read(snapshot, name);
        String after = before.replaceAll(pattern, replacement);
        assertFalse(before.equals(after), pattern + " matches nothing");
        write(snapshot, name, after);
    }

    private static String read(File snapshot, String name) throws IOException {
        return new String(Files.readAllBytes(snapshot.toPath().resolve(name)), StandardCharsets.UTF_8);
    }

    private static void write(File snapshot, String name, String text) throws IOException {
        Files.write(snapshot.toPath().resolve(name), text.getBytes(StandardCharsets.UTF_8));
    }

    private static final String KEY_INDEX = "index IDX_KEY on UP_MEMBER(KEY_ID,KIND) MOD-D12";

    @Test
    void anAddedIndexIsNoDrift() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Arrays.asList("UP_MEMBER PK unique (ID)"),
                        Arrays.asList("UP_MEMBER PK unique (ID)", "UP_MEMBER IDX_KEY (KEY_ID, KIND)"),
                        "postgres-18");
        assertTrue(result.isZeroDrift(), String.join("\n", result.report("test")));
        assertTrue(result.getIndexChanges().get(0).isFound());
    }

    /** PostgreSQL writes names in lower case. */
    @Test
    void anAddedIndexIsFoundInAnyCase() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Collections.emptyList(),
                        Arrays.asList("up_member idx_key (key_id, kind)"),
                        "postgres-18");
        assertTrue(result.isZeroDrift(), String.join("\n", result.report("test")));
    }

    /** MySQL and MariaDB: the declared index takes the place of the one made for the foreign key. */
    @Test
    void anAddedIndexCanReplaceTheOneOfAForeignKey() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Arrays.asList("up_member FK_1a2b (KEY_ID, KIND)"),
                        Arrays.asList("up_member IDX_KEY (KEY_ID, KIND)"),
                        "mariadb-12.3");
        assertTrue(result.isZeroDrift(), String.join("\n", result.report("test")));
        assertEquals("FK_1a2b", result.getIndexChanges().get(0).getReplaced());
    }

    /** HSQLDB keeps both. */
    @Test
    void theIndexOfAForeignKeyCanStay() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Arrays.asList("UP_MEMBER FK_1A2B (KEY_ID, KIND)"),
                        Arrays.asList("UP_MEMBER FK_1A2B (KEY_ID, KIND)", "UP_MEMBER IDX_KEY (KEY_ID, KIND)"),
                        "hsqldb");
        assertTrue(result.isZeroDrift(), String.join("\n", result.report("test")));
    }

    /** The others don't drop an index on their own. */
    @Test
    void anIndexThatIsGoneFromAnotherDatabaseIsDrift() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Arrays.asList("UP_MEMBER FK_1A2B (KEY_ID, KIND)"),
                        Arrays.asList("UP_MEMBER IDX_KEY (KEY_ID, KIND)"),
                        "hsqldb");
        assertTrue(result.isStructureDrift());
        assertFalse(result.isZeroDrift());
    }

    /** A new baseline has the index, and the line for it has to go. */
    @Test
    void aListedIndexThatTheBaselineHasIsNotFound() throws IOException {
        List<String> same = Arrays.asList("UP_MEMBER IDX_KEY (KEY_ID, KIND)");
        SnapshotComparison result = compareIndexes(same, same, "postgres-18");
        assertFalse(result.getIndexChanges().get(0).isFound());
        assertFalse(result.isZeroDrift());
    }

    @Test
    void aListedIndexThatIsMissingIsDrift() throws IOException {
        List<String> same = Arrays.asList("UP_MEMBER PK unique (ID)");
        SnapshotComparison result = compareIndexes(same, same, "postgres-18");
        assertFalse(result.getIndexChanges().get(0).isFound());
        assertFalse(result.isZeroDrift());
    }

    @Test
    void aListedIndexOnOtherColumnsIsDrift() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Collections.emptyList(),
                        Arrays.asList("UP_MEMBER IDX_KEY (KIND, KEY_ID)"),
                        "postgres-18");
        assertFalse(result.isZeroDrift());
    }

    @Test
    void anIndexThatIsNotListedIsStillDrift() throws IOException {
        SnapshotComparison result =
                compareIndexes(
                        Collections.emptyList(),
                        Arrays.asList("UP_MEMBER IDX_KEY (KEY_ID, KIND)", "UP_MEMBER IDX_KIND (KIND)"),
                        "postgres-18");
        assertTrue(result.isStructureDrift());
        assertFalse(result.isZeroDrift());
    }

    private SnapshotComparison compareIndexes(
            List<String> baselineIndexes, List<String> currentIndexes, String vendor)
            throws IOException {
        File baseline = snapshot("baseline", WITHOUT_TABLE);
        File current = snapshot("current", WITHOUT_TABLE);
        writeIndexes(baseline, baselineIndexes);
        writeIndexes(current, currentIndexes);
        File intended = dir.resolve("intended-changes.txt").toFile();
        Files.write(intended.toPath(), Arrays.asList(KEY_INDEX), StandardCharsets.UTF_8);
        assertTrue(SnapshotComparison.readIntendedChanges(intended).isEmpty());
        return SnapshotComparison.compare(
                baseline,
                current,
                SnapshotComparison.SequenceValues.EXACT,
                Collections.emptyList(),
                Collections.emptyList(),
                SnapshotComparison.readIndexChanges(intended, vendor));
    }

    private static void writeIndexes(File snapshot, List<String> indexes) throws IOException {
        List<String> named = new java.util.ArrayList<>(Arrays.asList("[indexes]"));
        List<String> normalized = new java.util.ArrayList<>(named);
        for (String index : indexes) {
            named.add(index);
            normalized.add(index.replaceFirst(" \\S+", "").toUpperCase(java.util.Locale.ROOT));
        }
        Files.write(new File(snapshot, "schema.txt").toPath(), named, StandardCharsets.UTF_8);
        Files.write(
                new File(snapshot, "schema-normalized.txt").toPath(), normalized, StandardCharsets.UTF_8);
    }

    private SnapshotComparison compare(String baselineEntity, String currentEntity, boolean listed)
            throws IOException {
        File baseline = snapshot("baseline", baselineEntity);
        File current = snapshot("current", currentEntity);
        File intended = dir.resolve("intended-changes.txt").toFile();
        Files.write(
                intended.toPath(),
                Arrays.asList("generators declared -table(hibernate_sequences) MOD-D33"),
                StandardCharsets.UTF_8);
        List<SnapshotComparison.DeclarationChange> declarations =
                listed
                        ? SnapshotComparison.readDeclarationChanges(intended)
                        : Collections.emptyList();
        assertTrue(SnapshotComparison.readIntendedChanges(intended).isEmpty());
        return SnapshotComparison.compare(
                baseline,
                current,
                SnapshotComparison.SequenceValues.EXACT,
                Collections.emptyList(),
                declarations);
    }

    private File snapshot(String name, String entity) throws IOException {
        File d = dir.resolve(name).toFile();
        d.mkdirs();
        List<String> schema = Arrays.asList("[tables]", "UP_MUTEX");
        Files.write(new File(d, "schema.txt").toPath(), schema, StandardCharsets.UTF_8);
        Files.write(
                new File(d, "schema-normalized.txt").toPath(), schema, StandardCharsets.UTF_8);
        Files.write(
                new File(d, "generators.txt").toPath(),
                Arrays.asList("[entities]", entity),
                StandardCharsets.UTF_8);
        return d;
    }
}
