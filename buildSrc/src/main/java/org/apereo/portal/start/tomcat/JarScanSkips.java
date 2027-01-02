package org.apereo.portal.start.tomcat;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * The jars that Tomcat leaves out of its scan of a webapp's libraries ({@code jarsToSkip} in {@code
 * etc/tomcat/conf/catalina.properties}), and a check that they hold nothing the scan looks for. At
 * every start Tomcat reads each class of the other jars, to find annotations such as
 * {@code @WebServlet} and the classes that a {@code ServletContainerInitializer} asks for.
 */
public final class JarScanSkips {

    private static final String PREFIX = "tomcat.util.scan.StandardJarScanFilter.";

    /** The annotations that Tomcat itself looks for, without {@code javax} or {@code jakarta}. */
    private static final Set<String> SERVLET_ANNOTATIONS =
            Set.of(
                    "/servlet/annotation/WebServlet",
                    "/servlet/annotation/WebFilter",
                    "/servlet/annotation/WebListener");

    private final List<Pattern> skip;
    private final List<Pattern> scan;

    private JarScanSkips(List<Pattern> skip, List<Pattern> scan) {
        this.skip = skip;
        this.scan = scan;
    }

    /** Reads {@code jarsToSkip} and {@code jarsToScan} from a {@code catalina.properties}. */
    public static JarScanSkips read(File catalinaProperties) throws IOException {
        final Properties properties = new Properties();
        try (InputStream in = Files.newInputStream(catalinaProperties.toPath())) {
            properties.load(in);
        }
        return new JarScanSkips(
                patterns(properties.getProperty(PREFIX + "jarsToSkip")),
                patterns(properties.getProperty(PREFIX + "jarsToScan")));
    }

    private static List<Pattern> patterns(String value) {
        if (value == null) {
            return Collections.emptyList();
        }
        return Stream.of(value.split(","))
                .map(String::trim)
                .filter(glob -> !glob.isEmpty())
                .map(JarScanSkips::glob)
                .collect(Collectors.toList());
    }

    private static Pattern glob(String glob) {
        final StringBuilder regex = new StringBuilder();
        for (char c : glob.toCharArray()) {
            regex.append(c == '*' ? ".*" : c == '?' ? "." : Pattern.quote(String.valueOf(c)));
        }
        return Pattern.compile(regex.toString());
    }

    /** Whether Tomcat skips a jar of this name: {@code jarsToScan} wins over {@code jarsToSkip}. */
    public boolean skips(String jarName) {
        return matches(skip, jarName) && !matches(scan, jarName);
    }

    /** Whether both lists have the same patterns, in any order. */
    public boolean hasSamePatternsAs(JarScanSkips other) {
        return texts(skip).equals(texts(other.skip)) && texts(scan).equals(texts(other.scan));
    }

    private static Set<String> texts(List<Pattern> patterns) {
        return patterns.stream().map(Pattern::pattern).collect(Collectors.toSet());
    }

    /**
     * Fails when Tomcat would miss something in the WAR, with the committed list or with the one of
     * the installed Tomcat. A change of the committed list reaches that Tomcat only through
     * tomcatConfig. One of the two files can be missing: a checkout may have no Tomcat, and an
     * image with the data tools may have only what is installed.
     *
     * @param tomcatJars the jars of the installed Tomcat that every webapp sees, if there is one
     * @param directory for copies of the WAR's libraries, which are gone again at the end
     */
    public static void check(
            File war,
            File committed,
            File installed,
            Collection<File> tomcatJars,
            File directory)
            throws IOException {
        if (!committed.isFile() && !installed.isFile()) {
            throw new IllegalStateException(
                    "Neither "
                            + committed
                            + " nor "
                            + installed
                            + " exists, so the check can't tell which jars Tomcat skips."
                            + " Restore the first one, or copy it into your image.");
        }
        try (WebappLibraries webapp = new WebappLibraries(war, tomcatJars, directory)) {
            if (!committed.isFile()) {
                fail(
                        read(installed).problems(webapp),
                        war,
                        "Add each jar to jarsToScan in " + installed);
                return;
            }
            final JarScanSkips list = read(committed);
            fail(
                    list.problems(webapp),
                    war,
                    "Add each jar to jarsToScan in "
                            + committed
                            + ", and run ./gradlew tomcatConfig");
            if (installed.isFile()) {
                final JarScanSkips installedList = read(installed);
                if (!installedList.hasSamePatternsAs(list)) {
                    fail(
                            installedList.problems(webapp),
                            war,
                            "The list in "
                                    + committed
                                    + " is right, but the installed Tomcat has another one, "
                                    + installed
                                    + ". Run ./gradlew tomcatConfig");
                }
            }
        }
    }

    private static void fail(List<String> problems, File war, String remedy) {
        if (!problems.isEmpty()) {
            throw new IllegalStateException(
                    "Tomcat would miss these in "
                            + war.getName()
                            + ", because jarsToSkip names their jars:\n  "
                            + String.join("\n  ", problems)
                            + "\n"
                            + remedy
                            + ".");
        }
    }

    private static boolean matches(List<Pattern> patterns, String name) {
        return patterns.stream().anyMatch(pattern -> pattern.matcher(name).matches());
    }

    /**
     * What Tomcat would miss in this webapp, one line for each skipped jar that has something.
     * Empty when the list is right for it.
     */
    List<String> problems(WebappLibraries webapp) throws IOException {
        final List<String> problems = new ArrayList<>();
        for (Map.Entry<String, ZipFile> library : webapp.libraries().entrySet()) {
            if (skips(library.getKey())) {
                final String find = firstFind(library.getValue(), webapp);
                if (find != null) {
                    problems.add(library.getKey() + ": " + find);
                }
            }
        }
        Collections.sort(problems);
        return problems;
    }

    /**
     * The first thing in the jar that Tomcat's scan would use, or null. In a multi-release jar, a
     * class for any Java version counts, also for one that is newer than the Java that runs Tomcat.
     */
    private static String firstFind(ZipFile jar, WebappLibraries webapp) throws IOException {
        for (ZipEntry entry : Collections.list(jar.entries())) {
            final String name = entry.getName();
            if (name.equals("META-INF/web-fragment.xml")
                    || name.startsWith("META-INF/resources/") && !entry.isDirectory()
                    || name.startsWith("META-INF/") && name.endsWith(".tld")) {
                return name;
            }
            if (name.endsWith(".class")) {
                final ClassSummary found;
                try (InputStream in = jar.getInputStream(entry)) {
                    found = ClassSummary.read(in.readAllBytes());
                } catch (ClassSummary.UnreadableException e) {
                    // Tomcat can't read it either, and goes on. icu4j 2.6.1 has such a class
                    continue;
                }
                if (found.classAnnotations().stream().anyMatch(JarScanSkips::isForTomcat)) {
                    return name;
                }
                final String initializer = webapp.initializerFor(found);
                if (initializer != null) {
                    return name + ", for " + initializer;
                }
            }
        }
        return null;
    }

    private static boolean isForTomcat(String annotation) {
        return SERVLET_ANNOTATIONS.contains(annotation.replaceFirst("^(javax|jakarta)", ""));
    }
}
