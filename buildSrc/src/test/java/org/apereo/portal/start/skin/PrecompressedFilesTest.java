package org.apereo.portal.start.skin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Seeded faults:  a .gz that no longer matches its file, and one whose file is gone, must be found
 * in a WAR and put right in the overlay's directories.
 */
class PrecompressedFilesTest {

    @TempDir Path dir;

    private static byte[] gzip(String text) throws IOException {
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (OutputStream out = new GZIPOutputStream(bytes)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return bytes.toByteArray();
    }

    private static String gunzip(Path gz) throws IOException {
        try (GZIPInputStream in = new GZIPInputStream(Files.newInputStream(gz))) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private Path war(Map<String, byte[]> entries) throws IOException {
        final Path war = dir.resolve("uPortal.war");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(war))) {
            for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
        }
        return war;
    }

    private Path write(String path, String text) throws IOException {
        final Path file = dir.resolve(path);
        Files.createDirectories(file.getParent());
        Files.write(file, text.getBytes(StandardCharsets.UTF_8));
        return file;
    }

    @Test
    void warWithTrueCopiesHasNoProblems() throws IOException {
        final Map<String, byte[]> entries = new LinkedHashMap<>();
        entries.put("media/skins/respondr/defaultSkin.css", "body{}".getBytes(StandardCharsets.UTF_8));
        entries.put("media/skins/respondr/defaultSkin.css.gz", gzip("body{}"));
        entries.put("WEB-INF/lib/archive.tar.gz", new byte[] {1, 2, 3});
        assertEquals(Collections.emptyList(), PrecompressedFiles.problems(war(entries).toFile()));
    }

    @Test
    void findsAStaleAndAnOrphanCopy() throws IOException {
        final Map<String, byte[]> entries = new LinkedHashMap<>();
        // A site's skin compiled over uPortal's, next to uPortal's .gz
        entries.put("media/skins/respondr/defaultSkin.css", "body{color:red}".getBytes(StandardCharsets.UTF_8));
        entries.put("media/skins/respondr/defaultSkin.css.gz", gzip("body{}"));
        entries.put("media/skins/respondr/gone.css.gz", gzip("a{}"));
        final List<String> problems = PrecompressedFiles.problems(war(entries).toFile());
        assertEquals(2, problems.size(), problems.toString());
        assertTrue(problems.get(0).startsWith("media/skins/respondr/defaultSkin.css.gz: doesn't unzip"), problems.toString());
        assertTrue(problems.get(1).startsWith("media/skins/respondr/gone.css.gz: no "), problems.toString());
    }

    @Test
    void rewriteCompressesEveryScriptAndStylesheetAndDropsOrphans() throws IOException {
        final Path skins = dir.resolve("respondr");
        write("respondr/defaultSkin.css", "body{color:red}");
        Files.write(dir.resolve("respondr/defaultSkin.css.gz"), gzip("body{}"));
        write("respondr/mySkin.css", "p{}");
        write("respondr/abc.aggr.min.js", "x()");
        Files.write(dir.resolve("respondr/gone.css.gz"), gzip("a{}"));
        write("respondr/skin.xml", "<resources/>");

        final List<String> written = PrecompressedFiles.rewrite(skins.toFile());

        assertEquals(Arrays.asList("abc.aggr.min.js", "defaultSkin.css", "mySkin.css"), written);
        assertEquals("body{color:red}", gunzip(skins.resolve("defaultSkin.css.gz")));
        assertEquals("p{}", gunzip(skins.resolve("mySkin.css.gz")));
        assertFalse(Files.exists(skins.resolve("gone.css.gz")));
        assertFalse(Files.exists(skins.resolve("skin.xml.gz")));
    }

    @Test
    void replacementsCompressFilesThatReplaceOnesWithACopy() throws IOException {
        final Map<String, byte[]> upstream = new LinkedHashMap<>();
        upstream.put("webjars/jstree/dist/jstree.min.js", "old()".getBytes(StandardCharsets.UTF_8));
        upstream.put("webjars/jstree/dist/jstree.min.js.gz", gzip("old()"));
        upstream.put("media/skins/respondr/defaultSkin.css.gz", gzip("body{}"));
        final Path war = war(upstream);
        write("webapp/webjars/jstree/dist/jstree.min.js", "new()");
        write("webapp/scripts/own.js", "own()");
        write("webapp/media/skins/respondr/defaultSkin.css", "body{color:red}");

        final Path out = dir.resolve("out");
        final List<String> written =
                PrecompressedFiles.replacements(
                        dir.resolve("webapp").toFile(), war.toFile(), out.toFile(), "media/skins/respondr/");

        assertEquals(Collections.singletonList("webjars/jstree/dist/jstree.min.js"), written);
        assertEquals("new()", gunzip(out.resolve("webjars/jstree/dist/jstree.min.js.gz")));
        assertFalse(Files.exists(out.resolve("scripts/own.js.gz")));
        assertFalse(Files.exists(out.resolve("media/skins/respondr/defaultSkin.css.gz")));
    }
}
