package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;

import groovy.lang.Closure;
import java.io.File;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

class DbConnectorTest {

    private static final String DRIVER = "org.hsqldb.jdbc.JDBCDriver";

    private static DbConnector connector(String url) throws Exception {
        Class<?> driver = Class.forName(DRIVER);
        File jar = new File(driver.getProtectionDomain().getCodeSource().getLocation().toURI());
        return new DbConnector(List.of(jar), DRIVER, url, "SA", "");
    }

    private static <T> Closure<T> answers(T answer) {
        return new Closure<T>(DbConnectorTest.class) {
            public T doCall(Object... ignored) {
                return answer;
            }
        };
    }

    @Test
    void stopsWaitingForADatabaseThatHasStopped() throws Exception {
        // Nothing listens on port 1
        DbConnector connector = connector("jdbc:hsqldb:hsql://localhost:1/none");

        SQLException e =
                assertTimeoutPreemptively(
                        Duration.ofSeconds(20),
                        () ->
                                assertThrows(
                                        SQLException.class,
                                        () -> connector.waitUntilAvailable(600, answers(null), answers("it exited"))));

        assertTrue(e.getMessage().endsWith("can't accept a connection: it exited"), e.getMessage());
    }

    @Test
    void waitsForADatabaseThatStillRuns() throws Exception {
        DbConnector connector = connector("jdbc:hsqldb:hsql://localhost:1/none");

        SQLException e =
                assertThrows(
                        SQLException.class, () -> connector.waitUntilAvailable(2, answers(null), answers(null)));

        assertEquals(
                "Database at jdbc:hsqldb:hsql://localhost:1/none did not accept a connection within 2s",
                e.getMessage());
    }

    @Test
    void doesNotAskWhenTheDatabaseAnswers() throws Exception {
        connector("jdbc:hsqldb:mem:answers").waitUntilAvailable(5, answers(null), answers("it exited"));
    }
}
