package org.apereo.portal.start.db

import groovy.transform.CompileStatic
import java.sql.Connection
import java.sql.ResultSet
import java.sql.ResultSetMetaData
import java.sql.Statement
import java.util.regex.Matcher

/**
 * Writes the contents of the portal's tables as text without generated ids, to compare the data of
 * two databases (tests/db/round-trip.sh). Each table becomes a file with one sorted line for each
 * row, and a reference to another row becomes the name of that row.
 *
 * A table without an entry here is written as it is, so that a new table doesn't go unnoticed.
 */
@CompileStatic
class DatabaseContents {

    /** How to write a table. All of the column names are in upper case. */
    @CompileStatic
    static class Table {
        /** The generated id. It isn't written. */
        String id
        /** The columns that name a row where another row refers to it. */
        List<String> name = []
        /** The columns with the id of a row in another table. */
        Map<String, String> refs = [:]
        /** Columns that aren't data, such as the counter of changes. */
        List<String> ignored = ['ENTITY_VERSION']
    }

    static final String COUNTS = 'not-exported.txt'

    private static final String PREFS = 'owner of preferences'

    /** What dataExport leaves out on purpose or never covered (docs/export-import-round-trip.md). */
    static final Set<String> NOT_EXPORTED = [
        // Statistics
        'UP_AGGR_GROUP_MAPPING', 'UP_AGGR_PORTLET_MAPPING', 'UP_AGGR_TAB_MAPPING', 'UP_ANALYTICS_EVENTS',
        'UP_CONCURRENT_USER_AGGR', 'UP_DATE_DIMENSION', 'UP_EVENT_AGGR_STATUS', 'UP_EVENT_SESSION',
        'UP_EVENT_SESSION_GROUPS', 'UP_LOGIN_EVENT_AGGR', 'UP_PORTLET_EXEC_AGGR', 'UP_PORTLET_LAYOUT_AGGR',
        'UP_RAW_EVENTS', 'UP_SEARCH_REQ_AGGR', 'UP_TAB_RENDER_AGGR', 'UP_TIME_DIMENSION', 'UP_UNIQUE_STR',
        'UP_UNIQUE_STR_SEGMENT', 'UP_UNIQUE_STR_SEGMENT__UIDS',
        // The running portal's own records
        'UP_ENTITY_CACHE_INVALIDATION', 'UP_ENTITY_LOCK', 'UP_JGROUPS_AUTH', 'UP_JGROUPS_SERVER', 'UP_MUTEX',
        'UP_PORTAL_COOKIES', 'UP_PORTLET_COOKIES', 'UP_SEQUENCE',
        // Data that has no export
        'UP_MESSAGE', 'UP_PORTLET_DEF_MDATA', 'UP_PORTLET_LIST', 'UP_PORTLET_LIST_ITEM', 'UP_PORTLET_RATING',
        'UP_PROFILE_SELECTION', 'UP_TENANT', 'UP_TENANT_ATTRIBUTES', 'UP_USER_LOCALE',
    ] as Set<String>

    /** Every server and every import or export changes these, so not even their rows are counted. */
    static final Set<String> NOT_READ = ['UP_CACHE_BATCH', 'UP_CACHE_SERVER'] as Set<String>

    static final Map<String, Table> TABLES = [
        UP_ENTITY_TYPE: new Table(id: 'ENTITY_TYPE_ID', name: ['ENTITY_TYPE_NAME']),
        UP_USER: new Table(id: 'USER_ID', name: ['USER_NAME'], ignored: ['NEXT_STRUCT_ID', 'LST_CHAN_UPDT_DT']),
        UP_GROUP: new Table(id: 'GROUP_ID', name: ['ENTITY_TYPE_ID', 'GROUP_NAME'],
                refs: [ENTITY_TYPE_ID: 'UP_ENTITY_TYPE']),
        UP_GROUP_MEMBERSHIP: new Table(refs: [GROUP_ID: 'UP_GROUP']),
        // Permission dates aren't compared yet
        UP_PERMISSION: new Table(refs: [PRINCIPAL_TYPE: 'UP_ENTITY_TYPE'], ignored: ['EFFECTIVE', 'EXPIRES']),
        UP_PERMISSION_OWNER: new Table(id: 'OWNER_ID', name: ['OWNER_FNAME']),
        UP_PERMISSION_ACTIVITY: new Table(id: 'ACTIVITY_ID', refs: [OWNER_ID: 'UP_PERMISSION_OWNER']),
        UP_PERSON_DIR: new Table(id: 'USER_DIR_ID', name: ['USER_NAME']),
        UP_PERSON_ATTR: new Table(id: 'ID', name: ['USER_DIR_ID', 'ATTR_NAME'], refs: [USER_DIR_ID: 'UP_PERSON_DIR']),
        UP_PERSON_ATTR_VALUES: new Table(refs: [ATTR_ID: 'UP_PERSON_ATTR']),
        UP_PAGS_GROUP: new Table(id: 'PAGS_GROUP_ID', name: ['NAME']),
        UP_PAGS_GROUP_MEMBERS: new Table(refs: [PAGS_GROUP_ID: 'UP_PAGS_GROUP', PAGS_GROUP_MEMBER_ID: 'UP_PAGS_GROUP']),
        // Its name has the tests too (see testGroups), because a group can have several of them
        UP_PAGS_TEST_GROUP: new Table(id: 'PAGS_TEST_GROUP_ID', name: ['PAGS_GROUP_ID'],
                refs: [PAGS_GROUP_ID: 'UP_PAGS_GROUP']),
        UP_PAGS_TEST: new Table(id: 'PAGS_TEST_ID', refs: [PAGS_TEST_GROUP_ID: 'UP_PAGS_TEST_GROUP']),
        UP_PORTLET_TYPE: new Table(id: 'TYPE_ID', name: ['TYPE_NAME']),
        // The average is made of the ratings, which have no export
        UP_PORTLET_DEF: new Table(id: 'PORTLET_DEF_ID', name: ['PORTLET_FNAME'],
                refs: [PORTLET_TYPE_ID: 'UP_PORTLET_TYPE'],
                ignored: ['ENTITY_VERSION', 'PORTLET_PREFS_ID', 'AVG_RATING', 'AVG_RATING_USER_COUNT']),
        UP_PORTLET_DEF_PARAM: new Table(id: 'PARAM_ID', refs: [PORTLET_DEF_ID: 'UP_PORTLET_DEF']),
        UP_PORTLET_LIFECYCLE: new Table(id: 'ENTRY_ID', refs: [PORTLET_DEF_ID: 'UP_PORTLET_DEF', USER_ID: 'UP_USER']),
        // Its rows are named by the definition or the entity that they belong to (see prefsOwners)
        UP_PORTLET_PREFS: new Table(refs: [PORTLET_PREFS_ID: PREFS]),
        // A preference is found by its name. The export sorts them, so their order changes
        UP_PORTLET_PREF: new Table(id: 'PORTLET_PREF_ID', name: ['PORTLET_PREFS_ID', 'PREF_NAME'],
                refs: [PORTLET_PREFS_ID: PREFS], ignored: ['ENTITY_VERSION', 'PREF_ORDER']),
        UP_PORTLET_PREF_VALUES: new Table(refs: [PORTLET_PREF_ID: 'UP_PORTLET_PREF']),
        UP_PORTLET_ENT: new Table(id: 'PORTLET_ENT_ID', name: ['USER_ID', 'LAYOUT_NODE_ID', 'PORTLET_DEF_ID'],
                refs: [USER_ID: 'UP_USER', PORTLET_DEF_ID: 'UP_PORTLET_DEF'],
                ignored: ['ENTITY_VERSION', 'PORTLET_PREFS_ID']),
        UP_PORTLET_ENT__STATES: new Table(refs: [PORTLET_ENT_ID: 'UP_PORTLET_ENT', STYLESHEET_DESCRIPTOR_ID: 'UP_SS_DESC']),
        UP_SS_DESC: new Table(id: 'SS_DESC_ID', name: ['SS_NAME']),
        UP_SS_DESC_LAY_ATTR: new Table(id: 'SS_DESC_LAYOUT_ATTR_ID', name: ['SS_DESC_ID', 'DATA_NAME'],
                refs: [SS_DESC_ID: 'UP_SS_DESC']),
        UP_SS_DESC_LAY_ATTR_ELMS: new Table(refs: [ATTR_ID: 'UP_SS_DESC_LAY_ATTR']),
        UP_SS_DESC_OUTPUT_PROP: new Table(id: 'SS_DESC_LAYOUT_ATTR_ID', refs: [SS_DESC_ID: 'UP_SS_DESC']),
        UP_SS_DESC_PARAM: new Table(id: 'SS_DESC_PARAM_ID', refs: [SS_DESC_ID: 'UP_SS_DESC']),
        // LAYOUT_ID is 0 until the user has a layout. The import always writes 1, and uPortal reads both alike
        UP_USER_PROFILE: new Table(id: 'PROFILE_ID', name: ['USER_ID', 'PROFILE_FNAME'],
                refs: [USER_ID: 'UP_USER', STRUCTURE_SS_ID: 'UP_SS_DESC', THEME_SS_ID: 'UP_SS_DESC'],
                ignored: ['LAYOUT_ID']),
        UP_SS_USER_PREF: new Table(id: 'SS_USER_PREF_ID', name: ['PROFILE_ID', 'UP_SS_DESCRIPTOR_ID'],
                refs: [USER_ID: 'UP_USER', PROFILE_ID: 'UP_USER_PROFILE', UP_SS_DESCRIPTOR_ID: 'UP_SS_DESC']),
        UP_SS_USER_PREF_LAY_ATTR: new Table(id: 'UP_SS_USER_PREF_LAY_ATTR_ID', name: ['SS_USER_PREF_ID', 'NODE_ID'],
                refs: [SS_USER_PREF_ID: 'UP_SS_USER_PREF']),
        UP_SS_USER_PREF_LAY_ATTR_VAL: new Table(refs: [UP_SS_USER_PREF_LAY_ATTR_ID: 'UP_SS_USER_PREF_LAY_ATTR']),
        UP_SS_USER_PREF_OUTPUT_PROP: new Table(refs: [SS_USER_PREF_ID: 'UP_SS_USER_PREF']),
        UP_SS_USER_PREF_PARAM: new Table(refs: [SS_USER_PREF_ID: 'UP_SS_USER_PREF']),
        UP_USER_LAYOUT: new Table(refs: [USER_ID: 'UP_USER'], ignored: ['INIT_STRUCT_ID']),
        // The import numbers the nodes again. So a node has its place in the layout, such as /1/2 for
        // the second node in the first one
        UP_LAYOUT_STRUCT: new Table(refs: [USER_ID: 'UP_USER', CHAN_ID: 'UP_PORTLET_DEF'],
                ignored: ['NEXT_STRUCT_ID', 'CHLD_STRUCT_ID']),
        UP_LAYOUT_PARAM: new Table(refs: [USER_ID: 'UP_USER']),
        // Its name has what is in the paren too (see evaluators), because parens have no name
        UP_DLM_EVALUATOR: new Table(id: 'EVALUATOR_ID',
                name: ['EVALUATOR_TYPE', 'FRAGMENT_NAME', 'GROUP_NAME', 'PROFILE_FNAME', 'ATTRIBUTE_NAME',
                       'ATTRIBUTE_MODE', 'ATTRIBUTE_VALUE', 'EVALUATOR_MODE', 'PAREN_TYPE']),
        UP_DLM_EVALUATOR_PAREN: new Table(refs: [PAREN_EVAL_ID: 'UP_DLM_EVALUATOR', CHILD_EVAL_ID: 'UP_DLM_EVALUATOR']),
        UP_ACADEMIC_TERM_DETAIL: new Table(id: 'TERM_ID'),
        UP_QUARTER_DETAIL: new Table(id: 'QUARTER_ID'),
        UP_EVENT_AGGR_CONF_INTRVL: new Table(id: 'ID', name: ['AGGREGATOR_TYPE']),
        UP_EVENT_AGGR_CONF_INTRVL_INC: new Table(refs: [UP_EVENT_AGGR_CONF_INTRVL_ID: 'UP_EVENT_AGGR_CONF_INTRVL']),
        UP_EVENT_AGGR_CONF_INTRVL_EXC: new Table(refs: [UP_EVENT_AGGR_CONF_INTRVL_ID: 'UP_EVENT_AGGR_CONF_INTRVL']),
        UP_AGGR_GROUP_MAPPING: new Table(id: 'ID', name: ['GROUP_SERVICE', 'GROUP_NAME']),
        UP_EVENT_AGGR_CONF_GROUPS: new Table(id: 'ID', name: ['AGGREGATOR_TYPE']),
        UP_EVENT_AGGR_CONF_GROUPS_INC: new Table(
                refs: [UP_EVENT_AGGR_CONF_GROUPS_ID: 'UP_EVENT_AGGR_CONF_GROUPS', GROUP_ID: 'UP_AGGR_GROUP_MAPPING']),
        UP_EVENT_AGGR_CONF_GROUPS_EXC: new Table(
                refs: [UP_EVENT_AGGR_CONF_GROUPS_ID: 'UP_EVENT_AGGR_CONF_GROUPS', GROUP_ID: 'UP_AGGR_GROUP_MAPPING']),
    ]

    private final Map<String, List<Map<String, String>>> rows = [:]
    private final Map<String, Map<String, String>> names = [:]
    /** The place of each layout node, by the id of the user and that of the node. */
    private Map<String, String> places

    private DatabaseContents() {}

    static DatabaseContents read(Connection connection) {
        DatabaseContents contents = new DatabaseContents()
        List<String> tables = []
        ResultSet found = connection.metaData.getTables(connection.catalog, connection.schema, null, ['TABLE'] as String[])
        while (found.next()) {
            tables << found.getString('TABLE_NAME')
        }
        found.close()
        // The bundled portlets have other tables, and exports of their own
        tables.findAll {
            String name = it.toUpperCase(Locale.ROOT)
            name.startsWith('UP_') && !NOT_READ.contains(name)
        }.each { String table ->
            contents.rows[table.toUpperCase(Locale.ROOT)] = readTable(connection, table)
        }
        return contents
    }

    private static List<Map<String, String>> readTable(Connection connection, String table) {
        List<Map<String, String>> result = []
        Statement statement = connection.createStatement()
        try {
            ResultSet row = statement.executeQuery("SELECT * FROM ${table}".toString())
            ResultSetMetaData columns = row.metaData
            while (row.next()) {
                Map<String, String> values = new TreeMap<>()
                for (int i = 1; i <= columns.columnCount; i++) {
                    values[columns.getColumnName(i).toUpperCase(Locale.ROOT)] = row.getString(i)
                }
                result << values
            }
        } finally {
            statement.close()
        }
        return result
    }

    /** Writes a file for each table that dataExport covers, and the number of rows of the others. */
    void write(File directory) {
        directory.deleteDir()
        directory.mkdirs()
        new File(directory, COUNTS).setText(
                rows.keySet().findAll { NOT_EXPORTED.contains(it) }.sort()
                        .collect { "${it} ${rows[it].size()}\n" }.join(''), 'UTF-8')
        rows.keySet().findAll { !NOT_EXPORTED.contains(it) }.each { String table ->
            new File(directory, "${table}.txt").setText(
                    rows[table].collect { line(table, it) }.sort().collect { it + '\n' }.join(''), 'UTF-8')
        }
    }

    private String line(String table, Map<String, String> row) {
        Table spec = TABLES[table] ?: new Table()
        return row.findAll { it.key != spec.id && !spec.ignored.contains(it.key) }
                .collect { String column, String value -> "${column}=${text(table, spec, row, column)}" }.join(' | ')
    }

    private String text(String table, Table spec, Map<String, String> row, String column) {
        String value = row[column]
        if (value == null) {
            // The import stores an empty description where there is none
            return column == 'DESCRIPTION' ? '' : '(null)'
        }
        if (spec.refs.containsKey(column)) {
            // The id of a profile is unique only among the profiles of its user
            return nameOf(spec.refs[column], spec.refs[column] == 'UP_USER_PROFILE' ? "${row.USER_ID} ${value}".toString() : value)
        }
        if (table == 'UP_GROUP_MEMBERSHIP' && column == 'MEMBER_KEY') {
            return member(row, value)
        }
        if (table == 'UP_PERMISSION' && column in ['PRINCIPAL_KEY', 'TARGET'] || column == 'GROUP_KEY') {
            return keyWithoutId(value)
        }
        if (table == 'UP_LAYOUT_STRUCT' && column == 'STRUCT_ID' || table == 'UP_LAYOUT_PARAM' && column == 'STRUCT_ID') {
            return placeOf(row.USER_ID, value)
        }
        if (column in ['NODE_ID', 'LAYOUT_NODE_ID'] || column == 'NAME' && row.TYPE?.startsWith('dlm:') ||
                column == 'STRUCT_PARM_VAL' && row.STRUCT_PARM_NM ==~ /(cp|dlm):.*/) {
            return nodeWithoutId(row, value)
        }
        return value.replace('\\', '\\\\').replace('\n', '\\n').replace('\r', '\\r').replace('\t', '\\t')
    }

    private String member(Map<String, String> row, String key) {
        if (row.MEMBER_IS_GROUP == 'T') {
            return row.MEMBER_SERVICE == 'local' ? nameOf('UP_GROUP', key) : key
        }
        return nameOf('UP_GROUP', row.GROUP_ID).startsWith('org.apereo.portal.portlet.om.IPortletDefinition') ?
                nameOf('UP_PORTLET_DEF', key) : key
    }

    /** Writes the key of a local group or of a portlet with its name. */
    private String keyWithoutId(String key) {
        if (key.startsWith('local.')) {
            return 'local.' + nameOf('UP_GROUP', key.substring('local.'.length()))
        }
        if (key.startsWith('PORTLET_ID.')) {
            return 'PORTLET_ID.' + nameOf('UP_PORTLET_DEF', key.substring('PORTLET_ID.'.length()))
        }
        return key
    }

    /** The user's own node is s3 or n3. A node of a fragment is u30l1s3, with the id of its owner. */
    private String nodeWithoutId(Map<String, String> row, String node) {
        Matcher fragment = node =~ /^u(\d+)l\d+([ns])(\d+)$/
        if (fragment.matches()) {
            String owner = fragment.group(1)
            return "${nameOf('UP_USER', owner)}:${fragment.group(2)}${placeOf(owner, fragment.group(3))}"
        }
        Matcher own = node =~ /^([ns])(\d+)$/
        String user = row.USER_ID ?: rows.UP_SS_USER_PREF.find { it.SS_USER_PREF_ID == row.SS_USER_PREF_ID }?.USER_ID
        return own.matches() ? "${own.group(1)}${placeOf(user, own.group(2))}" : node
    }

    private String placeOf(String user, String node) {
        if (places == null) {
            places = [:]
            Map<String, Map<String, String>> nodes = rows.UP_LAYOUT_STRUCT.collectEntries {
                [("${it.USER_ID} ${it.STRUCT_ID}".toString()): it]
            } as Map<String, Map<String, String>>
            rows.UP_USER_LAYOUT.each { place(nodes, it.USER_ID, it.INIT_STRUCT_ID, '') }
        }
        return places["${user} ${node}".toString()] ?: "(no node ${node})"
    }

    private void place(Map<String, Map<String, String>> nodes, String user, String first, String parent) {
        int number = 1
        String node = first
        while (nodes.containsKey("${user} ${node}".toString()) && !places.containsKey("${user} ${node}".toString())) {
            String key = "${user} ${node}"
            places[key] = "${parent}/${number++}".toString()
            place(nodes, user, nodes[key].CHLD_STRUCT_ID, places[key])
            node = nodes[key].NEXT_STRUCT_ID
        }
    }

    private String nameOf(String table, String id) {
        if (!names.containsKey(table)) {
            names[table] = table == PREFS ? prefsOwners() :
                    table == 'UP_PAGS_TEST_GROUP' ? testGroups() :
                    table == 'UP_DLM_EVALUATOR' ? evaluators() : namesIn(table)
        }
        return names[table][id] ?: "(no ${table} ${id})"
    }

    private Map<String, String> namesIn(String table) {
        Table spec = TABLES[table]
        Map<String, String> found = (rows[table] ?: []).collectEntries { Map<String, String> row ->
            [(table == 'UP_USER_PROFILE' ? "${row.USER_ID} ${row[spec.id]}".toString() : row[spec.id]): spec.name.findAll { row[it] != null }.collect { text(table, spec, row, it) }.join('/')]
        } as Map<String, String>
        // The portal itself, which the export calls by this name
        if (table == 'UP_USER' && !found.containsKey('0')) {
            found['0'] = 'system'
        }
        return found
    }

    /** A test group is the PAGS group and the tests in it. They have no order. */
    private Map<String, String> testGroups() {
        Map<String, List<String>> tests = [:].withDefault { [] } as Map<String, List<String>>
        rows.UP_PAGS_TEST?.each { Map<String, String> row ->
            tests[row.PAGS_TEST_GROUP_ID] << [row.ATTRIBUTE_NAME, row.TESTER_CLASS, row.TEST_VALUE].join(' ')
        }
        return namesIn('UP_PAGS_TEST_GROUP').collectEntries { String id, String name ->
            [(id): "${name} {${tests[id].sort().join('; ')}}".toString()]
        } as Map<String, String>
    }

    /** An evaluator is its own values and, in their order, the evaluators in it. A fragment has a name. */
    private Map<String, String> evaluators() {
        Map<String, String> own = namesIn('UP_DLM_EVALUATOR')
        Set<String> fragments = rows.UP_DLM_EVALUATOR.findAll { it.FRAGMENT_NAME != null }*.EVALUATOR_ID as Set<String>
        Map<String, List<Map<String, String>>> children =
                (rows.UP_DLM_EVALUATOR_PAREN ?: []).groupBy { Map<String, String> row -> row.PAREN_EVAL_ID }
        return own.keySet().collectEntries { String id -> [(id): evaluator(id, own, fragments, children)] } as Map<String, String>
    }

    private static String evaluator(String id, Map<String, String> own, Set<String> fragments,
            Map<String, List<Map<String, String>>> children) {
        if (fragments.contains(id) || !children.containsKey(id)) {
            return own[id]
        }
        List<String> inner = children[id].sort(false) { Map<String, String> row -> row.EVAL_INDEX as Integer }
                .collect { evaluator(it.CHILD_EVAL_ID, own, fragments, children) }
        return "${own[id]} {${inner.join('; ')}}"
    }

    private Map<String, String> prefsOwners() {
        Map<String, String> owners = [:]
        ['UP_PORTLET_DEF', 'UP_PORTLET_ENT'].each { String table ->
            rows[table]?.each { Map<String, String> row ->
                owners[row.PORTLET_PREFS_ID] = nameOf(table, row[TABLES[table].id])
            }
        }
        return owners
    }
}
