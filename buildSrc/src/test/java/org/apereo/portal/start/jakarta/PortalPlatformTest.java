package org.apereo.portal.start.jakarta;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.FileOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PortalPlatformTest {

    @Test
    void uPortal6AndLaterRunsOnJakarta() {
        assertTrue(PortalPlatform.isJakarta("6.0.0-SNAPSHOT", null));
        assertTrue(PortalPlatform.isJakarta("6.0.0", null));
        assertTrue(PortalPlatform.isJakarta("6.0.0-uni1", null));
        assertTrue(PortalPlatform.isJakarta("15.1.0", null));
    }

    @Test
    void uPortal5RunsOnJavax() {
        assertFalse(PortalPlatform.isJakarta("5.17.9", null));
        assertFalse(PortalPlatform.isJakarta("5.17.10", null));
        assertFalse(PortalPlatform.isJakarta("5.18.0", null));
        assertFalse(PortalPlatform.isJakarta("5.8.1", null));
        // uPortal's master, and a site's own builds
        assertFalse(PortalPlatform.isJakarta("5.17.10-SNAPSHOT", null));
        assertFalse(PortalPlatform.isJakarta("5.17.9-uni1", null));
        assertFalse(PortalPlatform.isJakarta("5.17.10-uni1", null));
        assertFalse(PortalPlatform.isJakarta("5.17.10.uni1", null));
    }

    @Test
    void thePropertyOverridesTheVersion() {
        assertTrue(PortalPlatform.isJakarta("5.17.9", ""));
        assertTrue(PortalPlatform.isJakarta("5.17.9", "true"));
        assertFalse(PortalPlatform.isJakarta("6.0.0", "false"));
    }

    @Test
    void eachPlatformHasItsOwnTomcat() {
        assertEquals("11.0.30", PortalPlatform.tomcatVersion(true, "11.0.30", "9.0.122"));
        assertEquals("9.0.122", PortalPlatform.tomcatVersion(false, "11.0.30", "9.0.122"));
    }

    @Test
    void refusesATomcatWithTheOtherServletApi() {
        // A gradle.properties from before the switch
        final IllegalArgumentException old =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> PortalPlatform.tomcatVersion(true, "9.0.122", "9.0.122"));
        assertTrue(old.getMessage().contains("tomcatVersion is 9.0.122"), old.getMessage());
        assertThrows(
                IllegalArgumentException.class,
                () -> PortalPlatform.tomcatVersion(false, "11.0.30", "11.0.30"));
        // jakarta.servlet 6.0
        final IllegalArgumentException tomcat10 =
                assertThrows(
                        IllegalArgumentException.class,
                        () -> PortalPlatform.tomcatVersion(true, "10.1.63", "9.0.122"));
        assertTrue(tomcat10.getMessage().contains("needs Tomcat 11"), tomcat10.getMessage());
        // uPortal-start's master
        assertThrows(
                IllegalArgumentException.class,
                () -> PortalPlatform.tomcatVersion(true, "8.5.100", "9.0.122"));
    }

    @Test
    void judgesTheInstalledTomcatByItsServletApi(@TempDir File home) throws Exception {
        assertNull(PortalPlatform.installedTomcatProblem(home, true));

        installServletApi(home, "javax/servlet/Servlet.class");
        assertNull(PortalPlatform.installedTomcatProblem(home, false));
        final String old = PortalPlatform.installedTomcatProblem(home, true);
        assertTrue(old.contains("has javax.servlet") && old.contains("tomcatInstall"), old);
        assertTrue(old.contains("portal/"), old);

        // Tomcat 10.1
        installServletApi(home, "jakarta/servlet/Servlet.class");
        final String older = PortalPlatform.installedTomcatProblem(home, true);
        assertTrue(older.contains("6.0 or older") && older.contains("Tomcat 11"), older);

        installServletApi(
                home,
                "jakarta/servlet/Servlet.class",
                "jakarta/servlet/http/HttpSession$Accessor.class");
        assertNull(PortalPlatform.installedTomcatProblem(home, true));
        final String newer = PortalPlatform.installedTomcatProblem(home, false);
        assertTrue(newer.contains("has jakarta.servlet") && newer.contains("Tomcat 9"), newer);
    }

    private static void installServletApi(File home, String... entries) throws Exception {
        final File lib = new File(home, "lib");
        lib.mkdirs();
        try (ZipOutputStream out =
                new ZipOutputStream(new FileOutputStream(new File(lib, "servlet-api.jar")))) {
            for (String entry : entries) {
                out.putNextEntry(new ZipEntry(entry));
                out.closeEntry();
            }
        }
    }
}
