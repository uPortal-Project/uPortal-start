package org.apereo.portal.start.tomcat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

/** With a JVM that has Tomcat's argument and waits for its input to end. */
@DisabledOnOs(value = OS.WINDOWS, disabledReason = "Java can't read the arguments of other processes")
class TomcatProcessTest {

    @TempDir Path dir;

    /** What the JVM of the test runs. */
    public static final class Waiting {
        public static void main(String[] args) throws IOException {
            System.out.println("started");
            while (System.in.read() >= 0) {
                // until the test closes the stream
            }
        }
    }

    @Test
    void findsTheTomcatOfThisDirectoryUntilItEnds() throws Exception {
        final File base = dir.resolve("tomcat").toFile();
        final Process tomcat =
                new ProcessBuilder(
                                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                                "-Dcatalina.base=" + base,
                                "-cp",
                                System.getProperty("java.class.path"),
                                Waiting.class.getName())
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
        try {
            assertEquals('s', tomcat.getInputStream().read());

            final List<ProcessHandle> found = TomcatProcess.find(new File(base, "../tomcat"));
            assertEquals(List.of(tomcat.toHandle()), found);
            assertEquals(List.of(), TomcatProcess.find(dir.resolve("tomcat-b").toFile()));
            assertFalse(TomcatProcess.awaitExit(found, Duration.ofMillis(200)));

            tomcat.getOutputStream().close();
            assertTrue(TomcatProcess.awaitExit(found, Duration.ofSeconds(30)));
            assertEquals(List.of(), TomcatProcess.find(base));
        } finally {
            tomcat.destroyForcibly();
        }
    }
}
