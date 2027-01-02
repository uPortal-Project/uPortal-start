package org.apereo.portal.start;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Properties;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

/** Checks gradle.properties.example, which every checkout and every CI job copies. */
class ExamplePropertiesTest {

    /** tomcatInstall only warns when the checksum is missing, so a site can choose another Tomcat. */
    @Test
    void everyTomcatVersionHasItsChecksum() throws IOException {
        final Properties example = new Properties();
        // Gradle runs the tests in buildSrc
        try (BufferedReader reader = Files.newBufferedReader(Path.of("../gradle.properties.example"))) {
            example.load(reader);
        }
        final List<String> versions =
                example.stringPropertyNames().stream()
                        .filter(name -> name.matches("(?i)(.*)tomcatVersion"))
                        .map(example::getProperty)
                        .collect(Collectors.toList());
        assertTrue(!versions.isEmpty(), "gradle.properties.example has no Tomcat version");
        for (String version : versions) {
            final String checksum = example.getProperty("tomcatSha512." + version, "");
            assertEquals(128, checksum.length(), "tomcatSha512." + version + " in gradle.properties.example");
        }
    }
}
