#!/bin/sh

# Start the embedded HSQL database with the data.  The image has a dump of it if one fitted when it was
# built (etc/db/dump.sh).  Otherwise, or after a change of the data or the settings, create the schema
# and import all the data, which takes longer
start_database() {
    DB_DUMP_DIR=db-dumps etc/db/dump.sh load hsqldb || ./gradlew --no-daemon hsqlStart dataInit
}

# Without its tables, the portal can't answer.
# In the background, because a shell handles the SIGTERM of `docker stop` only once the command in the
# foreground has ended.  A command in the background ignores Ctrl-C, so the shell handles that too
trap 'exit 143' TERM
trap 'exit 130' INT
start_database &
wait $! || exit 1
trap - TERM INT

# Start the Tomcat container.  With exec it gets the SIGTERM of `docker stop`, which a shell doesn't
# pass on
exec .gradle/tomcat/bin/catalina.sh run
