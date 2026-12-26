package org.apereo.portal.start.tomcat;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;

/**
 * The jars that Tomcat leaves out of its scan of a webapp's libraries ({@code jarsToSkip} in
 * {@code etc/tomcat/conf/catalina.properties}), and a check that they hold nothing the scan looks
 * for. At every start Tomcat reads each class of the other jars, to find annotations such as
 * {@code @WebServlet} and the classes that a {@code ServletContainerInitializer} asks for.
 */
public final class JarScanSkips {

    private static final String PREFIX = "tomcat.util.scan.StandardJarScanFilter.";
    private static final String LIB = "WEB-INF/lib/";

    /**
     * What makes Tomcat or Spring's {@code ServletContainerInitializer} pick up a class: the
     * servlet and WebSocket annotations, and the types that a webapp's initializers and endpoints
     * extend. Class files hold these names as they are, in {@code javax} or {@code jakarta}. Types
     * that another initializer asks for with {@code @HandlesTypes}, such as Jersey's, aren't here.
     */
    private static final Pattern FOUND_BY_SCAN =
            Pattern.compile(
                    "L(javax|jakarta)/servlet/annotation/Web(Servlet|Filter|Listener);"
                            + "|L(javax|jakarta)/websocket/server/ServerEndpoint;"
                            + "|(javax|jakarta)/websocket/(Endpoint|server/ServerApplicationConfig)(?![\\w$])"
                            + "|org/springframework/[\\w/]*(WebApplication|HttpSessionApplication|Dispatcher|DispatcherServlet|Servlet|ContextLoader)Initializer(?![\\w$])");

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
     * tomcatConfig. One of the two files can be missing: a checkout may have no Tomcat, and an image
     * with the data tools may have only what is installed.
     */
    public static void check(File war, File committed, File installed) throws IOException {
        if (!committed.isFile()) {
            if (!installed.isFile()) {
                throw new IllegalStateException(
                        "Neither "
                                + committed
                                + " nor "
                                + installed
                                + " exists, so the check can't tell which jars Tomcat skips. Restore"
                                + " the first one, or copy it into your image.");
            }
            fail(read(installed).problems(war), war, "Add each jar to jarsToScan in " + installed);
            return;
        }
        final JarScanSkips list = read(committed);
        fail(
                list.problems(war),
                war,
                "Add each jar to jarsToScan in " + committed + ", and run ./gradlew tomcatConfig");
        if (installed.isFile()) {
            final JarScanSkips installedList = read(installed);
            if (!installedList.hasSamePatternsAs(list)) {
                fail(
                        installedList.problems(war),
                        war,
                        "The list in "
                                + committed
                                + " is right, but the installed Tomcat has another one, "
                                + installed
                                + ". Run ./gradlew tomcatConfig");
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
     * What Tomcat would miss in this WAR, one line for each skipped jar and kind of find. Empty
     * when the list is right for the WAR.
     */
    public List<String> problems(File war) throws IOException {
        final List<String> problems = new ArrayList<>();
        try (ZipFile zip = new ZipFile(war)) {
            final Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                final ZipEntry entry = entries.nextElement();
                final String path = entry.getName();
                if (!path.startsWith(LIB) || !path.endsWith(".jar")) {
                    continue;
                }
                final String jarName = path.substring(LIB.length());
                if (skips(jarName)) {
                    try (InputStream in = zip.getInputStream(entry)) {
                        final String find = firstFind(in);
                        if (find != null) {
                            problems.add(jarName + ": " + find);
                        }
                    }
                }
            }
        }
        Collections.sort(problems);
        return problems;
    }

    /** The first thing in the jar that Tomcat's scan would use, or null. */
    private static String firstFind(InputStream jar) throws IOException {
        final ZipInputStream in = new ZipInputStream(jar);
        ZipEntry entry;
        while ((entry = in.getNextEntry()) != null) {
            final String name = entry.getName();
            if (name.equals("META-INF/web-fragment.xml")
                    || name.startsWith("META-INF/resources/") && !entry.isDirectory()
                    || name.startsWith("META-INF/") && name.endsWith(".tld")) {
                return name;
            }
            if (name.endsWith(".class")
                    && isFoundByScan(new String(in.readAllBytes(), StandardCharsets.ISO_8859_1))) {
                return name;
            }
        }
        return null;
    }

    /** The pattern alone takes three times as long: the plain searches rule out nearly all classes. */
    private static boolean isFoundByScan(String classFile) {
        return (classFile.contains("/servlet/annotation/Web")
                        || classFile.contains("/websocket/")
                        || classFile.contains("Initializer"))
                && FOUND_BY_SCAN.matcher(classFile).find();
    }
}
