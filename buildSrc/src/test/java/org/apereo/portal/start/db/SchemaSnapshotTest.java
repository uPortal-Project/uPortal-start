package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SchemaSnapshotTest {

    /** A migrated database has to equal a fresh one, apart from the copy tool's own table. */
    @Test
    void theCopyToolsTableIsLeftOut() throws Exception {
        try (Connection c = DriverManager.getConnection("jdbc:hsqldb:mem:snapshot", "SA", "");
                Statement st = c.createStatement()) {
            st.execute("CREATE TABLE UP_USER (USER_ID INTEGER PRIMARY KEY)");
            st.execute(
                    "CREATE TABLE UP_DB_MIGRATE (COPY_NAME VARCHAR(30) NOT NULL PRIMARY KEY,"
                            + " STARTED_AT VARCHAR(30) NOT NULL)");
            SchemaSnapshot snapshot = SchemaSnapshot.read(c, List.of());
            for (boolean normalized : new boolean[] {false, true}) {
                String text = String.join("\n", snapshot.render(normalized, Map.of()));
                assertTrue(text.contains("UP_USER"), text);
                assertFalse(text.contains("UP_DB_MIGRATE"), text);
            }
            st.execute("SHUTDOWN");
        }
    }

    /** The next value is the one that the next insert gets, also after a restart and after a use. */
    @Test
    void theNextValueIsTheOneThatTheSequenceHandsOut() throws Exception {
        try (Connection c = DriverManager.getConnection("jdbc:hsqldb:mem:next", "SA", "");
                Statement st = c.createStatement()) {
            st.execute("CREATE TABLE UP_ONE (ID INTEGER)");
            st.execute("INSERT INTO UP_ONE VALUES (1)");
            for (String name : List.of("UP_NEW_SEQ", "UP_USED_SEQ", "UP_RESTARTED_SEQ")) {
                st.execute("CREATE SEQUENCE " + name + " START WITH 1 INCREMENT BY 5");
            }
            st.executeQuery("SELECT NEXT VALUE FOR UP_USED_SEQ FROM UP_ONE");
            st.execute("ALTER SEQUENCE UP_RESTARTED_SEQ RESTART WITH 98");
            assertEquals(
                    Map.of("UP_NEW_SEQ", "1", "UP_USED_SEQ", "6", "UP_RESTARTED_SEQ", "98"),
                    SchemaSnapshot.read(c, List.of()).nextValues(c));
            st.execute("SHUTDOWN");
        }
    }
}
