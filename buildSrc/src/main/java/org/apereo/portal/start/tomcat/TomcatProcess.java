package org.apereo.portal.start.tomcat;

import com.sun.tools.attach.AttachNotSupportedException;
import com.sun.tools.attach.VirtualMachine;
import com.sun.tools.attach.VirtualMachineDescriptor;
import java.io.File;
import java.io.IOException;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.SAXException;

/**
 * The running Tomcat of a checkout. Its port says too little: Tomcat opens it only after it has
 * deployed every webapp, and closes it up to 20 s before it ends, while running requests finish.
 */
public final class TomcatProcess {

    private static final String MAIN_CLASS = "org.apache.catalina.startup.Bootstrap";
    private static final Duration ATTACH_TIME = Duration.ofSeconds(10);
    private static final String BASE_ARGUMENT = "-Dcatalina.base=";

    private TomcatProcess() {}

    /**
     * The JVMs that run Tomcat in this directory.
     *
     * @param notAsked gets each Tomcat that didn't say its directory. It can be this one. Never
     *     called where the system shows the arguments of processes.
     */
    public static List<ProcessHandle> find(File catalinaBase, Consumer<ProcessHandle> notAsked)
            throws IOException, InterruptedException {
        final File base = catalinaBase.getCanonicalFile();
        final List<ProcessHandle> found =
                ProcessHandle.allProcesses()
                        .filter(process -> isTomcatIn(process, base))
                        .collect(Collectors.toList());
        return found.isEmpty() && !Files.exists(commandLine(ProcessHandle.current()))
                ? findByAttaching(base, ATTACH_TIME, notAsked)
                : found;
    }

    /**
     * Asks each Tomcat for its directory, because Java can't read the arguments of other processes
     * on Windows.
     */
    static List<ProcessHandle> findByAttaching(
            File catalinaBase, Duration time, Consumer<ProcessHandle> notAsked)
            throws IOException, InterruptedException {
        final File base = catalinaBase.getCanonicalFile();
        final List<ProcessHandle> found = new ArrayList<>();
        final List<ProcessHandle> silent = new ArrayList<>();
        for (VirtualMachineDescriptor jvm : VirtualMachine.list()) {
            final Optional<ProcessHandle> process = ProcessHandle.of(Long.parseLong(jvm.id()));
            if (!jvm.displayName().startsWith(MAIN_CLASS) || process.isEmpty()) {
                continue;
            }
            final String answer = askForBase(jvm, time);
            if (answer == null) {
                silent.add(process.get());
            } else if (isBase(answer, base)) {
                found.add(process.get());
            }
        }
        if (found.isEmpty()) {
            silent.stream().filter(TomcatProcess::runs).forEach(notAsked);
        }
        return found;
    }

    /**
     * Null when the JVM doesn't answer in time, or refuses, such as one with more rights. In a
     * thread of its own, because attaching to a JVM that hangs has no end.
     */
    private static String askForBase(VirtualMachineDescriptor jvm, Duration time)
            throws InterruptedException {
        final CompletableFuture<String> answer = new CompletableFuture<>();
        final Thread asking =
                new Thread(
                        () -> {
                            try {
                                final VirtualMachine attached = VirtualMachine.attach(jvm);
                                try {
                                    answer.complete(
                                            attached.getSystemProperties()
                                                    .getProperty("catalina.base"));
                                } finally {
                                    attached.detach();
                                }
                            } catch (AttachNotSupportedException | IOException e) {
                                answer.complete(null);
                            }
                        },
                        "ask Tomcat " + jvm.id());
        asking.setDaemon(true);
        asking.start();
        try {
            return answer.get(time.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException | ExecutionException e) {
            return null;
        }
    }

    private static boolean isTomcatIn(ProcessHandle process, File base) {
        return arguments(process)
                .filter(argument -> argument.startsWith(BASE_ARGUMENT))
                .anyMatch(argument -> isBase(argument.substring(BASE_ARGUMENT.length()), base));
    }

    private static boolean isBase(String path, File base) {
        try {
            return path != null && new File(path).getCanonicalFile().equals(base);
        } catch (IOException e) {
            return false;
        }
    }

    private static Path commandLine(ProcessHandle process) {
        return Path.of("/proc", String.valueOf(process.pid()), "cmdline");
    }

    /** From /proc where there is one, because Java gives up on more than 4096 bytes of arguments. */
    private static Stream<String> arguments(ProcessHandle process) {
        try {
            return Stream.of(
                    new String(Files.readAllBytes(commandLine(process)), Charset.defaultCharset())
                            .split("\0"));
        } catch (IOException e) {
            // Another system, or the process has just ended
            return process.info().arguments().map(Stream::of).orElseGet(Stream::empty);
        }
    }

    /**
     * Sends Tomcat its shutdown command, as catalina.sh stop does, and waits until the processes have
     * ended. Tomcat listens for the command only when it has started all webapps, so this tries again
     * until then. The script can't tell: it reports success when nobody listens.
     *
     * <p>Where server.xml doesn't say the port in numbers, or turns it off, it asks the system to end
     * the processes. On SIGTERM Tomcat stops in the same way, but one that is still starting ends at
     * once. Windows can only kill, so there it fails.
     *
     * @param serverXml the server.xml that the Tomcat runs with
     * @param startTime how long a Tomcat that is still starting may take
     * @param stopTime how long it may take to end after its wait for running requests
     * @throws IllegalStateException when a process still runs after these times
     */
    public static void stop(
            List<ProcessHandle> processes, File serverXml, Duration startTime, Duration stopTime)
            throws IOException, InterruptedException {
        final Element server = server(serverXml);
        final Duration limit = stopTime.plusMillis(gracefulWaitMillis(server));
        final int port = shutdownPort(server);
        if (port > 0) {
            sendUntilTaken(processes, server, port, startTime);
        } else if (processes.stream().allMatch(ProcessHandle::supportsNormalTermination)) {
            processes.forEach(ProcessHandle::destroy);
        } else {
            throw new IllegalStateException(
                    serverXml
                            + " has no shutdown port in numbers, so stop Tomcat yourself, "
                            + describe(processes));
        }
        if (!awaitExit(processes, limit)) {
            throw new IllegalStateException(
                    "Tomcat still runs "
                            + limit.toSeconds()
                            + " s after the stop, "
                            + describe(processes));
        }
    }

    private static void sendUntilTaken(
            List<ProcessHandle> processes, Element server, int port, Duration startTime)
            throws IOException, InterruptedException {
        final String address =
                server.hasAttribute("address") ? server.getAttribute("address") : "localhost";
        final byte[] command =
                (server.hasAttribute("shutdown") ? server.getAttribute("shutdown") : "SHUTDOWN")
                        .getBytes(StandardCharsets.UTF_8);
        final long deadline = System.nanoTime() + startTime.toNanos();
        while (!send(command, address, port) && processes.stream().anyMatch(TomcatProcess::runs)) {
            if (System.nanoTime() > deadline) {
                throw new IllegalStateException(
                        "Tomcat didn't take the stop command on port "
                                + port
                                + " for "
                                + startTime.toSeconds()
                                + " s and still runs, "
                                + describe(processes));
            }
            Thread.sleep(500);
        }
    }

    /** 0 when it is off, or when an attribute it needs has a placeholder. */
    private static int shutdownPort(Element server) {
        if (server.getAttribute("address").contains("${")
                || server.getAttribute("shutdown").contains("${")) {
            return 0;
        }
        try {
            final int port = Integer.parseInt(server.getAttribute("port"));
            final String offset = server.getAttribute("portOffset");
            return port <= 0 ? 0 : port + (offset.isEmpty() ? 0 : Integer.parseInt(offset));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** How long Tomcat waits for running requests; 20 s, as in our server.xml, if it isn't clear. */
    private static long gracefulWaitMillis(Element server) {
        long longest = 0;
        final NodeList services = server.getElementsByTagName("Service");
        for (int i = 0; i < services.getLength(); i++) {
            final String wait =
                    ((Element) services.item(i)).getAttribute("gracefulStopAwaitMillis");
            try {
                longest = Math.max(longest, wait.isEmpty() ? 0 : Long.parseLong(wait));
            } catch (NumberFormatException e) {
                longest = Math.max(longest, 20_000);
            }
        }
        return longest;
    }

    private static Element server(File serverXml) throws IOException {
        try {
            return DocumentBuilderFactory.newInstance()
                    .newDocumentBuilder()
                    .parse(serverXml)
                    .getDocumentElement();
        } catch (ParserConfigurationException | SAXException e) {
            throw new IOException("Can't read " + serverXml, e);
        }
    }

    /** False when nobody listens. */
    private static boolean send(byte[] command, String address, int port) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address, port), 5000);
            socket.getOutputStream().write(command);
            return true;
        } catch (ConnectException | SocketTimeoutException e) {
            return false;
        }
    }

    private static String describe(List<ProcessHandle> processes) {
        return processes.stream()
                .filter(TomcatProcess::runs)
                .map(process -> "process " + process.pid())
                .collect(Collectors.joining(", "));
    }

    /** Waits until all these processes have ended. False when one still runs after the time. */
    static boolean awaitExit(List<ProcessHandle> processes, Duration time)
            throws InterruptedException {
        final long deadline = System.nanoTime() + time.toNanos();
        while (processes.stream().anyMatch(TomcatProcess::runs)) {
            if (System.nanoTime() > deadline) {
                return false;
            }
            Thread.sleep(100);
        }
        return true;
    }

    /**
     * Not for a process that has ended and that its parent hasn't asked about, as in a container
     * whose first process doesn't. It has no command line any more.
     */
    private static boolean runs(ProcessHandle process) {
        if (!process.isAlive()) {
            return false;
        }
        final Path commandLine = commandLine(process);
        try {
            return !Files.exists(commandLine) || Files.readAllBytes(commandLine).length > 0;
        } catch (IOException e) {
            return process.isAlive();
        }
    }
}
