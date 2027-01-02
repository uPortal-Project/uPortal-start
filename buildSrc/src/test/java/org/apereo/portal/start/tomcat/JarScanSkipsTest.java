package org.apereo.portal.start.tomcat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objectweb.asm.AnnotationVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;

/** Seeded faults: whatever Tomcat's scan would find in a skipped jar must be reported. */
class JarScanSkipsTest {

    private static final Path COMMITTED = Path.of("../etc/tomcat/conf/catalina.properties");

    @TempDir Path dir;
    private JarScanSkips skips;
    private final List<File> tomcatJars = new ArrayList<>();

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
        return problems(Map.of(jarName, Map.of(path, content)));
    }

    /** The problems of a WAR with these libraries, each with its files. */
    private List<String> problems(Map<String, Map<String, byte[]>> libraries) throws IOException {
        final Map<String, byte[]> war = new LinkedHashMap<>();
        war.put("WEB-INF/web.xml", new byte[0]);
        for (Map.Entry<String, Map<String, byte[]>> library : libraries.entrySet()) {
            war.put("WEB-INF/lib/" + library.getKey(), zip(library.getValue()));
        }
        final Path file = dir.resolve("test.war");
        Files.write(file, zip(war));
        return problems(file);
    }

    private List<String> problems(Path war) throws IOException {
        try (WebappLibraries webapp =
                new WebappLibraries(war.toFile(), tomcatJars, dir.resolve("copies").toFile())) {
            return skips.problems(webapp);
        } finally {
            assertEquals(0, dir.resolve("copies").toFile().list().length, "copies left behind");
        }
    }

    /** A library with an initializer that asks for {@code edu.example.Handled}. */
    private static Map<String, byte[]> initializer(String namespace) {
        final ClassWriter writer = new ClassWriter(0);
        writer.visit(
                Opcodes.V21,
                Opcodes.ACC_PUBLIC,
                "edu/example/Init",
                null,
                "java/lang/Object",
                null);
        final AnnotationVisitor value =
                writer.visitAnnotation("L" + namespace + "/servlet/annotation/HandlesTypes;", true)
                        .visitArray("value");
        value.visit(null, Type.getObjectType("edu/example/Handled"));
        value.visitEnd();
        writer.visitEnd();
        return Map.of(
                "META-INF/services/" + namespace + ".servlet.ServletContainerInitializer",
                "# ours\nedu.example.Init # the only one\n".getBytes(StandardCharsets.UTF_8),
                "edu/example/Init.class",
                writer.toByteArray());
    }

    private static byte[] type(int access, String name, String superName, String... interfaces) {
        final ClassWriter writer = new ClassWriter(0);
        writer.visit(Opcodes.V21, access, name, null, superName, interfaces);
        writer.visitEnd();
        return writer.toByteArray();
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
                problems(
                        "guava-1.jar",
                        "edu/example/Found.class",
                        classFile("java/lang/Object", null)));
    }

    @Test
    void findsAnnotatedClasses() throws IOException {
        for (String annotation :
                new String[] {
                    "Ljakarta/servlet/annotation/WebServlet;",
                    "Ljavax/servlet/annotation/WebFilter;"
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

    /** Also without an installed Tomcat, whose own initializer asks for them. */
    @Test
    void findsWebSocketEndpoints() throws IOException {
        for (byte[] endpoint :
                new byte[][] {
                    classFile("java/lang/Object", "Ljakarta/websocket/server/ServerEndpoint;"),
                    classFile("javax/websocket/Endpoint", null)
                }) {
            assertEquals(
                    List.of("guava-1.jar: edu/example/Found.class, for Tomcat's WebSocket"),
                    problems("guava-1.jar", "edu/example/Found.class", endpoint));
        }
    }

    @Test
    void findsWhatAnInitializerAsksFor() throws IOException {
        for (String namespace : new String[] {"javax", "jakarta"}) {
            final byte[] implementing =
                    type(
                            Opcodes.ACC_PUBLIC,
                            "edu/example/Found",
                            "java/lang/Object",
                            "edu/example/Handled");
            for (byte[] found :
                    new byte[][] {
                        implementing,
                        classFile("edu/example/Handled", null),
                        classFile("java/lang/Object", "Ledu/example/Handled;"),
                        withMember(true),
                        withMember(false)
                    }) {
                assertEquals(
                        List.of("guava-1.jar: edu/example/Found.class, for edu.example.Init"),
                        problems(
                                Map.of(
                                        "our-init-1.jar", initializer(namespace),
                                        "guava-1.jar", Map.of("edu/example/Found.class", found))));
            }
        }
    }

    /** A class with a field or a method that has the annotation: Tomcat takes those as well. */
    private static byte[] withMember(boolean field) {
        final ClassWriter writer = new ClassWriter(0);
        writer.visit(
                Opcodes.V21,
                Opcodes.ACC_PUBLIC,
                "edu/example/Found",
                null,
                "java/lang/Object",
                null);
        writer.visitField(Opcodes.ACC_STATIC | Opcodes.ACC_FINAL, "LONG", "J", null, 5L).visitEnd();
        if (field) {
            writer.visitField(0, "member", "I", null, null)
                    .visitAnnotation("Ledu/example/Handled;", true);
        } else {
            writer.visitMethod(Opcodes.ACC_ABSTRACT, "member", "()V", null, null)
                    .visitAnnotation("Ledu/example/Handled;", true);
        }
        writer.visitEnd();
        return writer.toByteArray();
    }

    @Test
    void followsSupertypesThroughTheOtherJars() throws IOException {
        final Map<String, byte[]> base =
                Map.of(
                        "edu/example/Base.class",
                        type(
                                Opcodes.ACC_ABSTRACT,
                                "edu/example/Base",
                                "java/lang/Object",
                                "edu/example/Between"),
                        "edu/example/Between.class",
                        type(
                                Opcodes.ACC_INTERFACE | Opcodes.ACC_ABSTRACT,
                                "edu/example/Between",
                                "java/lang/Object",
                                "edu/example/Handled"));
        final Map<String, byte[]> found =
                Map.of("edu/example/Found.class", classFile("edu/example/Base", null));

        assertEquals(
                List.of("guava-1.jar: edu/example/Found.class, for edu.example.Init"),
                problems(
                        Map.of(
                                "our-init-1.jar", initializer("jakarta"),
                                "our-base-1.jar", base,
                                "guava-1.jar", found)));
        // Nobody asks for the type
        assertEquals(List.of(), problems(Map.of("our-base-1.jar", base, "guava-1.jar", found)));
        // Tomcat can't follow a type that is missing either
        assertEquals(
                List.of(),
                problems(Map.of("our-init-1.jar", initializer("jakarta"), "guava-1.jar", found)));
    }

    /** jaxws-rt has such a class. Tomcat asks for the annotation itself then, not for the type. */
    @Test
    void leavesOutAClassThatImplementsAnAnnotation() throws IOException {
        final Map<String, byte[]> init = new LinkedHashMap<>(initializer("jakarta"));
        init.put(
                "edu/example/Handled.class",
                type(
                        Opcodes.ACC_ANNOTATION | Opcodes.ACC_INTERFACE | Opcodes.ACC_ABSTRACT,
                        "edu/example/Handled",
                        "java/lang/Object",
                        "java/lang/annotation/Annotation"));
        final byte[] implementing =
                type(
                        Opcodes.ACC_PUBLIC,
                        "edu/example/Found",
                        "java/lang/Object",
                        "edu/example/Handled");
        assertEquals(
                List.of(),
                problems(
                        Map.of(
                                "our-init-1.jar",
                                init,
                                "guava-1.jar",
                                Map.of("edu/example/Found.class", implementing))));
    }

    @Test
    void readsTheInitializersInTheTomcat() throws IOException {
        final Path shared = dir.resolve("shared.jar");
        Files.write(shared, zip(initializer("jakarta")));
        tomcatJars.add(shared.toFile());
        assertEquals(
                List.of("guava-1.jar: edu/example/Found.class, for edu.example.Init"),
                problems(
                        "guava-1.jar",
                        "edu/example/Found.class",
                        classFile("edu/example/Handled", null)));
    }

    @Test
    void followsSupertypesIntoTheWebappsOwnClasses() throws IOException {
        final Map<String, byte[]> war = new LinkedHashMap<>();
        war.put(
                "WEB-INF/classes/edu/example/Base.class",
                type(
                        Opcodes.ACC_PUBLIC,
                        "edu/example/Base",
                        "java/lang/Object",
                        "edu/example/Handled"));
        war.put("WEB-INF/lib/our-init-1.jar", zip(initializer("jakarta")));
        war.put(
                "WEB-INF/lib/guava-1.jar",
                zip(Map.of("edu/example/Found.class", classFile("edu/example/Base", null))));
        final Path file = dir.resolve("own.war");
        Files.write(file, zip(war));
        assertEquals(
                List.of("guava-1.jar: edu/example/Found.class, for edu.example.Init"),
                problems(file));
    }

    @Test
    void endsAtAClassThatIsItsOwnAncestor() throws IOException {
        assertEquals(
                List.of(),
                problems(
                        Map.of(
                                "our-init-1.jar",
                                initializer("jakarta"),
                                "guava-1.jar",
                                Map.of(
                                        "edu/example/Found.class",
                                        classFile("edu/example/Next", null),
                                        "edu/example/Next.class",
                                        type(
                                                Opcodes.ACC_PUBLIC,
                                                "edu/example/Next",
                                                "edu/example/Found")))));
    }

    @Test
    void namesAJarThatItCanNotRead() throws IOException {
        for (byte[] damaged : new byte[][] {{}, {1, 2, 3, 4}}) {
            final Path file = dir.resolve("test.war");
            Files.write(
                    file,
                    zip(
                            Map.of(
                                    "WEB-INF/lib/our-1.jar", zip(Map.of()),
                                    "WEB-INF/lib/our-2.jar", damaged)));
            final String message =
                    assertThrows(IOException.class, () -> problems(file)).getMessage();
            assertTrue(
                    message.startsWith("Can't read WEB-INF/lib/our-2.jar in test.war: "), message);
        }
    }

    @Test
    void leavesOutWhatTomcatDoesNotTake() throws IOException {
        final ClassWriter naming = new ClassWriter(0);
        naming.visit(
                Opcodes.V21,
                Opcodes.ACC_PUBLIC,
                "edu/example/Found",
                null,
                "java/lang/Object",
                null);
        naming.visitField(0, "handled", "Ledu/example/Handled;", null, null)
                .visitAnnotation("Ljakarta/servlet/annotation/WebServlet;", true);
        naming.visitEnd();
        // An annotation that isn't there at run time
        final ClassWriter invisible = new ClassWriter(0);
        invisible.visit(
                Opcodes.V21,
                Opcodes.ACC_PUBLIC,
                "edu/example/Found",
                null,
                "java/lang/Object",
                null);
        invisible.visitAnnotation("Ledu/example/Handled;", false).visitEnd();
        invisible.visitEnd();
        for (byte[] other :
                new byte[][] {
                    naming.toByteArray(),
                    invisible.toByteArray(),
                    type(
                            Opcodes.ACC_ANNOTATION | Opcodes.ACC_INTERFACE | Opcodes.ACC_ABSTRACT,
                            "edu/example/Found",
                            "java/lang/Object",
                            "edu/example/Handled")
                }) {
            assertEquals(
                    List.of(),
                    problems(
                            Map.of(
                                    "our-init-1.jar", initializer("jakarta"),
                                    "guava-1.jar", Map.of("edu/example/Found.class", other))));
        }
    }

    @Test
    void readsClassesOfAnyVersionAndPassesOverWhatIsNoClass() throws IOException {
        final byte[] newer =
                classFile("java/lang/Object", "Ljakarta/servlet/annotation/WebServlet;");
        newer[7] = (byte) 200;
        assertEquals(
                List.of("guava-1.jar: edu/example/Found.class"),
                problems("guava-1.jar", "edu/example/Found.class", newer));
        assertEquals(
                List.of("guava-1.jar: edu/example/Next.class"),
                problems(
                        Map.of(
                                "guava-1.jar",
                                new TreeMap<>(
                                        Map.of(
                                                "edu/example/Broken.class",
                                                new byte[] {1, 2, 3, 4},
                                                "edu/example/Next.class",
                                                newer)))));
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

    private void check(File war, File committed, File installed) throws IOException {
        JarScanSkips.check(war, committed, installed, tomcatJars, dir.resolve("copies").toFile());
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
                                () -> check(war, skipping, skipping))
                        .getMessage();
        assertTrue(committedMessage.contains("Add each jar to jarsToScan"), committedMessage);

        // The site added the jar to jarsToScan and didn't run tomcatConfig
        final String installedMessage =
                assertThrows(
                                IllegalStateException.class,
                                () -> check(war, scanning.toFile(), skipping))
                        .getMessage();
        assertTrue(installedMessage.contains("installed Tomcat has another"), installedMessage);

        check(war, scanning.toFile(), scanning.toFile());
        check(war, scanning.toFile(), dir.resolve("no-tomcat").toFile());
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
                                () -> check(war, missing, installed))
                        .getMessage();
        assertTrue(message.contains("jarsToScan in " + installed), message);

        problems("guava-1.jar", "META-INF/our.txt", new byte[] {1});
        check(war, missing, installed);

        final String neither =
                assertThrows(
                                IllegalStateException.class,
                                () -> check(war, missing, missing))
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
