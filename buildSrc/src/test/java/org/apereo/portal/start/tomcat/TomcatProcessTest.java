package org.apereo.portal.start.tomcat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.apache.catalina.startup.Bootstrap;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

/** With JVMs that run a stand-in for Tomcat. */
class TomcatProcessTest {

    private static final String JAVA =
            Path.of(System.getProperty("java.home"), "bin", "java").toString();
    private static final Duration LONG = Duration.ofSeconds(30);

    @TempDir Path dir;
    private File base;
    private File serverXml;
    private Process tomcat;

    @BeforeEach
    void createBase() throws IOException {
        base = Files.createDirectory(dir.resolve("tomcat")).toFile();
    }

    @AfterEach
    void endTomcat() throws InterruptedException {
        if (tomcat != null) {
            tomcat.destroyForcibly().waitFor();
        }
    }

    private List<ProcessHandle> start(int startMillis, int stopMillis) throws IOException {
        final int port;
        try (ServerSocket free = new ServerSocket(0)) {
            port = free.getLocalPort();
        }
        serverXml = dir.resolve("server.xml").toFile();
        Files.writeString(
                serverXml.toPath(),
                "<Server port=\"" + port + "\" shutdown=\"SHUTDOWN\"></Server>");
        tomcat =
                new ProcessBuilder(
                                JAVA,
                                "-Dcatalina.base=" + base,
                                "-cp",
                                System.getProperty("java.class.path"),
                                Bootstrap.class.getName(),
                                String.valueOf(port),
                                String.valueOf(startMillis),
                                String.valueOf(stopMillis))
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
        assertEquals("starting", firstLine(tomcat));
        return List.of(tomcat.toHandle());
    }

    private static String firstLine(Process process) throws IOException {
        return new BufferedReader(new InputStreamReader(process.getInputStream())).readLine();
    }

    @Test
    void findsTheTomcatOfThisDirectory() throws Exception {
        assertEquals(List.of(), TomcatProcess.find(base));
        final List<ProcessHandle> started = start(0, 0);

        assertEquals(started, TomcatProcess.find(new File(base, "../tomcat")));
        assertEquals(List.of(), TomcatProcess.find(dir.resolve("tomcat-b").toFile()));
    }

    /** What find() does on Windows. */
    @Test
    void findsItWithoutItsArguments() throws Exception {
        final List<ProcessHandle> started = start(0, 0);

        assertEquals(started, TomcatProcess.findByAttaching(new File(base, "../tomcat")));
        assertEquals(List.of(), TomcatProcess.findByAttaching(dir.resolve("tomcat-b").toFile()));
    }

    @Test
    void stopsATomcatThatIsStillStarting() throws Exception {
        TomcatProcess.stop(start(2000, 300), serverXml, LONG, LONG);

        assertEquals(0, tomcat.waitFor(), "it took the command");
    }

    @Test
    void failsWhenTomcatTakesNoStopCommand() throws Exception {
        final List<ProcessHandle> started = start(60_000, 0);

        final IllegalStateException e =
                assertThrows(
                        IllegalStateException.class,
                        () -> TomcatProcess.stop(started, serverXml, Duration.ZERO, LONG));
        assertTrue(e.getMessage().contains("process " + tomcat.pid()), e.getMessage());
    }

    @Test
    void failsWhenTomcatStillRunsAfterTheStop() throws Exception {
        final List<ProcessHandle> started = start(0, 60_000);

        final IllegalStateException e =
                assertThrows(
                        IllegalStateException.class,
                        () ->
                                TomcatProcess.stop(
                                        started, serverXml, LONG, Duration.ofMillis(300)));
        assertTrue(e.getMessage().contains("still runs"), e.getMessage());
    }

    /** As in a container whose first process doesn't ask about the children it inherits. */
    @Test
    @EnabledOnOs(OS.LINUX)
    void doesNotWaitForAProcessThatOnlyItsParentKeeps() throws Exception {
        final Process parent =
                new ProcessBuilder("sh", "-c", "sleep 0.5 & echo $!; exec sleep 60").start();
        try {
            final long child =
                    Long.parseLong(firstLine(parent));
            final ProcessHandle handle = ProcessHandle.of(child).orElseThrow();

            assertTrue(TomcatProcess.awaitExit(List.of(handle), Duration.ofSeconds(10)));
            assertTrue(Files.readString(Path.of("/proc", child + "", "stat")).contains(") Z "));
        } finally {
            parent.destroyForcibly();
        }
    }
}
