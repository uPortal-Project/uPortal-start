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
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.apache.catalina.startup.Bootstrap;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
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
    private final List<ProcessHandle> notAsked = new ArrayList<>();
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
        writeServerXml("port=\"" + port + "\" shutdown=\"SHUTDOWN\"", "");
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

    private void writeServerXml(String server, String service) throws IOException {
        serverXml = dir.resolve("server.xml").toFile();
        Files.writeString(
                serverXml.toPath(), "<Server " + server + "><Service " + service + "/></Server>");
    }

    private static String firstLine(Process process) throws IOException {
        return new BufferedReader(new InputStreamReader(process.getInputStream())).readLine();
    }

    private List<ProcessHandle> find(File directory) throws Exception {
        return TomcatProcess.find(directory, notAsked::add);
    }

    private List<ProcessHandle> findByAttaching(File directory, Duration time) throws Exception {
        return TomcatProcess.findByAttaching(directory, time, notAsked::add);
    }

    @Test
    void findsTheTomcatOfThisDirectory() throws Exception {
        assertEquals(List.of(), find(base));
        final List<ProcessHandle> started = start(0, 0);

        assertEquals(started, find(new File(base, "../tomcat")));
        assertEquals(List.of(), find(dir.resolve("tomcat-b").toFile()));
    }

    /** What find() does on Windows. */
    @Test
    void findsItWithoutItsArguments() throws Exception {
        final List<ProcessHandle> started = start(0, 0);

        assertEquals(started, findByAttaching(base, LONG));
        assertEquals(List.of(), findByAttaching(dir.resolve("tomcat-b").toFile(), LONG));
    }

    /** Such as one that hangs. On Windows also one that runs with more rights. */
    @Test
    @DisabledOnOs(value = OS.WINDOWS, disabledReason = "It has no signal that suspends a process")
    void namesATomcatThatDoesNotAnswer() throws Exception {
        final List<ProcessHandle> started = start(60_000, 0);
        signal("STOP");
        try {
            assertEquals(List.of(), findByAttaching(base, Duration.ofSeconds(1)));
            assertEquals(started, notAsked);
        } finally {
            signal("CONT");
        }
    }

    private void signal(String name) throws Exception {
        assertEquals(0, new ProcessBuilder("kill", "-" + name, tomcat.pid() + "").start().waitFor());
    }

    @Test
    void readsPortOffsetAndAddress() throws Exception {
        final List<ProcessHandle> started = start(0, 0);
        final int port =
                Integer.parseInt(Files.readString(serverXml.toPath()).replaceAll("\\D+", ""));
        writeServerXml("port=\"" + (port - 7) + "\" portOffset=\"7\" address=\"localhost\"", "");

        TomcatProcess.stop(started, serverXml, LONG, LONG);

        assertEquals(0, tomcat.waitFor(), "it took the command");
    }

    @Test
    @DisabledOnOs(value = OS.WINDOWS, disabledReason = "It can only kill a process")
    void endsTheProcessWhereThePortIsNoNumber() throws Exception {
        for (String port : new String[] {"${shutdown.port}", "-1"}) {
            final List<ProcessHandle> started = start(60_000, 0);
            writeServerXml("port=\"" + port + "\" shutdown=\"SHUTDOWN\"", "");

            TomcatProcess.stop(started, serverXml, Duration.ZERO, LONG);

            assertTrue(tomcat.waitFor(1, TimeUnit.SECONDS), port);
        }
    }

    @Test
    void addsTheWaitForRunningRequestsToTheLimit() throws Exception {
        final List<ProcessHandle> started = start(0, 2000);
        final String server = Files.readString(serverXml.toPath());
        Files.writeString(
                serverXml.toPath(),
                server.replace("<Service ", "<Service gracefulStopAwaitMillis=\"30000\" "));

        TomcatProcess.stop(started, serverXml, LONG, Duration.ofMillis(100));

        assertEquals(0, tomcat.waitFor());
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
            final long child = Long.parseLong(firstLine(parent));
            final ProcessHandle handle = ProcessHandle.of(child).orElseThrow();

            assertTrue(TomcatProcess.awaitExit(List.of(handle), Duration.ofSeconds(10)));
            // Its command line can go shortly before
            final Path state = Path.of("/proc", child + "", "stat");
            for (int i = 0; i < 100 && !Files.readString(state).contains(") Z "); i++) {
                Thread.sleep(50);
            }
            assertTrue(Files.readString(state).contains(") Z "), "its parent still keeps it");
        } finally {
            parent.destroyForcibly();
        }
    }
}
