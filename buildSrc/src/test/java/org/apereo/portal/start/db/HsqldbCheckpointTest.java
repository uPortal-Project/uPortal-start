package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Checks the settings that hsqlStart gives the embedded HSQLDB. */
class HsqldbCheckpointTest {

    /** HSQLDB's own limit is 50 MB. At it, a checkpoint waits for the open transaction. */
    private static final int LOG_MEGABYTES = 60;

    @TempDir Path directory;

    private static String settings() throws IOException {
        // Gradle runs the tests in buildSrc
        final String tasks = Files.readString(Path.of("../gradle/tasks/hsql.gradle"));
        final Matcher matcher = Pattern.compile("hsqlSettings = '([^']+)'").matcher(tasks);
        assertTrue(matcher.find(), "hsql.gradle has no hsqlSettings");
        return matcher.group(1);
    }

    @Test
    void threadWithAnOpenTransactionCanUseASecondConnection() throws Exception {
        final String url = "jdbc:hsqldb:file:" + directory.resolve("portal") + ";" + settings();
        final ExecutorService others =
                Executors.newCachedThreadPool(
                        task -> {
                            final Thread thread = new Thread(task);
                            thread.setDaemon(true);
                            return thread;
                        });
        try (Connection open = connect(url);
                Statement statement = open.createStatement()) {
            statement.execute("CREATE TABLE T (ID INT, TEXT VARCHAR(100000))");
            open.setAutoCommit(false);
            statement.execute("INSERT INTO T VALUES (-1, 'in the open transaction')");

            final Future<?> writes = others.submit(() -> write(url));
            final Future<Integer> read = others.submit(() -> {
                writes.get();
                return count(url);
            });

            assertEquals(LOG_MEGABYTES * 10, read.get(60, TimeUnit.SECONDS));
            open.rollback();
            statement.execute("SHUTDOWN IMMEDIATELY");
        } finally {
            others.shutdownNow();
        }
    }

    @Test
    void dumpScriptHasTheSameSettings() throws IOException {
        final String script = Files.readString(Path.of("../etc/db/dump.sh"));
        assertTrue(script.contains("/uPortal;" + settings() + "\""), "etc/db/dump.sh has other settings");
    }

    private static Connection connect(String url) throws SQLException {
        return DriverManager.getConnection(url, "SA", "");
    }

    private static Void write(String url) throws SQLException {
        final String text = "x".repeat(100_000);
        try (Connection connection = connect(url);
                PreparedStatement insert = connection.prepareStatement("INSERT INTO T VALUES (?, ?)")) {
            for (int id = 0; id < LOG_MEGABYTES * 10; id++) {
                insert.setInt(1, id);
                insert.setString(2, text);
                insert.executeUpdate();
            }
        }
        return null;
    }

    private static int count(String url) throws SQLException {
        try (Connection connection = connect(url);
                Statement statement = connection.createStatement();
                ResultSet rows = statement.executeQuery("SELECT COUNT(*) FROM T")) {
            rows.next();
            return rows.getInt(1);
        }
    }
}
