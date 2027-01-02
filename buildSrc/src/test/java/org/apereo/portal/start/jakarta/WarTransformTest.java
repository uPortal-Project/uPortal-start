package org.apereo.portal.start.jakarta;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Seeded WARs:  what the narrow profile renames and what it leaves, and that the report fails a
 * WAR whose output still uses a renamed javax name, unless an exclude accepts it.
 */
class WarTransformTest {

    @TempDir Path dir;

    @Test
    void renamesTheContainerApisAndNothingElse() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/classes/seed/MyServlet.class", servlet("seed/MyServlet"));
        war.put("WEB-INF/lib/seed-lib.jar", jar("seed/lib/LibServlet.class", servlet("seed/lib/LibServlet")));
        war.put("WEB-INF/lib/seed-sci.jar", jar("META-INF/services/javax.servlet.ServletContainerInitializer", text("seed.Init\n")));
        war.put("WEB-INF/web.xml", text("<web-app><filter><filter-class>seed.F</filter-class>"
                + "<init-param><param-value>javax.servlet.http.HttpServletRequest</param-value></init-param></filter></web-app>"));

        Run run = transform(war, List.of());
        assertTrue(run.result.notTransformed().isEmpty(), run.report);

        String classes = new String(run.out.get("WEB-INF/classes/seed/MyServlet.class"), StandardCharsets.ISO_8859_1);
        assertTrue(classes.contains("jakarta/servlet/http/HttpServlet"));
        assertTrue(classes.contains("javax/persistence/Entity"), "javax.persistence is the WAR's own API and keeps its name");
        assertTrue(classes.contains("javax/portlet/Portlet"), "the portal provides javax.portlet");
        assertTrue(classes.contains("javax/mail/Session"), "javax.mail is the WAR's own API and keeps its name");
        assertTrue(new String(run.out.get("WEB-INF/web.xml"), StandardCharsets.UTF_8)
                .contains("jakarta.servlet.http.HttpServletRequest"));
        assertNotNull(entries(run.out.get("WEB-INF/lib/seed-sci.jar"))
                .get("META-INF/services/jakarta.servlet.ServletContainerInitializer"));

        WarTransform.Archive classesArchive = run.result.archives.get("WEB-INF/classes");
        assertEquals(1, classesArchive.changedClasses);
        assertEquals(Map.of("javax.mail", 1, "javax.persistence", 1), classesArchive.otherEe);
        assertEquals(List.of("WEB-INF/web.xml"), run.result.archives.get("/").changedFiles);
        // The tool renames the service file;  the report counts it as changed, not as dropped
        assertEquals(List.of(), run.result.archives.get("WEB-INF/lib/seed-sci.jar").droppedFiles);
    }

    @Test
    void failsAnEntryTheToolDidNotTransformUnlessAccepted() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        // Ehcache 2's hidden agent classes:  the tool renames their path, not their content
        war.put("WEB-INF/lib/ehcache-2.10.6.jar", jar("agent/x/Filter.class_terracotta", servlet("agent/x/Filter")));

        Run failed = transform(war, List.of());
        assertEquals(List.of("WEB-INF/lib/ehcache-2.10.6.jar"),
                failed.result.notTransformed().stream().map(a -> a.name).collect(Collectors.toList()));
        assertTrue(failed.report.contains("NOT TRANSFORMED  WEB-INF/lib/ehcache-2.10.6.jar"), failed.report);

        Run accepted = transform(war, List.of(new WarTransform.Exclude("ehcache-2.*.jar!/agent/*", "agent off")));
        assertTrue(accepted.result.notTransformed().isEmpty(), accepted.report);
        assertTrue(accepted.report.contains("1 entries still have javax names"), accepted.report);
    }

    @Test
    void commentsAndDocumentationAreNotLeftovers() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/lib/docs.jar", jar(
                "META-INF/DEPENDENCIES", text("javax.servlet:servlet-api"),
                "META-INF/services/seed.Spi", text("# See javax.servlet.ServletContainerInitializer\nseed.Impl\n"),
                "schema.xsd", text("<xsd:documentation>javax.servlet.Filter</xsd:documentation>"),
                "templates/page.ftl", text("<#-- javax.servlet.http.HttpServletRequest -->\n[#-- javax.el --]\n${x}"),
                "templates/page.vm", text("#* javax.servlet.Filter *#\n## javax.servlet.http.Cookie\n$x")));
        Run run = transform(war, List.of(new WarTransform.Exclude("docs.jar", "copied unchanged")));
        assertTrue(run.result.notTransformed().isEmpty(), run.report);
        assertTrue(run.result.archives.get("WEB-INF/lib/docs.jar").leftovers.isEmpty(), run.report);
    }

    @Test
    void anExcludedJarIsCopiedUnchangedAndListed() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        byte[] lib = jar("seed/lib/LibServlet.class", servlet("seed/lib/LibServlet"));
        war.put("WEB-INF/lib-provided/tomcat-embed-core-9.jar", lib);

        Run run = transform(war, List.of(
                new WarTransform.Exclude("tomcat-embed-*.jar", "never loaded"),
                new WarTransform.Exclude("nothing-*.jar", "matches no jar")));
        assertArrayEquals(lib, run.out.get("WEB-INF/lib-provided/tomcat-embed-core-9.jar"));
        WarTransform.Archive archive = run.result.archives.get("WEB-INF/lib-provided/tomcat-embed-core-9.jar");
        assertNotNull(archive.excludedBy);
        assertFalse(archive.leftovers.isEmpty());
        assertTrue(run.result.notTransformed().isEmpty());
        assertEquals(List.of("nothing-*.jar"), run.result.unusedExcludes);
        assertTrue(run.report.contains("excluded and still uses javax names"), run.report);
        assertTrue(run.report.contains("(UNUSED:  no such jar)"), run.report);
    }

    @Test
    void anInvalidClassFileStopsTheToolUnlessItsJarIsExcluded() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        // As in icu4j 2.6.1:  a .class entry that is not a class file
        war.put("WEB-INF/lib/icu4j-2.6.1.jar", jar("com/ibm/icu/Broken.class", new byte[] {(byte) 0xCA, (byte) 0xFE, 0, 1}));

        IOException e = assertThrows(IOException.class, () -> transform(war, List.of()));
        assertTrue(e.getMessage().contains("Broken.class"), e.getMessage());

        Run run = transform(war, List.of(new WarTransform.Exclude("icu4j-2.6.1.jar", "invalid class file")));
        assertTrue(run.result.notTransformed().isEmpty(), run.report);
    }

    @Test
    void listsJarsFromUPortalAndJarsWithContainerApis() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/lib/uPortal-persondir-5.17.3.jar", jar("seed/A.class", plain("seed/A")));
        war.put("WEB-INF/lib/servlet-api-2.3.jar", jar("javax/servlet/Servlet.class", plain("javax/servlet/Servlet")));
        war.put("WEB-INF/lib/jsp-api-2.0.jar", jar("javax/servlet/jsp/JspContext.class", plain("javax/servlet/jsp/JspContext")));
        war.put("WEB-INF/lib/portlet-api.jar", jar("javax/portlet/Portlet.class", plain("javax/portlet/Portlet")));

        Run run = transform(war, List.of());
        assertTrue(run.result.archives.get("WEB-INF/lib/uPortal-persondir-5.17.3.jar").fromUPortal());
        assertTrue(run.result.archives.get("WEB-INF/lib/servlet-api-2.3.jar").bundlesTomcatApi);
        assertTrue(run.result.archives.get("WEB-INF/lib/jsp-api-2.0.jar").bundlesTomcatApi);
        assertTrue(run.result.archives.get("WEB-INF/lib/portlet-api.jar").bundlesPortletApi);
        assertNull(run.result.archives.get("WEB-INF/lib/portlet-api.jar").excludedBy);
        assertTrue(run.report.contains("uPortal-persondir-5.17.3.jar  a uPortal jar, transformed here"), run.report);
    }

    @Test
    void findsLeftoversInEveryKindOfFileReadAtRunTime() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        // Excluded, so the tool copies it unchanged and every entry keeps its javax name
        war.put("WEB-INF/lib/kept.jar", jar(
                "seed/UsesEl.class", referencing("seed/UsesEl", "Ljavax/el/ELContext;"),
                "seed/UsesWebSocket.class", referencing("seed/UsesWebSocket", "Ljavax/websocket/Session;"),
                "seed/UsesJaspic.class", referencing("seed/UsesJaspic", "Ljavax/security/auth/message/AuthStatus;"),
                "META-INF/x.tld", text("<tag-class>javax.servlet.jsp.tagext.TagSupport</tag-class>"),
                "META-INF/x.tag", text("<%@ tag import=\"javax.servlet.http.Cookie\" %>"),
                "META-INF/resources/x.jsp", text("<%@ page import=\"javax.servlet.http.Cookie\" %>"),
                "spring/context.xml", text("<bean class=\"javax.servlet.ServletContext\"/>"),
                "x.properties", text("filter=javax.servlet.Filter"),
                "META-INF/services/javax.servlet.ServletContainerInitializer", text("seed.Init # javax.servlet")));

        Run run = transform(war, List.of(new WarTransform.Exclude("kept.jar", "copied unchanged")));
        assertEquals(
                List.of("META-INF/resources/x.jsp", "META-INF/services/javax.servlet.ServletContainerInitializer",
                        "META-INF/x.tag", "META-INF/x.tld", "seed/UsesEl.class", "seed/UsesJaspic.class",
                        "seed/UsesWebSocket.class", "spring/context.xml", "x.properties"),
                List.copyOf(run.result.archives.get("WEB-INF/lib/kept.jar").leftovers.keySet()));
    }

    @Test
    void anEntryExcludeAcceptsOnlyTheEntriesItNames() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/lib/ehcache-2.10.6.jar", jar(
                "agent/Filter.class_terracotta", servlet("agent/Filter"),
                "other/Hidden.class_terracotta", servlet("other/Hidden")));

        Run run = transform(war, List.of(new WarTransform.Exclude("ehcache-2.*.jar!/agent/*", "agent off")));
        WarTransform.Archive archive = run.result.archives.get("WEB-INF/lib/ehcache-2.10.6.jar");
        assertEquals(List.of("agent/Filter.class_terracotta"), List.copyOf(archive.accepted.keySet()));
        assertEquals(List.of("other/Hidden.class_terracotta"), List.copyOf(archive.leftovers.keySet()));
        assertEquals(List.of(archive), run.result.notTransformed());
    }

    @Test
    void checksTheWarsOwnFilesWhateverTheirExtension() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        // A static include:  <%@ include file="/WEB-INF/frag.inc" %>.  The tool leaves .inc alone.
        war.put("WEB-INF/frag.inc", text("<%@ page import=\"javax.servlet.http.HttpSession\" %>"));
        war.put("WEB-INF/images/logo.png", text("javax.servlet in a binary file is not a leftover"));

        Run failed = transform(war, List.of());
        assertEquals(List.of("WEB-INF/frag.inc"), List.copyOf(failed.result.archives.get("/").leftovers.keySet()));
        assertEquals(1, failed.result.notTransformed().size());

        Run accepted = transform(war, List.of(new WarTransform.Exclude("!/WEB-INF/frag.inc", "never included")));
        assertTrue(accepted.result.notTransformed().isEmpty(), accepted.report);
    }

    @Test
    void flagsAWarThatUsesJsr250WithoutTheApi() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/classes/seed/Bean.class", annotated("seed/Bean", "Ljavax/annotation/PostConstruct;"));

        Run without = transform(war, List.of());
        assertTrue(without.result.needsJsr250Api());
        assertTrue(without.report.contains("uses javax.annotation"), without.report);

        war.put("WEB-INF/lib/javax.annotation-api-1.3.2.jar",
                jar("javax/annotation/Resource.class", plain("javax/annotation/Resource")));
        assertFalse(transform(war, List.of()).result.needsJsr250Api());
    }

    @Test
    void listsTheToolsDefaultExcludesAndStillChecksThem() throws Exception {
        assertTrue(WarTransform.toolDefaultExcludes().contains("bcprov*.jar"), WarTransform.toolDefaultExcludes().toString());

        Map<String, byte[]> war = new TreeMap<>();
        // commons-lang-*.jar is one of the tool's default excludes
        war.put("WEB-INF/lib/commons-lang-2.6-fork.jar", jar("seed/S.class", servlet("seed/S")));
        Run run = transform(war, List.of());
        WarTransform.Archive archive = run.result.archives.get("WEB-INF/lib/commons-lang-2.6-fork.jar");
        assertEquals("commons-lang-*.jar", archive.toolExclude);
        assertEquals(List.of(archive), run.result.notTransformed());
        assertTrue(run.report.contains("The tool's own default excludes copied these unchanged:  commons-lang-2.6-fork.jar"),
                run.report);
    }

    /** What javaxNames does with the uPortal overlay, which isn't transformed. */
    @Test
    void inspectingAWarOnItsOwnListsTheJavaxCodeOfASite() throws Exception {
        Map<String, byte[]> war = new TreeMap<>();
        war.put("WEB-INF/classes/seed/MyServlet.class", servlet("seed/MyServlet"));
        war.put("WEB-INF/classes/seed/Plain.class", plain("seed/Plain"));
        war.put("WEB-INF/jsp/site.jsp", text("<%@ page import=\"javax.servlet.http.Cookie\" %>"));
        war.put("WEB-INF/lib/site-filter.jar", jar("seed/F.class", servlet("seed/F")));
        war.put("WEB-INF/lib/known-1.0.jar", jar("known/S.class", servlet("known/S")));
        File file = dir.resolve("uPortal.war").toFile();
        Files.write(file.toPath(), zip(war));

        List<WarTransform.Exclude> known = List.of(new WarTransform.Exclude("known-*.jar", "not used"));
        assertEquals(List.of("/", "WEB-INF/classes", "WEB-INF/lib/site-filter.jar"),
                WarTransform.inspect(file, file, known).notTransformed().stream()
                        .map(a -> a.name).collect(Collectors.toList()));
    }

    // --- Helpers -----------------------------------------------------------------------------------

    private static final class Run {
        WarTransform.Result result;
        Map<String, byte[]> out;
        String report;
    }

    private Run transform(Map<String, byte[]> war, List<WarTransform.Exclude> excludes) throws IOException {
        File source = dir.resolve("in-" + System.nanoTime() + ".war").toFile();
        File target = dir.resolve("out-" + System.nanoTime() + ".war").toFile();
        try (FileOutputStream out = new FileOutputStream(source)) {
            out.write(zip(war));
        }
        Run run = new Run();
        run.result = new WarTransform(excludes).run(source, target);
        run.out = entries(Files.readAllBytes(target.toPath()));
        run.report = WarTransform.report("seed", source, target, run.result);
        return run;
    }

    private static Map<String, byte[]> entries(byte[] zip) throws IOException {
        Map<String, byte[]> out = new TreeMap<>();
        try (InputStream in = new ByteArrayInputStream(zip); ZipInputStream z = new ZipInputStream(in)) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                out.put(e.getName(), z.readAllBytes());
            }
        }
        return out;
    }

    private static byte[] zip(Map<String, byte[]> entries) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            for (Map.Entry<String, byte[]> e : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(e.getKey()));
                zip.write(e.getValue());
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    private static byte[] jar(Object... namesAndBytes) throws IOException {
        Map<String, byte[]> entries = new TreeMap<>();
        for (int i = 0; i < namesAndBytes.length; i += 2) {
            entries.put((String) namesAndBytes[i], (byte[]) namesAndBytes[i + 1]);
        }
        return zip(entries);
    }

    private static byte[] text(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] plain(String name) {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V11, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** A class with a field of the given type. */
    private static byte[] referencing(String name, String descriptor) {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V11, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        cw.visitField(Opcodes.ACC_PRIVATE, "f", descriptor, null, null).visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** A class with a method that carries the given annotation. */
    private static byte[] annotated(String name, String annotation) {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V11, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(Opcodes.ACC_PUBLIC | Opcodes.ACC_ABSTRACT, "init", "()V", null, null);
        mv.visitAnnotation(annotation, true).visitEnd();
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** A servlet that also names javax.persistence, javax.mail and javax.portlet types. */
    private static byte[] servlet(String name) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V11, Opcodes.ACC_PUBLIC, name, null, "javax/servlet/http/HttpServlet", null);
        cw.visitAnnotation("Ljavax/persistence/Entity;", true).visitEnd();
        cw.visitField(Opcodes.ACC_PRIVATE, "portlet", "Ljavax/portlet/Portlet;", null, null).visitEnd();
        cw.visitField(Opcodes.ACC_PRIVATE, "mail", "Ljavax/mail/Session;", null, null).visitEnd();
        MethodVisitor mv = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(Opcodes.ALOAD, 0);
        mv.visitMethodInsn(Opcodes.INVOKESPECIAL, "javax/servlet/http/HttpServlet", "<init>", "()V", false);
        mv.visitInsn(Opcodes.RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }
}
