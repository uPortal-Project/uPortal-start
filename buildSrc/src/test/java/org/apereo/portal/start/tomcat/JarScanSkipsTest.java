package org.apereo.portal.start.tomcat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;

/** Seeded faults: whatever Tomcat's scan would find in a skipped jar must be reported. */
class JarScanSkipsTest {

    private static final Path COMMITTED = Path.of("../etc/tomcat/conf/catalina.properties");

    @TempDir Path dir;
    private JarScanSkips skips;

    @BeforeEach
    void readList() throws IOException {
        final Path properties = dir.resolve("catalina.properties");
        Files.writeString(
                properties,
                "tomcat.util.scan.StandardJarScanFilter.jarsToSkip=\\\nguava-*.jar,\\\nlog4j*.jar\n"
                        + "tomcat.util.scan.StandardJarScanFilter.jarsToScan=\\\nlog4j-web*.jar\n");
        skips = JarScanSkips.read(properties.toFile());
    }

    private static byte[] zip(Map<String, byte[]> entries) throws IOException {
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (OutputStream out = bytes;
                ZipOutputStream zip = new ZipOutputStream(out)) {
            for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    /** The problems of a WAR with one library that holds one file. */
    private List<String> problems(String jarName, String path, byte[] content) throws IOException {
        final Map<String, byte[]> war = new LinkedHashMap<>();
        war.put("WEB-INF/web.xml", new byte[0]);
        war.put("WEB-INF/lib/" + jarName, zip(Collections.singletonMap(path, content)));
        final Path file = dir.resolve("test.war");
        Files.write(file, zip(war));
        return skips.problems(file.toFile());
    }

    private static byte[] classFile(String superName, String annotation) {
        final ClassWriter writer = new ClassWriter(0);
        writer.visit(Opcodes.V21, Opcodes.ACC_PUBLIC, "edu/example/Found", null, superName, null);
        if (annotation != null) {
            writer.visitAnnotation(annotation, true).visitEnd();
        }
        writer.visitEnd();
        return writer.toByteArray();
    }

    @Test
    void jarsToScanWinsOverJarsToSkip() {
        assertTrue(skips.skips("guava-33.4.jar"));
        assertTrue(skips.skips("log4j-api-2.25.jar"));
        assertFalse(skips.skips("log4j-web-2.25.jar"));
        assertFalse(skips.skips("our-guava-33.4.jar"));
    }

    @Test
    void aPlainLibraryIsNoProblem() throws IOException {
        assertEquals(
                Collections.emptyList(),
                problems("guava-1.jar", "edu/example/Found.class", classFile("java/lang/Object", null)));
    }

    @Test
    void findsAnnotatedClasses() throws IOException {
        for (String annotation :
                new String[] {
                    "Ljakarta/servlet/annotation/WebServlet;",
                    "Ljavax/servlet/annotation/WebFilter;",
                    "Ljakarta/websocket/server/ServerEndpoint;"
                }) {
            assertEquals(
                    List.of("guava-1.jar: edu/example/Found.class"),
                    problems(
                            "guava-1.jar",
                            "edu/example/Found.class",
                            classFile("java/lang/Object", annotation)),
                    annotation);
        }
    }

    @Test
    void findsSpringInitializersThroughTheirBaseClasses() throws IOException {
        for (String base :
                new String[] {
                    "org/springframework/web/WebApplicationInitializer",
                    "org/springframework/web/servlet/support/AbstractAnnotationConfigDispatcherServletInitializer",
                    "org/springframework/security/web/context/AbstractSecurityWebApplicationInitializer",
                    "org/springframework/boot/web/servlet/support/SpringBootServletInitializer"
                }) {
            assertEquals(
                    List.of("guava-1.jar: edu/example/Found.class"),
                    problems("guava-1.jar", "edu/example/Found.class", classFile(base, null)),
                    base);
        }
    }

    @Test
    void findsFragmentsTagLibrariesAndPages() throws IOException {
        for (String path :
                new String[] {
                    "META-INF/web-fragment.xml", "META-INF/tags/our.tld", "META-INF/resources/our.js"
                }) {
            assertEquals(
                    List.of("guava-1.jar: " + path), problems("guava-1.jar", path, new byte[] {1}));
        }
    }

    @Test
    void checksTheInstalledListWhenItDiffersFromTheCommittedOne() throws IOException {
        problems("guava-1.jar", "META-INF/our.tld", new byte[] {1});
        final File war = dir.resolve("test.war").toFile();
        final File skipping = dir.resolve("catalina.properties").toFile();
        final Path scanning = dir.resolve("scanning.properties");
        Files.writeString(
                scanning, Files.readString(skipping.toPath()).replace("log4j-web*", "guava-*"));

        final String committedMessage =
                assertThrows(
                                IllegalStateException.class,
                                () -> JarScanSkips.check(war, skipping, skipping))
                        .getMessage();
        assertTrue(committedMessage.contains("Add each jar to jarsToScan"), committedMessage);

        // The site added the jar to jarsToScan and didn't run tomcatConfig
        final String installedMessage =
                assertThrows(
                                IllegalStateException.class,
                                () -> JarScanSkips.check(war, scanning.toFile(), skipping))
                        .getMessage();
        assertTrue(installedMessage.contains("installed Tomcat has another"), installedMessage);

        JarScanSkips.check(war, scanning.toFile(), scanning.toFile());
        JarScanSkips.check(war, scanning.toFile(), dir.resolve("no-tomcat").toFile());
    }

    /** As in an image with the data tools, which has a Tomcat and not the whole checkout. */
    @Test
    void checksTheInstalledListAloneWhereTheCommittedOneIsMissing() throws IOException {
        problems("guava-1.jar", "META-INF/our.tld", new byte[] {1});
        final File war = dir.resolve("test.war").toFile();
        final File missing = dir.resolve("etc/catalina.properties").toFile();
        final File installed = dir.resolve("catalina.properties").toFile();

        final String message =
                assertThrows(
                                IllegalStateException.class,
                                () -> JarScanSkips.check(war, missing, installed))
                        .getMessage();
        assertTrue(message.contains("jarsToScan in " + installed), message);

        problems("guava-1.jar", "META-INF/our.txt", new byte[] {1});
        JarScanSkips.check(war, missing, installed);

        final String neither =
                assertThrows(
                                IllegalStateException.class,
                                () -> JarScanSkips.check(war, missing, missing))
                        .getMessage();
        assertTrue(neither.contains("copy it into your image"), neither);
    }

    @Test
    void ignoresWhatTomcatScans() throws IOException {
        assertEquals(
                Collections.emptyList(),
                problems("our-tags-1.jar", "META-INF/web-fragment.xml", new byte[] {1}));
    }

    @Test
    void theCommittedListSkipsTheLargeLibrariesAndNoneOfTheOnesTomcatNeeds() throws IOException {
        final JarScanSkips committed = JarScanSkips.read(COMMITTED.toFile());
        for (String jar :
                new String[] {
                    "hibernate-core-6.6.59.Final.jar", "bcprov-jdk18on-1.84.jar", "groovy-3.0.25.jar",
                    "byte-buddy-1.17.jar", "lucene-core-8.11.4.jar", "spring-core-6.2.19.jar",
                    "tomcat-juli.jar", "log4j-api-2.25.jar"
                }) {
            assertTrue(committed.skips(jar), jar);
        }
        for (String jar :
                new String[] {
                    "spring-web-6.2.19.jar", "spring-webmvc-6.2.19.jar",
                    "spring-security-taglibs-6.5.11.jar", "spring-boot-autoconfigure-2.7.18.jar",
                    "taglibs-standard-impl-1.2.5.jar", "resource-server-utils-1.5.3.jar",
                    "bootstrap-5.3.8.jar", "log4j-web-2.25.jar", "joda-time-jsptags-1.1.1.jar",
                    "our-own-code-1.0.jar"
                }) {
            assertFalse(committed.skips(jar), jar);
        }
    }
}
