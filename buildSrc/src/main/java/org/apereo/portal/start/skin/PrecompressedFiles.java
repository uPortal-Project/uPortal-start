package org.apereo.portal.start.skin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Keeps the {@code .gz} copies of scripts and stylesheets in the uPortal WAR true to their files.
 *
 * <p>uPortal's WAR holds a {@code <file>.gz} beside the skin files every page loads, and its
 * web.xml turns on the precompressed option of Tomcat's default servlet.  Tomcat then sends the
 * {@code .gz} to every client that accepts gzip, whenever it exists:  it doesn't compare it with
 * {@code <file>}, and it takes the ETag and Last-Modified from {@code <file>}.  So a file that the
 * overlay compiles over one of uPortal's (a site's own defaultSkin.css) or replaces in
 * src/main/webapp needs its {@code .gz} written again, or gzip clients get uPortal's old content.
 */
public final class PrecompressedFiles {

    private static final List<String> EXTENSIONS = Arrays.asList(".css", ".js");

    private PrecompressedFiles() {}

    private static boolean compressible(String name) {
        return EXTENSIONS.stream().anyMatch(name::endsWith);
    }

    private static List<Path> walk(Path dir) throws IOException {
        if (!Files.isDirectory(dir)) {
            return new ArrayList<>();
        }
        try (Stream<Path> paths = Files.walk(dir)) {
            return paths.filter(Files::isRegularFile).sorted().collect(Collectors.toList());
        }
    }

    /** Writes {@code target} as the gzip of {@code source}. */
    public static void gzip(Path source, Path target) throws IOException {
        Files.createDirectories(target.getParent());
        try (OutputStream out = new GZIPOutputStream(Files.newOutputStream(target))) {
            Files.copy(source, out);
        }
    }

    /**
     * Writes the {@code .gz} of every script and stylesheet in {@code dir} again, and deletes each
     * {@code .gz} whose file is gone.  Returns the files it compressed, relative to {@code dir}.
     */
    public static List<String> rewrite(File dir) throws IOException {
        final Path base = dir.toPath();
        final List<String> written = new ArrayList<>();
        for (Path path : walk(base)) {
            final String name = path.getFileName().toString();
            if (name.endsWith(".gz")) {
                final Path file = path.resolveSibling(name.substring(0, name.length() - 3));
                if (!Files.isRegularFile(file)) {
                    Files.delete(path);
                }
            } else if (compressible(name)) {
                gzip(path, path.resolveSibling(name + ".gz"));
                written.add(base.relativize(path).toString().replace(File.separatorChar, '/'));
            }
        }
        return written;
    }

    /**
     * For each script and stylesheet in the overlay's {@code webappDir} that replaces a file of
     * {@code upstreamWar} with a {@code .gz}, writes a new {@code .gz} under {@code outputDir}, at
     * the same path.  Paths under {@code skip} (a directory prefix, such as the compiled skins that
     * {@link #rewrite} handles) are left out.  Returns the paths it wrote.
     */
    public static List<String> replacements(File webappDir, File upstreamWar, File outputDir, String skip)
            throws IOException {
        final Set<String> upstreamGz = new HashSet<>();
        try (ZipFile war = new ZipFile(upstreamWar)) {
            for (Enumeration<? extends ZipEntry> e = war.entries(); e.hasMoreElements(); ) {
                final String name = e.nextElement().getName();
                if (name.endsWith(".gz")) {
                    upstreamGz.add(name);
                }
            }
        }
        final Path base = webappDir.toPath();
        final List<String> written = new ArrayList<>();
        for (Path path : walk(base)) {
            final String relative = base.relativize(path).toString().replace(File.separatorChar, '/');
            if (compressible(relative)
                    && !(skip != null && relative.startsWith(skip))
                    && upstreamGz.contains(relative + ".gz")) {
                gzip(path, outputDir.toPath().resolve(relative + ".gz"));
                written.add(relative);
            }
        }
        return written;
    }

    private static byte[] read(ZipFile zip, ZipEntry entry, boolean gunzip) throws IOException {
        try (InputStream raw = zip.getInputStream(entry);
                InputStream in = gunzip ? new GZIPInputStream(raw) : raw) {
            final ByteArrayOutputStream out = new ByteArrayOutputStream();
            in.transferTo(out);
            return out.toByteArray();
        }
    }

    /**
     * The {@code .gz} entries of {@code war} that Tomcat would send wrongly:  one without its file,
     * and one that doesn't unzip to its file.  Empty when every copy is true to its file.
     */
    public static List<String> problems(File war) throws IOException {
        final List<String> problems = new ArrayList<>();
        try (ZipFile zip = new ZipFile(war)) {
            for (Enumeration<? extends ZipEntry> e = zip.entries(); e.hasMoreElements(); ) {
                final ZipEntry gz = e.nextElement();
                final String name = gz.getName();
                if (!name.endsWith(".gz") || !compressible(name.substring(0, name.length() - 3))) {
                    continue;
                }
                final ZipEntry file = zip.getEntry(name.substring(0, name.length() - 3));
                if (file == null) {
                    problems.add(name + ": no " + name.substring(0, name.length() - 3) + " beside it");
                    continue;
                }
                final byte[] unzipped;
                try {
                    unzipped = read(zip, gz, true);
                } catch (IOException ex) {
                    problems.add(name + ": not a gzip file (" + ex.getMessage() + ")");
                    continue;
                }
                if (!Arrays.equals(unzipped, read(zip, file, false))) {
                    problems.add(name + ": doesn't unzip to " + file.getName() + ", which changed after it was written");
                }
            }
        }
        return problems;
    }
}
