package org.apereo.portal.start.tomcat;

import com.sun.tools.attach.AttachNotSupportedException;
import com.sun.tools.attach.VirtualMachine;
import com.sun.tools.attach.VirtualMachineDescriptor;
import java.io.File;
import java.io.IOException;
import java.net.ConnectException;
import java.net.Socket;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import org.w3c.dom.Element;
import org.xml.sax.SAXException;

/**
 * The running Tomcat of a checkout. Its port says too little: Tomcat opens it only after it has
 * deployed every webapp, and closes it up to 20 s before it ends, while running requests finish.
 */
public final class TomcatProcess {

    private static final String MAIN_CLASS = "org.apache.catalina.startup.Bootstrap";
    private static final String BASE_ARGUMENT = "-Dcatalina.base=";

    private TomcatProcess() {}

    /** The JVMs of this user that run Tomcat in this directory. */
    public static List<ProcessHandle> find(File catalinaBase) throws IOException {
        final File base = catalinaBase.getCanonicalFile();
        final List<ProcessHandle> found =
                ProcessHandle.allProcesses()
                        .filter(process -> isTomcatIn(process, base))
                        .collect(Collectors.toList());
        return found.isEmpty() ? findByAttaching(base) : found;
    }

    /**
     * Asks each Tomcat for its directory, because Java can't read the arguments of other processes
     * on Windows.
     */
    static List<ProcessHandle> findByAttaching(File catalinaBase) throws IOException {
        final File base = catalinaBase.getCanonicalFile();
        final List<ProcessHandle> found = new ArrayList<>();
        for (VirtualMachineDescriptor jvm : VirtualMachine.list()) {
            if (jvm.displayName().startsWith(MAIN_CLASS) && isBase(attachedBase(jvm), base)) {
                ProcessHandle.of(Long.parseLong(jvm.id())).ifPresent(found::add);
            }
        }
        return found;
    }

    private static String attachedBase(VirtualMachineDescriptor jvm) {
        try {
            final VirtualMachine attached = VirtualMachine.attach(jvm);
            try {
                return attached.getSystemProperties().getProperty("catalina.base");
            } finally {
                attached.detach();
            }
        } catch (AttachNotSupportedException | IOException e) {
            // It has just ended, or belongs to another user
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
     * @param serverXml the installed server.xml, which has the port and the command
     * @param startTime how long a Tomcat that is still starting may take
     * @param stopTime how long it may take to end afterwards
     * @throws IllegalStateException when a process still runs after these times
     */
    public static void stop(
            List<ProcessHandle> processes, File serverXml, Duration startTime, Duration stopTime)
            throws IOException, InterruptedException {
        final Element server = server(serverXml);
        final int port = Integer.parseInt(server.getAttribute("port"));
        final byte[] command = server.getAttribute("shutdown").getBytes(StandardCharsets.UTF_8);
        if (port <= 0) {
            throw new IllegalStateException(
                    "The shutdown port is off in " + serverXml + ", stop " + describe(processes));
        }
        final long deadline = System.nanoTime() + startTime.toNanos();
        while (!send(command, port) && processes.stream().anyMatch(TomcatProcess::runs)) {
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
        if (!awaitExit(processes, stopTime)) {
            throw new IllegalStateException(
                    "Tomcat still runs "
                            + stopTime.toSeconds()
                            + " s after the stop, "
                            + describe(processes));
        }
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
    private static boolean send(byte[] command, int port) throws IOException {
        try (Socket socket = new Socket("localhost", port)) {
            socket.getOutputStream().write(command);
            return true;
        } catch (ConnectException e) {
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
