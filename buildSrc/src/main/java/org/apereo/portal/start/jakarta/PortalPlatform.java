package org.apereo.portal.start.jakarta;

import java.io.File;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipFile;

/**
 * Which Servlet API the portal of a build runs on: {@code jakarta.servlet} on Tomcat 11, or {@code
 * javax.servlet} on Tomcat 9 for uPortal 5.
 */
public final class PortalPlatform {

    private static final Pattern MAJOR_VERSION = Pattern.compile("(\\d+)(?:\\D.*)?");

    private static final Pattern TOMCAT = Pattern.compile("(\\d+)\\.\\d+\\..*");

    private static final String SERVLET_6_1 = "jakarta/servlet/http/HttpSession$Accessor.class";

    private PortalPlatform() {}

    /**
     * Whether the build deploys the portlet WARs transformed to {@code jakarta.servlet}, with
     * uPortal's own portlet API. The major version decides: uPortal 6 and later run on it, and
     * uPortal 5 doesn't, whatever follows the number (5.17.10-SNAPSHOT, 5.17.10-uni1).
     *
     * @param uPortalVersion the uPortal that the build deploys
     * @param jakartaTransform the value of the Gradle property {@code jakartaTransform}, which
     *     overrides the choice by version, or null when it isn't set. {@code -PjakartaTransform}
     *     without a value gives an empty text and turns it on.
     */
    public static boolean isJakarta(String uPortalVersion, Object jakartaTransform) {
        if (jakartaTransform != null) {
            return !"false".equals(jakartaTransform.toString().trim());
        }
        final Matcher version = MAJOR_VERSION.matcher(uPortalVersion.trim());
        return !version.matches() || Integer.parseInt(version.group(1)) >= 6;
    }

    /**
     * The Tomcat to install.
     *
     * @param tomcatVersion the Tomcat for a uPortal on {@code jakarta.servlet}
     * @param javaxTomcatVersion the Tomcat for a uPortal on {@code javax.servlet}
     * @throws IllegalArgumentException when the chosen Tomcat has the other Servlet API
     */
    public static String tomcatVersion(
            boolean jakarta, String tomcatVersion, String javaxTomcatVersion) {
        final String version = jakarta ? tomcatVersion : javaxTomcatVersion;
        final Matcher numbers = TOMCAT.matcher(version);
        if (!numbers.matches()) {
            throw new IllegalArgumentException("Not a Tomcat version: " + version);
        }
        final int major = Integer.parseInt(numbers.group(1));
        // Tomcat 10.1 has jakarta.servlet 6.0, and uPortal 6 needs 6.1
        final boolean right = jakarta ? major >= 11 : major < 10;
        if (!right) {
            throw new IllegalArgumentException(
                    jakarta
                            ? "This uPortal needs Tomcat 11, which has jakarta.servlet 6.1, and"
                                    + " tomcatVersion is "
                                    + version
                                    + ". Take tomcatVersion from gradle.properties.example."
                            : "uPortal 5 needs Tomcat 9, which has javax.servlet, and"
                                    + " javaxTomcatVersion is "
                                    + version
                                    + ".");
        }
        return version;
    }

    /**
     * What is wrong with an installed Tomcat, or null.
     *
     * @param serverHome Tomcat's directory. A Tomcat that isn't there, or that has no
     *     lib/servlet-api.jar, isn't judged.
     */
    public static String installedTomcatProblem(File serverHome, boolean jakarta) throws IOException {
        final File api = new File(serverHome, "lib/servlet-api.jar");
        if (!api.isFile()) {
            return null;
        }
        try (ZipFile zip = new ZipFile(api)) {
            final boolean installed = zip.getEntry("jakarta/servlet/Servlet.class") != null;
            // Servlet 6.1 added it
            final boolean current = zip.getEntry(SERVLET_6_1) != null;
            if (jakarta ? current : !installed) {
                return null;
            }
            return "The Tomcat in "
                    + serverHome
                    + " has "
                    + (installed ? "jakarta" : "javax")
                    + ".servlet"
                    + (installed && !current ? " 6.0 or older" : "")
                    + ", and this uPortal needs "
                    + (jakarta ? "jakarta.servlet 6.1 (Tomcat 11)" : "javax.servlet (Tomcat 9)")
                    + ". Run './gradlew tomcatInstall tomcatDeploy'. It replaces that directory,"
                    + " with its logs, webapps and portal/ (the default portal.home). Keep a copy of"
                    + " what you changed there.";
        }
    }
}
