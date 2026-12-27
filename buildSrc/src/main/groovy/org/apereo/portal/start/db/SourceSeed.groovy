package org.apereo.portal.start.db

import java.nio.charset.Charset
import java.sql.Connection
import java.sql.PreparedStatement
import java.sql.ResultSet
import java.sql.ResultSetMetaData
import java.sql.Time
import java.sql.Timestamp
import java.sql.Types
import java.time.LocalDate
import java.time.LocalTime

/**
 * Rows for the tables of uPortal 5.17 that a short use of the portal leaves empty: the statistics with
 * their dates and times, a session, a tenant, a portlet entity, a lock and events. G-migrate writes
 * them into its source (tests/db/migrate.sh) and looks for them in the target.
 *
 * Each table gets a value in every column. The ids start at {@value #ID}, above the generators of the
 * source, so dbMigrate has to set the target's generators by the ids and not by the source's.
 */
class SourceSeed {

    static final long ID = 700_001L
    static final LocalDate DATE = LocalDate.of(2001, 2, 3)
    static final LocalTime TIME = LocalTime.of(8, 30)
    static final Timestamp FRACTION = Timestamp.valueOf('2026-10-01 10:20:30.123456')
    /** The tables that the use of the portal fills. They must have more rows than a fresh database. */
    static final List<String> USED_TABLES = ['UP_RAW_EVENTS', 'UP_PORTLET_LIST', 'UP_LAYOUT_STRUCT']

    private final Connection c
    private final SchemaSnapshot.Family family
    /** Table to the number of its rows that this class wrote. */
    final Map<String, Integer> written = new LinkedHashMap<>()

    private SourceSeed(Connection c) {
        this.c = c
        family = SchemaSnapshot.familyOf(c.metaData.databaseProductName, c.metaData.databaseProductVersion)
    }

    /**
     * The data of the long event. Oracle's driver sends more than 32,768 characters in several pieces.
     * HSQLDB's column of 5.17 has 10,000 characters, and those of SQL Server keep windows-1252 only.
     *
     * @param charset the only characters that the source keeps, or null for all
     * @param length about how many characters to write
     */
    static String eventData(String charset, int length) {
        String word = 'Größe 5 € Λίστα 日本 𝄞 '
        if (charset) {
            word = word.codePoints().toArray().collect { int p ->
                String s = new String(Character.toChars(p))
                Charset.forName(charset).newEncoder().canEncode(s) ? s : '_'
            }.join('')
        }
        return '{"seed":"' + word * (length.intdiv(word.length())) + '"}'
    }

    static Map<String, Integer> write(Connection c, String charset, int length) {
        SourceSeed seed = new SourceSeed(c)
        boolean auto = c.autoCommit
        c.autoCommit = false
        try {
            seed.writeAll(eventData(charset, length))
            c.commit()
        } finally {
            c.autoCommit = auto
        }
        return seed.written
    }

    private void writeAll(String eventData) {
        long group = one('select min(ID) from UP_AGGR_GROUP_MAPPING')
        long definition = one('select min(PORTLET_DEF_ID) from UP_PORTLET_DEF')
        long user = one("select USER_ID from UP_USER where USER_NAME = 'staff'")

        insert('UP_DATE_DIMENSION', DATE_ID: ID, DD_DATE: DATE, DD_YEAR: 2001, DD_MONTH: 2, DD_DAY: 3, DD_QUARTER: 0, DD_WEEK: 5)
        // The portal of the source may have filled this one already
        Long time = longOrNull('select min(TIME_ID) from UP_TIME_DIMENSION where TD_HOUR = 8 and TD_MINUTE = 30')
        if (time == null) {
            time = ID
            insert('UP_TIME_DIMENSION', TIME_ID: ID, TD_TIME: TIME, TD_HOUR: 8, TD_MINUTE: 30, TD_FIVE_MINUTE_INCREMENT: 6)
        }
        insert('UP_ACADEMIC_TERM_DETAIL', TERM_ID: ID, TERM_START: Timestamp.valueOf('2001-01-08 00:00:00'),
                TERM_END: Timestamp.valueOf('2001-05-20 00:00:00'))
        insert('UP_AGGR_PORTLET_MAPPING', ID: ID)
        insert('UP_AGGR_TAB_MAPPING', ID: ID)
        insert('UP_UNIQUE_STR', UNIQUE_STR_ID: ID)
        insert('UP_UNIQUE_STR', UNIQUE_STR_ID: ID + 1)
        insert('UP_UNIQUE_STR_SEGMENT', UNIQUE_STR_SEGMENT_ID: ID, UNIQUE_STR_ID: ID)
        insert('UP_UNIQUE_STR_SEGMENT__UIDS', UNIQUE_STR_SEGMENT_ID: ID)

        Map<String, Object> key = [AGGR_GROUP_ID: group, DATE_DIMENSION_ID: ID, TIME_DIMENSION_ID: time]
        // Two closed intervals and an open one: the unique key on UNIQUE_STRINGS_ID has to accept both NULLs
        ['FIVE_MINUTE', 'HOUR', 'DAY'].eachWithIndex { String interval, int i ->
            insert(key + [ID: ID + i, AGGR_INTERVAL: interval, UNIQUE_STRINGS_ID: i == 2 ? ID : null], 'UP_LOGIN_EVENT_AGGR')
            insert(key + [ID: ID + i, AGGR_INTERVAL: interval, UNIQUE_STRINGS_ID: i == 2 ? ID + 1 : null], 'UP_CONCURRENT_USER_AGGR')
        }
        [true, false].eachWithIndex { boolean complete, int i ->
            Map<String, Object> closed = key + [ID: ID + i, AGGR_INTERVAL: complete ? 'HOUR' : 'DAY', STATS_COMPLETE: complete]
            insert(closed + [AGGR_PORTLET_ID: ID, EXECUTION_TYPE: 'RENDER'], 'UP_PORTLET_EXEC_AGGR')
            insert(closed + [AGGR_TAB_ID: ID], 'UP_TAB_RENDER_AGGR')
            insert(closed + [AGGR_PORTLET_ID: ID], 'UP_PORTLET_LAYOUT_AGGR')
            insert(closed, 'UP_SEARCH_REQ_AGGR')
        }

        insert('UP_EVENT_SESSION', ID: ID, LAST_ACCESSED: new Timestamp(System.currentTimeMillis()))
        insert('UP_EVENT_SESSION_GROUPS', UP_EVENT_SESSION_ID: ID, GROUP_ID: group)
        // Of today, or the portal of the target could delete them. The portal has counted the first one
        Timestamp now = new Timestamp(System.currentTimeMillis())
        now.nanos = 123_456_000
        String type = 'org.apereo.portal.events.LoginEvent'
        insert('UP_RAW_EVENTS', EVENT_ID: ID, TIMESTAMP: now, EVENT_TYPE: type, AGGREGATED: true, ERROR_AGGR: false,
                EVENT_DATA: eventData)
        insert('UP_RAW_EVENTS', EVENT_ID: ID + 1, TIMESTAMP: now, EVENT_TYPE: type, AGGREGATED: true, ERROR_AGGR: true,
                EVENT_DATA: '{}')
        insert('UP_ANALYTICS_EVENTS', EVENT_ID: ID, TIMESTAMP: now, EVENT_DATA: eventData)

        insert('UP_TENANT', TENANT_ID: ID)
        // The portal stores both with an underscore in front, and refuses to read them without it
        insert('UP_TENANT_ATTRIBUTES', TENANT_ID: ID, ATTR_NAME: '_' + 'n' * 459, ATTR_VALUE: '_' + 'v' * 1989)
        insert('UP_PORTLET_PREFS', PORTLET_PREFS_ID: ID)
        insert('UP_PORTLET_ENT', PORTLET_ENT_ID: ID, PORTLET_PREFS_ID: ID, PORTLET_DEF_ID: definition, USER_ID: user)
        insert('UP_ENTITY_LOCK', ENTITY_TYPE_ID: 3, LOCK_TYPE: 0, EXPIRATION_TIME: FRACTION)
    }

    /**
     * What is missing in a target of 6.0: a table that has no more rows than a fresh database, or one
     * of the seeded rows. dbMigrate has compared the other values.
     *
     * @param freshRows the rows of a fresh database, by table
     */
    static List<String> missing(Connection c, Map<String, Integer> freshRows, String charset, int length) {
        SourceSeed seed = new SourceSeed(c)
        List<String> problems = []
        USED_TABLES.each { String table ->
            long rows = seed.one("select count(*) from ${table}")
            long fresh = freshRows[table] ?: 0
            if (rows <= fresh) problems << "${table} has ${rows} rows, and a fresh database has ${fresh}".toString()
        }
        ['UP_LOGIN_EVENT_AGGR', 'UP_CONCURRENT_USER_AGGR', 'UP_PORTLET_EXEC_AGGR', 'UP_TAB_RENDER_AGGR',
         'UP_PORTLET_LAYOUT_AGGR', 'UP_SEARCH_REQ_AGGR', 'UP_UNIQUE_STR', 'UP_EVENT_SESSION'].each { String table ->
            String id = table == 'UP_UNIQUE_STR' ? 'UNIQUE_STR_ID' : 'ID'
            if (seed.one("select count(*) from ${table} where ${id} >= ${ID}") == 0) problems << "${table} has no seeded row".toString()
        }
        Closure expect = { String what, Object expected, Object actual ->
            if (expected != actual) problems << "${what} is ${shorten(actual)}, not ${shorten(expected)}".toString()
        }
        SchemaSnapshot.query(c, "select EVENT_DATA, AGGREGATED, ERROR_AGGR from UP_RAW_EVENTS where EVENT_ID = ${ID}".toString(), []) { ResultSet rs ->
            expect('the data of the seeded event', eventData(charset, length), rs.getString(1))
            expect('AGGREGATED of the seeded event', true, rs.getBoolean(2))
            expect('ERROR_AGGR of the seeded event', false, rs.getBoolean(3))
        }
        expect('the number of seeded events', 2L, seed.one("select count(*) from UP_RAW_EVENTS where EVENT_ID >= ${ID}"))
        SchemaSnapshot.query(c, "select DD_DATE from UP_DATE_DIMENSION where DATE_ID = ${ID}".toString(), []) { ResultSet rs ->
            expect('DD_DATE', DATE, rs.getDate(1).toLocalDate())
        }
        SchemaSnapshot.query(c, 'select TD_TIME from UP_TIME_DIMENSION where TD_HOUR = 8 and TD_MINUTE = 30', []) { ResultSet rs ->
            expect('TD_TIME', TIME, rs.getTime(1).toLocalTime())
        }
        return problems
    }

    private static String shorten(Object value) {
        String s = String.valueOf(value)
        return s.length() <= 60 ? s : "${s.substring(0, 60)}... (${s.length()} characters)"
    }

    private void insert(Map<String, Object> values, String table) {
        List<List> columns = []
        c.createStatement().withCloseable { statement ->
            ResultSetMetaData md = statement.executeQuery("select * from ${table} where 1 = 0".toString()).metaData
            (1..md.columnCount).each { int i ->
                columns << [md.getColumnName(i).toUpperCase(Locale.ROOT), md.getColumnType(i), md.getPrecision(i), md.getScale(i)]
            }
        }
        Set<String> unknown = values.keySet() - columns.collect { it[0] }
        if (unknown) throw new IllegalArgumentException("${table} has no ${unknown}")
        String marks = columns.collect { it[0] == 'EVENT_DATA' && family == SchemaSnapshot.Family.POSTGRESQL
                ? "cast(lo_from_bytea(0, convert_to(?, 'UTF8')) as text)" : '?' }.join(', ')
        PreparedStatement ps = c.prepareStatement("insert into ${table} (${columns.collect { it[0] }.join(', ')}) values (${marks})".toString())
        try {
            columns.eachWithIndex { List column, int i ->
                bind(ps, i + 1, column, values.containsKey(column[0]) ? values[column[0]] : filler(table, column, i))
            }
            ps.executeUpdate()
        } finally {
            ps.close()
        }
        written.merge(table, 1) { a, b -> a + b }
    }

    /** Oracle reports 5.17's double precision as a number without a fixed scale. */
    private static boolean isDouble(List column) {
        return column[1] in [Types.DOUBLE, Types.FLOAT, Types.REAL] || column[1] == Types.NUMERIC && column[3] == -127
    }

    /** The text is also a valid functional name, because the portal can't read a row with another one. */
    private static Object filler(String table, List column, int i) {
        if (column[0] == 'ENTITY_VERSION') return 0
        if (isDouble(column)) return i + 1 / 3d
        switch (column[1] as int) {
            case Types.BIT: case Types.BOOLEAN: return true
            case Types.DATE: case Types.TIMESTAMP: return FRACTION
            case Types.CHAR: case Types.VARCHAR: case Types.NVARCHAR: case Types.LONGVARCHAR: case Types.CLOB: return "seed_${table}".toString()
            default: return i + 1
        }
    }

    private static void bind(PreparedStatement ps, int i, List column, Object value) {
        // On Oracle and SQL Server 5.17 has a date and time for each of these two
        boolean moment = column[1] in [Types.TIMESTAMP, Types.DATE]
        if (value == null) {
            ps.setNull(i, column[1] as int)
        } else if (value instanceof LocalDate) {
            if (column[1] == Types.DATE) ps.setDate(i, java.sql.Date.valueOf((LocalDate) value))
            else ps.setTimestamp(i, Timestamp.valueOf(((LocalDate) value).atStartOfDay()))
        } else if (value instanceof LocalTime) {
            if (moment) ps.setTimestamp(i, Timestamp.valueOf(LocalDate.EPOCH.atTime((LocalTime) value)))
            else ps.setTime(i, Time.valueOf((LocalTime) value))
        } else if (value instanceof Boolean) {
            ps.setBoolean(i, (boolean) value)
        } else if (value instanceof Double) {
            ps.setDouble(i, (double) value)
        } else if (value instanceof Number) {
            ps.setLong(i, ((Number) value).longValue())
        } else if (value instanceof Timestamp) {
            ps.setTimestamp(i, (Timestamp) value)
        } else {
            ps.setString(i, value.toString())
        }
    }

    private long one(String sql) {
        Long value = longOrNull(sql)
        if (value == null) throw new IllegalStateException("no row: ${sql}")
        return value
    }

    private Long longOrNull(String sql) {
        Long value = null
        SchemaSnapshot.query(c, sql.toString(), []) { ResultSet rs ->
            long n = rs.getLong(1)
            if (!rs.wasNull()) value = n
        }
        return value
    }
}
