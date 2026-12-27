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

    /** The rows of a copy are the source's, and the portlets have tables of their own. */
    @Test
    void aCopyWithOtherRowsAndTheTablesOfPortletsIsFine() throws IOException {
        File baseline = snapshot("baseline", WITHOUT_TABLE);
        File current =
                snapshot("current", WITHOUT_TABLE.replace("next_val=1 rows=0 max-id=null", "next_val=9 rows=8 max-id=8"));
        for (String name : Arrays.asList("schema.txt", "schema-normalized.txt")) {
            Files.write(
                    new File(current, name).toPath(),
                    Arrays.asList("[tables]", "UP_MUTEX", "BOOKMARKS", "[columns]", "BOOKMARKS ID bigint"),
                    StandardCharsets.UTF_8);
        }
        assertEquals(Collections.emptyList(), SnapshotComparison.problemsOfCopy(baseline, current));
    }

    @Test
    void aCopyWithAnotherSchemaOrAUsedIdIsNot() throws IOException {
        File baseline = snapshot("baseline", WITHOUT_TABLE);
        File current =
                snapshot("current", WITHOUT_TABLE.replace("next_val=1 rows=0 max-id=null", "next_val=7 rows=8 max-id=8"));
        Files.write(
                new File(current, "schema-normalized.txt").toPath(),
                Arrays.asList("[tables]", "UP_MUTEX", "[columns]", "UP_MUTEX EXTRA bigint"),
                StandardCharsets.UTF_8);
        List<String> problems = SnapshotComparison.problemsOfCopy(baseline, current);
        assertEquals(2, problems.size(), problems.toString());
        assertEquals("schema: + [columns] UP_MUTEX EXTRA bigint", problems.get(0));
        assertTrue(problems.get(1).startsWith("generator behind max(id): "), problems.get(1));
    }

    /** PostgreSQL reports the last value of a sequence, and null for an unused one. */
    @Test
    void aSequenceIsBehindWhenItIsUnusedAndIdsAreNot() throws IOException {
        File baseline = snapshot("baseline", WITHOUT_TABLE);
        String sequence = WITHOUT_TABLE.replace("TABLE UP_MUTEX_SEQ next_val=1", "SEQUENCE UP_MUTEX_SEQ increment=1 value=null");
        assertEquals(
                Collections.emptyList(),
                SnapshotComparison.problemsOfCopy(baseline, snapshot("unused", sequence)));
        assertEquals(
                Collections.emptyList(),
                SnapshotComparison.problemsOfCopy(
                        baseline,
                        snapshot("used", sequence.replace("value=null rows=0 max-id=null", "value=4 rows=4 max-id=4"))));
        assertEquals(
                1,
                SnapshotComparison.problemsOfCopy(
                                baseline, snapshot("behind", sequence.replace("max-id=null", "max-id=4")))
                        .size());
    }

    /** RESTART WITH also changes the start of a sequence of SQL Server. */
    @Test
    void aRestartedSequenceIsFineAndAnotherIncrementIsNot() throws IOException {
        File baseline = snapshot("baseline", WITHOUT_TABLE);
        File current = snapshot("current", WITHOUT_TABLE);
        writeSequence(baseline, "start=1 increment=5 min=1");
        writeSequence(current, "start=21 increment=5 min=1");
        assertEquals(Collections.emptyList(), SnapshotComparison.problemsOfCopy(baseline, current));
        writeSequence(current, "start=21 increment=10 min=1");
        assertEquals(1, SnapshotComparison.problemsOfCopy(baseline, current).size());
    }

    private static void writeSequence(File snapshot, String definition) throws IOException {
        Files.write(
                new File(snapshot, "schema-normalized.txt").toPath(),
                Arrays.asList("[tables]", "UP_MUTEX", "[sequences]", "UP_MUTEX_SEQ " + definition + " value=1"),
                StandardCharsets.UTF_8);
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
