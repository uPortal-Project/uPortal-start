package org.apereo.portal.start.tomcat;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * The running Tomcat of a checkout. Its port says too little: Tomcat opens it only after it has
 * deployed every webapp, and closes it up to 20 s before it ends, while running requests finish.
 */
public final class TomcatProcess {

    private static final String BASE_ARGUMENT = "-Dcatalina.base=";

    private TomcatProcess() {}

    /**
     * The JVMs that run Tomcat in this directory. Empty also where Java can't read the arguments of
     * other processes, as on Windows.
     */
    public static List<ProcessHandle> find(File catalinaBase) throws IOException {
        final File base = catalinaBase.getCanonicalFile();
        return ProcessHandle.allProcesses()
                .filter(process -> isTomcatIn(process, base))
                .collect(Collectors.toList());
    }

    private static boolean isTomcatIn(ProcessHandle process, File base) {
        return arguments(process)
                .filter(argument -> argument.startsWith(BASE_ARGUMENT))
                .map(argument -> new File(argument.substring(BASE_ARGUMENT.length())))
                .anyMatch(
                        file -> {
                            try {
                                return file.getCanonicalFile().equals(base);
                            } catch (IOException e) {
                                return false;
                            }
                        });
    }

    /** From /proc where there is one, because Java gives up on more than 4096 bytes of arguments. */
    private static Stream<String> arguments(ProcessHandle process) {
        try {
            final Path file = Path.of("/proc", String.valueOf(process.pid()), "cmdline");
            return Stream.of(new String(Files.readAllBytes(file), Charset.defaultCharset()).split("\0"));
        } catch (IOException e) {
            // Another system, or the process has just ended
            return process.info().arguments().map(Stream::of).orElseGet(Stream::empty);
        }
    }

    /** Waits until all these processes have ended. False when one still runs after the time. */
    public static boolean awaitExit(List<ProcessHandle> processes, Duration time)
            throws InterruptedException {
        final CompletableFuture<?>[] exits =
                processes.stream().map(ProcessHandle::onExit).toArray(CompletableFuture[]::new);
        try {
            CompletableFuture.allOf(exits).get(time.toMillis(), TimeUnit.MILLISECONDS);
            return true;
        } catch (TimeoutException e) {
            return false;
        } catch (ExecutionException e) {
            throw new IllegalStateException(e);
        }
    }
}
