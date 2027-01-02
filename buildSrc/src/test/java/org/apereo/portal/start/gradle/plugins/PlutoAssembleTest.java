package org.apereo.portal.start.gradle.plugins;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.gradle.testkit.runner.GradleRunner;
import org.gradle.testkit.runner.TaskOutcome;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * The Pluto assembler must run only when the WAR changed. When it ran every time, jakartaWar
 * transformed its new output again, and dataInit on a deployed checkout took 74 s in place of 41 s.
 */
class PlutoAssembleTest {

    // Not a @TempDir, whose cleanup fails on Windows while the Gradle daemon of the builds still holds
    // files. 'clean' deletes this one.
    private Path dir;

    @BeforeEach
    void createProject() throws IOException {
        dir =
                Files.createTempDirectory(
                        Files.createDirectories(Path.of("build", "tmp").toAbsolutePath()),
                        "plutoAssemble");
        final String classpath =
                Stream.of(System.getProperty("java.class.path").split(File.pathSeparator))
                        .filter(path -> new File(path).exists())
                        .map(path -> "'" + path.replace('\\', '/') + "'")
                        .collect(Collectors.joining(", "));
        write("settings.gradle", "rootProject.name = 'overlay'\n");
        // The parts of overlays/build.gradle that the plugin needs
        write(
                "build.gradle",
                "buildscript { dependencies { classpath files("
                        + classpath
                        + ") } }\n"
                        + "apply plugin: 'war'\n"
                        + "configurations { war {} }\n"
                        + "artifacts { war tasks.war }\n"
                        + "apply plugin: org.apereo.portal.start.gradle.plugins.GradlePlutoPlugin\n");
        write("src/main/webapp/WEB-INF/web.xml", "<web-app version=\"2.5\"></web-app>");
        write(
                "src/main/webapp/WEB-INF/portlet.xml",
                "<portlet-app version=\"2.0\""
                        + " xmlns=\"http://java.sun.com/xml/ns/portlet/portlet-app_2_0.xsd\"></portlet-app>");
    }

    private void write(String path, String text) throws IOException {
        final Path file = dir.resolve(path);
        Files.createDirectories(file.getParent());
        Files.writeString(file, text);
    }

    private TaskOutcome assemble() {
        return GradleRunner.create()
                .withProjectDir(dir.toFile())
                .withArguments("plutoAssemble", "--stacktrace")
                .build()
                .task(":plutoAssemble")
                .getOutcome();
    }

    @Test
    void runsOnlyWhenTheWarOrItsOutputChanged() throws IOException {
        assertEquals(TaskOutcome.SUCCESS, assemble());
        assertEquals(TaskOutcome.UP_TO_DATE, assemble());

        write("src/main/webapp/new.jsp", "new");
        assertEquals(TaskOutcome.SUCCESS, assemble());

        // Not deleted, because Windows refuses that while the daemon has the file open
        write("build/pluto/overlay.war", "damaged");
        assertEquals(TaskOutcome.SUCCESS, assemble());
    }
}
