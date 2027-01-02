package org.apereo.portal.start.jdk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.util.List;
import org.junit.jupiter.api.Test;

class PortalJdkTest {

    @Test
    void readsTheFeatureRelease() {
        // JAVA_TOOL_OPTIONS puts a line of its own before the version
        assertEquals(
                21,
                PortalJdk.parseFeatureRelease(
                        "Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version \"21.0.13.1\" 2026-11-17"));
        assertEquals(11, PortalJdk.parseFeatureRelease("openjdk version \"11.0.30\" 2026-01-20"));
        assertEquals(25, PortalJdk.parseFeatureRelease("openjdk version \"25\" 2025-09-16"));
        assertEquals(8, PortalJdk.parseFeatureRelease("java version \"1.8.0_402\""));
        assertThrows(
                IllegalStateException.class, () -> PortalJdk.parseFeatureRelease("no such thing"));
    }

    @Test
    void readsTheFeatureReleaseThatTomcatReports() {
        final String output = "Server version: Apache Tomcat/9.0.122\nJVM Version:    ";
        assertEquals(21, PortalJdk.parseTomcatFeatureRelease(output + "21.0.13.1+2-1-Ubuntu"));
        assertEquals(8, PortalJdk.parseTomcatFeatureRelease(output + "1.8.0_402-b06"));
        // What Tomcat's scripts say about a wrong directory
        assertThrows(
                IllegalStateException.class,
                () ->
                        PortalJdk.parseTomcatFeatureRelease(
                                "The JRE_HOME environment variable is not defined correctly"));
    }

    @Test
    void readsTheReleaseOfARealJdk() {
        final String java = new File(System.getProperty("java.home"), "bin/java").getPath();
        assertEquals(Runtime.version().feature(), PortalJdk.featureRelease(java));
        assertThrows(
                IllegalStateException.class, () -> PortalJdk.featureRelease("/no/such/bin/java"));
    }

    @Test
    void refusesAnOlderJdk() {
        assertNull(PortalJdk.problem(21, List.of(21, 25), "java", "JAVA_HOME"));
        final String problem = PortalJdk.problem(11, List.of(21, 25), "/jdk-11/bin/java", "JAVA_HOME");
        assertTrue(problem.contains("Java 11 (/jdk-11/bin/java)"), problem);
        assertTrue(problem.contains("JAVA_HOME at a JDK 21"), problem);
    }
}
