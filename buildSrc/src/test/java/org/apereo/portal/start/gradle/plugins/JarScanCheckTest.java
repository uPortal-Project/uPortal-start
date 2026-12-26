package org.apereo.portal.start.gradle.plugins;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.gradle.testkit.runner.BuildResult;
import org.gradle.testkit.runner.GradleRunner;
import org.gradle.testkit.runner.TaskOutcome;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Small builds of a webapp with two libraries: one has a made-up initializer that asks for a type,
 * and the other has a class of that type.
 */
class JarScanCheckTest {

    // Not a @TempDir, see PlutoAssembleTest
    private Path dir;

    @BeforeEach
    void createProject() throws IOException {
        dir =
                Files.createTempDirectory(
                        Files.createDirectories(Path.of("build", "tmp").toAbsolutePath()),
                        "jarScanCheck");
        final String classpath =
                Stream.of(System.getProperty("java.class.path").split(File.pathSeparator))
                        .filter(path -> new File(path).exists())
                        .map(path -> "'" + path.replace('\\', '/') + "'")
                        .collect(Collectors.joining(", "));
        write("settings.gradle", "rootProject.name = 'overlay'\n");
        write(
                "build.gradle",
                "buildscript { dependencies { classpath files("
                        + classpath
                        + ") } }\n"
                        + "apply plugin: 'war'\n"
                        + "ext.buildProperties = new Properties()\n"
                        + "buildProperties['server.base'] = 'tomcat'\n"
                        + "buildProperties['server.home'] = 'tomcat-home'\n"
                        + "tasks.register('tomcatInstall')\n"
                        + "tasks.register('tomcatConfig')\n"
                        + "sourceSets { asking; asked { compileClasspath += asking.output } }\n"
                        + "tasks.register('askingJar', Jar) {\n"
                        + "    archiveFileName = 'our-init-1.jar'\n"
                        + "    from sourceSets.asking.output\n"
                        + "}\n"
                        + "tasks.register('askedJar', Jar) {\n"
                        + "    archiveFileName = 'large-library-1.jar'\n"
                        + "    from sourceSets.asked.output\n"
                        + "}\n"
                        + "war { into('WEB-INF/lib') {\n"
                        + "    from askedJar\n"
                        + "    if (!project.hasProperty('shared')) { from askingJar }\n"
                        + "} }\n"
                        + "tasks.register('share', Copy) {\n"
                        + "    from askingJar\n"
                        + "    into 'tomcat-home/shared/lib'\n"
                        + "}\n"
                        + "apply plugin:"
                        + " org.apereo.portal.start.gradle.plugins.JarScanCheckPlugin\n");
        // The only part of the servlet API that the check looks at
        write(
                "src/asking/java/jakarta/servlet/annotation/HandlesTypes.java",
                "package jakarta.servlet.annotation;\n"
                    + "@java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME)\n"
                    + "public @interface HandlesTypes { Class<?>[] value(); }\n");
        write(
                "src/asking/java/edu/example/Plugin.java",
                "package edu.example;\npublic interface Plugin {}\n");
        write(
                "src/asking/java/edu/example/Init.java",
                "package edu.example;\n"
                        + "@jakarta.servlet.annotation.HandlesTypes(Plugin.class)\n"
                        + "public class Init {}\n");
        write(
                "src/asking/resources/META-INF/services/jakarta.servlet.ServletContainerInitializer",
                "edu.example.Init\n");
        write(
                "src/asked/java/edu/example/library/Mail.java",
                "package edu.example.library;\n"
                    + "public class Mail implements edu.example.Plugin {}\n");
        writeLists("our-other-*.jar");
    }

    private void writeLists(String toScan) throws IOException {
        final String lists =
                "tomcat.util.scan.StandardJarScanFilter.jarsToSkip=large-library-*.jar\n"
                        + "tomcat.util.scan.StandardJarScanFilter.jarsToScan="
                        + toScan
                        + "\n";
        write("etc/tomcat/conf/catalina.properties", lists);
        write("tomcat/conf/catalina.properties", lists);
    }

    private void write(String path, String text) throws IOException {
        final Path file = dir.resolve(path);
        Files.createDirectories(file.getParent());
        Files.writeString(file, text);
    }

    private GradleRunner check() {
        return build("jarScanCheck");
    }

    private GradleRunner build(String... arguments) {
        return GradleRunner.create().withProjectDir(dir.toFile()).withArguments(arguments);
    }

    @Test
    void failsWhenAnInitializerAsksForAClassInASkippedJar() throws IOException {
        final BuildResult failed = check().buildAndFail();
        assertEquals(TaskOutcome.FAILED, failed.task(":jarScanCheck").getOutcome());
        assertTrue(
                failed.getOutput()
                        .contains(
                                "large-library-1.jar: edu/example/library/Mail.class, for"
                                    + " edu.example.Init"),
                failed.getOutput());

        // What the message says to do
        writeLists("large-library-*.jar");
        assertEquals(TaskOutcome.SUCCESS, check().build().task(":jarScanCheck").getOutcome());
        assertEquals(TaskOutcome.UP_TO_DATE, check().build().task(":jarScanCheck").getOutcome());
    }

    /** As catalina.properties sets it with shared.loader, and tomcatConfig fills it. */
    @Test
    void readsTheJarsThatTomcatSharesAmongTheWebapps() {
        assertEquals(
                TaskOutcome.SUCCESS,
                build("jarScanCheck", "-Pshared").build().task(":jarScanCheck").getOutcome());

        build("share").build();
        final String output = build("jarScanCheck", "-Pshared").buildAndFail().getOutput();
        assertTrue(
                output.contains(
                        "large-library-1.jar: edu/example/library/Mail.class, for edu.example.Init"),
                output);
    }
}
