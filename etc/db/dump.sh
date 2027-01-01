#!/usr/bin/env bash
#
# Loads a dump of the database in place of dataInit.  dataInit makes the dump and stays the source of
# the data.  See "Load a dump in place of dataInit" in docs/faster-setup.md.
#
#   etc/db/dump.sh init <database> [container] [-- <Gradle arguments for dataInit>]
#       loads the dump that fits this checkout, or runs dataInit and saves a dump if there is none
#   etc/db/dump.sh load <database> [container] [-- <the same Gradle arguments>]
#       only loads.  Exit status 3 if there is no dump that fits
#   etc/db/dump.sh fingerprint <database> [container] [-- <the same Gradle arguments>]
#       prints what the name of the dump has to be
#
# init and load REPLACE what is in the database, as dataInit does.  For hsqldb they delete
# .gradle/hsqldb.
#
# <database> is hsqldb, postgresql, mariadb, mysql, sqlserver or oracle.  hsqldb is the embedded
# server of this checkout (stopped or running;  it runs afterwards).  The others run in <container>, a
# Docker container of the official image (gvenzl/oracle-free for Oracle), which has to be new:
# its settings (POSTGRES_USER and so on) say which database is loaded.
#
# A dump is db-dumps/<database>-<fingerprint>.dump.  The fingerprint is a checksum of everything that
# decides what dataInit writes:  the data, also in the directories that build.properties names, the
# overlays, the versions, the deployed uPortal, the settings in portal.home without the database
# connection, the Gradle arguments, and the content of the database's image.  After a change to any of
# them the old dump doesn't fit any more, and it isn't loaded.  Dumps contain the password hashes of the
# test users, and no other secret.
#
# It doesn't see settings outside the checkout:  those of Gradle in your home directory and in
# GRADLE_OPTS.  Delete db-dumps/ after you change one that dataInit uses.
#
# Environment:  DB_DUMP_DIR (default db-dumps), and CATALINA_HOME, CATALINA_BASE and PORTAL_HOME as
# for Gradle.
#
set -euo pipefail

cd "$(dirname "$0")/../.."
DUMPS=${DB_DUMP_DIR:-db-dumps}
HSQL_DIR=.gradle/hsqldb

build_property() {  # build_property <name>:  its value in build.properties, if there is one
    [ -f build.properties ] || return 0
    sed -n "s/^[[:space:]]*${1//./\\.}[[:space:]]*[=:][[:space:]]*//p" build.properties |
        tr -d '\r' | sed 's/[[:space:]]*$//' | tail -n 1
}

# In the order of gradle/tasks/properties.gradle
SERVER_HOME=${CATALINA_HOME:-$(build_property server.home)}
TOMCAT=${CATALINA_BASE:-$(build_property server.base)}
TOMCAT=${TOMCAT:-${SERVER_HOME:-.gradle/tomcat}}
SETTINGS=${PORTAL_HOME:-$(build_property portal.home)}
SETTINGS=${SETTINGS:-$TOMCAT/portal}

usage() { sed -n '3,18p' "$0" >&2; exit 2; }

ACTION=${1:-}
DATABASE=${2:-}
[ -n "$ACTION" ] && [ -n "$DATABASE" ] || usage
shift 2
CONTAINER=
if [ $# -gt 0 ] && [ "$1" != -- ]; then CONTAINER=$1; shift; fi
if [ "${1:-}" = -- ]; then shift; fi
GRADLE_ARGUMENTS=("$@")
case "$DATABASE" in
    hsqldb) ;;
    postgresql|mariadb|mysql|sqlserver|oracle) [ -n "$CONTAINER" ] || usage ;;
    *) usage ;;
esac

checksums() {  # the paths and checksums of the files that decide what dataInit writes
    local base implementation
    base=$(build_property base.entities.location)
    implementation=$(build_property implementation.entities.location)
    find data ${base:+"$base"} ${implementation:+"$implementation"} overlays buildSrc/src gradle/tasks \( -name build -o -name node_modules \) -prune \
        -o -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum || return 1
    sha256sum build.gradle settings.gradle gradle.properties || return 1
    if [ -f build.properties ]; then sha256sum build.properties; fi
    # A snapshot of uPortal changes without a change of its version
    find "$TOMCAT/webapps" -path '*/WEB-INF/lib/uPortal-*.jar' -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum || return 1
    # The libraries of the portlets have their version in the name
    find "$TOMCAT/webapps" -path '*/WEB-INF/lib/*.jar' | LC_ALL=C sort
    find "$SETTINGS" -name '*.properties' | LC_ALL=C sort | while read -r file; do
        echo "$file"
        grep -vE '^[[:space:]]*(#|$|hibernate\.connection\.|portal\.server|portal\.protocol)' "$file" || true
    done
}

fingerprint() {
    if [ ! -d "$TOMCAT/webapps/uPortal/WEB-INF/lib" ]; then
        echo "uPortal isn't deployed in $TOMCAT. Run ./gradlew tomcatInstall tomcatDeploy first" >&2
        return 1
    fi
    {
        checksums &&
            printf '%s\n' "${GRADLE_ARGUMENTS[@]+"${GRADLE_ARGUMENTS[@]}"}" &&
            # The id of the image, because a tag such as 18-alpine can move
            { [ -z "$CONTAINER" ] || docker inspect -f '{{.Image}} {{.Config.Cmd}}' "$CONTAINER"; }
    } | sha256sum | cut -c1-16
}

hsql_port() {
    local port
    port=$(sed -n 's/^hsqlPort=//p' gradle.properties | tr -d '\r' | tail -n 1)
    echo "${port:-8887}"
}

hsql_runs() { (exec 3<> "/dev/tcp/localhost/$(hsql_port)") 2> /dev/null; }

# Stops it only when it runs, because each start of Gradle takes seconds
hsql_stop() { if hsql_runs; then ./gradlew --no-daemon hsqlStop; fi; }

# The same command as the task hsqlStart, without Gradle
hsql_start() {
    local jars=("$TOMCAT"/webapps/uPortal/WEB-INF/lib/hsqldb-*.jar)
    if [ ! -f "${jars[0]}" ]; then
        ./gradlew --no-daemon hsqlStart
        return
    fi
    nohup "${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp "${jars[0]}" org.hsqldb.server.Server \
        --database.0 "file:./$HSQL_DIR/uPortal;hsqldb.tx=mvcc;hsqldb.log_size=0;hsqldb.lob_file_scale=1" --dbname.0 uPortal \
        --address localhost --port "$(hsql_port)" > /dev/null 2>&1 < /dev/null &
    for _ in $(seq 60); do
        if hsql_runs; then return 0; fi
        sleep 0.5
    done
    echo "HSQLDB doesn't answer on port $(hsql_port)" >&2
    return 1
}

in_container() {  # in_container <script>:  runs it in the database's container, with stdin and stdout
    docker exec -i "$CONTAINER" bash -euc "$1"
}

wait_for_database() {
    local query
    case "$DATABASE" in
        # On its first start the image answers on the socket while it still sets the database up
        postgresql) query='pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' ;;
        mariadb) query='mariadb-admin ping -h 127.0.0.1 -u "$MARIADB_USER" -p"$MARIADB_PASSWORD"' ;;
        mysql) query='mysql -h 127.0.0.1 -u "$MYSQL_USER" -p"$MYSQL_PASSWORD" -e "select 1" "$MYSQL_DATABASE"' ;;
        sqlserver) query='/opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -Q "select 1"' ;;
        oracle) query='healthcheck.sh && echo "select 1 from dual;" | sqlplus -L -s "$APP_USER/$APP_USER_PASSWORD@//localhost/FREEPDB1" | grep -q 1' ;;
    esac
    for _ in $(seq 1 150); do
        if in_container "$query" > /dev/null 2>&1; then return 0; fi
        sleep 1
    done
    echo "The database in $CONTAINER didn't answer in 150 s" >&2
    return 1
}

save_dump() {  # save_dump <file>
    case "$DATABASE" in
        hsqldb)
            hsql_stop
            tar -C "$HSQL_DIR" --exclude='*.lck' --exclude='*.tmp' -czf "$1" .
            ./gradlew --no-daemon hsqlStart ;;
        postgresql) in_container 'pg_dump -U "$POSTGRES_USER" -Fc -Z1 "$POSTGRES_DB"' > "$1" ;;
        mariadb) in_container 'mariadb-dump -u root -p"$MARIADB_ROOT_PASSWORD" --single-transaction "$MARIADB_DATABASE" | gzip -1' > "$1" ;;
        mysql) in_container 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysqldump -u root --single-transaction --set-gtid-purged=OFF "$MYSQL_DATABASE" | gzip -1' > "$1" ;;
        sqlserver) in_container '
            /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$MSSQL_SA_PASSWORD" \
                -Q "backup database uportal to disk = '"'/tmp/uportal.bak'"' with init, compression" >&2
            cat /tmp/uportal.bak; rm /tmp/uportal.bak' > "$1" ;;
        oracle) in_container '
            printf "%s;\n" "create or replace directory dump_dir as '"'/tmp'"'" \
                "grant read, write on directory dump_dir to $APP_USER" |
                sqlplus -s "sys/$ORACLE_PASSWORD@//localhost/FREEPDB1 as sysdba" >&2
            expdp "$APP_USER/$APP_USER_PASSWORD@//localhost/FREEPDB1" directory=dump_dir dumpfile=uportal.dmp \
                reuse_dumpfiles=y nologfile=y schemas="$APP_USER" exclude=statistics >&2
            cat /tmp/uportal.dmp; rm /tmp/uportal.dmp' > "$1" ;;
    esac
}

load_dump() {  # load_dump <file>
    case "$DATABASE" in
        hsqldb)
            hsql_stop
            rm -rf "$HSQL_DIR"
            mkdir -p "$HSQL_DIR"
            tar -C "$HSQL_DIR" -xzf "$1"
            hsql_start ;;
        postgresql) in_container 'pg_restore -U "$POSTGRES_USER" --exit-on-error -1 -d "$POSTGRES_DB"' < "$1" ;;
        mariadb) in_container 'gunzip | mariadb -u root -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' < "$1" ;;
        mysql) in_container 'gunzip | MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -u root "$MYSQL_DATABASE"' < "$1" ;;
        sqlserver) in_container '
            cat > /tmp/uportal.bak
            /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P "$MSSQL_SA_PASSWORD" \
                -Q "restore database uportal from disk = '"'/tmp/uportal.bak'"' with replace"
            rm /tmp/uportal.bak' < "$1" ;;
        oracle) in_container '
            cat > /tmp/uportal.dmp
            printf "%s;\n" "create or replace directory dump_dir as '"'/tmp'"'" \
                "grant read, write on directory dump_dir to $APP_USER" |
                sqlplus -s "sys/$ORACLE_PASSWORD@//localhost/FREEPDB1 as sysdba"
            impdp "$APP_USER/$APP_USER_PASSWORD@//localhost/FREEPDB1" directory=dump_dir dumpfile=uportal.dmp nologfile=y
            rm /tmp/uportal.dmp' < "$1" ;;
    esac
}

fitting_dump() {  # sets DUMP;  fails if there is none
    local print
    print=$(fingerprint) || return 1
    DUMP=$DUMPS/$DATABASE-$print.dump
    [ -f "$DUMP" ] && return 0
    echo "There is no dump $DUMP for this checkout" >&2
    local old
    for old in "$DUMPS/$DATABASE"-*.dump; do
        if [ -f "$old" ]; then echo "  $old is of other data, settings or versions, and isn't used" >&2; fi
    done
    return 3
}

load() {
    local start=$SECONDS
    if [ -n "$CONTAINER" ]; then wait_for_database; fi
    start=$SECONDS
    load_dump "$DUMP" >&2
    echo "Loaded $DUMP in $((SECONDS - start)) s"
}

DUMP=
case "$ACTION" in
    fingerprint) fingerprint ;;
    load)
        fitting_dump || exit $?
        load ;;
    init)
        if fitting_dump; then
            load
            exit 0
        fi
        [ -n "$DUMP" ] || exit 1
        echo "Running dataInit"
        if [ "$DATABASE" = hsqldb ]; then ./gradlew --no-daemon hsqlStart; fi
        ./gradlew --no-daemon "${GRADLE_ARGUMENTS[@]+"${GRADLE_ARGUMENTS[@]}"}" dataInit
        # dataInit deploys what isn't deployed yet, and that changes the fingerprint
        fitting_dump 2> /dev/null || true
        mkdir -p "$DUMPS"
        # Nothing half written stays behind
        trap 'rm -f "$DUMP.part"' EXIT
        save_dump "$DUMP.part"
        mv "$DUMP.part" "$DUMP"
        echo "Saved $DUMP ($(wc -c < "$DUMP") bytes)" ;;
    *) usage ;;
esac
