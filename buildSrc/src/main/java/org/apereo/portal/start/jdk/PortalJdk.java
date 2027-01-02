package org.apereo.portal.start.jdk;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks the JDK that runs the portal (Tomcat, HSQLDB and the data import/export tools). It comes
 * from JAVA_HOME or the PATH and need not be the JDK that runs Gradle.
 */
public final class PortalJdk {

    private static final Pattern JAVA_VERSION = Pattern.compile("version \"(\\d+)(?:\\.(\\d+))?");

    private static final Pattern TOMCAT_JVM_VERSION =
            Pattern.compile("JVM Version:\\s+(\\d+)(?:\\.(\\d+))?");

    private PortalJdk() {}

    /** Returns the feature release in the output of {@code java -version}: 21 for "21.0.13". */
    static int parseFeatureRelease(String output) {
        return parse(JAVA_VERSION, output);
    }

    /** Returns the feature release in the output of {@code catalina.sh version}. */
    static int parseTomcatFeatureRelease(String output) {
        return parse(TOMCAT_JVM_VERSION, output);
    }

    private static int parse(Pattern pattern, String output) {
        final Matcher matcher = pattern.matcher(output);
        if (!matcher.find()) {
            throw new IllegalStateException("No Java version in this output: " + output);
        }
        final int first = Integer.parseInt(matcher.group(1));
        // Java 8 and earlier say 1.8
        return first == 1 && matcher.group(2) != null
                ? Integer.parseInt(matcher.group(2))
                : first;
    }

    /** Starts {@code <java> -version} and returns its feature release. */
    public static int featureRelease(String java) {
        return parseFeatureRelease(run(List.of(java, "-version"), null));
    }

    /**
     * Runs Tomcat's {@code catalina version} in its bin directory and returns the feature release
     * of the JVM that Tomcat uses.
     */
    public static int tomcatFeatureRelease(List<String> command, File bin) {
        return parseTomcatFeatureRelease(run(command, bin));
    }

    private static String run(List<String> command, File directory) {
        try {
            final Process process =
                    new ProcessBuilder(command)
                            .directory(directory)
                            .redirectErrorStream(true)
                            .start();
            process.getOutputStream().close();
            final String output =
                    new String(process.getInputStream().readAllBytes(), Charset.defaultCharset());
            process.waitFor();
            return output;
        } catch (IOException e) {
            throw new IllegalStateException(
                    "Cannot start " + command + ". Point JAVA_HOME at a JDK for the portal.", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /**
     * Returns null for a supported release, and otherwise the message that says what to change.
     *
     * @param source what runs on that release
     * @param variable the environment variable that chooses it
     */
    public static String problem(
            int featureRelease, List<Integer> supported, String source, String variable) {
        if (supported.contains(featureRelease)) {
            return null;
        }
        return "The portal can't run on Java "
                + featureRelease
                + " ("
                + source
                + "). Point "
                + variable
                + " at a JDK "
                + supported.get(0)
                + ". Supported versions: "
                + supported;
    }
}
