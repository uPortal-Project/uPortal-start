package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Recorded differences: several files together allow exactly what they record, and nothing else. */
class DataExportComparisonTest {

    private static final String CHANGED =
            "--- reference/owner/c.xml\n+++ export/owner/c.xml\n"
                    + "@@ -1,3 +1,2 @@\n <c>\n-<desc/>\n </c>\n";
    private static final String ADDED =
            "--- /dev/null\n+++ export/owner/b.xml\n@@ -0,0 +1 @@\n+<b/>\n";

    @TempDir Path dir;
    private Path expected;
    private Path actual;
    private final DataExportComparison comparison = new DataExportComparison("5.17", "current");

    @BeforeEach
    void exports() throws IOException {
        expected = dir.resolve("expected");
        actual = dir.resolve("actual");
        write(expected, "owner/a.xml", "<a>\n<desc/>\n</a>\n");
        write(expected, "owner/c.xml", "<c>\n<desc/>\n</c>\n");
        write(actual, "owner/a.xml", "<a>\n<desc/>\n</a>\n");
        write(actual, "owner/b.xml", "<b/>\n");
        write(actual, "owner/c.xml", "<c>\n</c>\n");
    }

    @Test
    void recordedDiffsMergeInFileOrderUnderTheLabelsOfTheRun() {
        assertEquals(diff(), comparison.merge(List.of(CHANGED, ADDED)));
        assertEquals("", comparison.merge(List.of()));
    }

    @Test
    void aFileThatIsNotRecordedIsStillADifference() throws IOException {
        write(actual, "owner/a.xml", "<a>\n</a>\n");
        assertNotEquals(diff(), comparison.merge(List.of(CHANGED, ADDED)));
    }

    @Test
    void aRecordedDifferenceThatIsGoneIsADifference() throws IOException {
        write(actual, "owner/c.xml", "<c>\n<desc/>\n</c>\n");
        assertNotEquals(diff(), comparison.merge(List.of(CHANGED, ADDED)));
    }

    @Test
    void oneFileInTwoRecordedDiffsIsRefused() {
        assertThrows(
                IllegalArgumentException.class, () -> comparison.merge(List.of(CHANGED, CHANGED)));
    }

    private String diff() {
        return comparison.compare(expected.toFile(), actual.toFile()).getDiff();
    }

    private static void write(Path side, String path, String text) throws IOException {
        Path file = side.resolve(path);
        Files.createDirectories(file.getParent());
        Files.write(file, text.getBytes(StandardCharsets.UTF_8));
    }
}
