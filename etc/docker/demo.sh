#!/bin/sh

# Start the embedded HSQL database, create the schema, import all the data
# (without its tables, the portal can't answer)
# In the background, because a shell handles the SIGTERM of `docker stop` only once the command in the
# foreground has ended.  A command in the background ignores Ctrl-C, so the shell handles that too
trap 'exit 143' TERM
trap 'exit 130' INT
./gradlew --no-daemon hsqlStart dataInit &
wait $! || exit 1
trap - TERM INT

# Start the Tomcat container.  With exec it gets the SIGTERM of `docker stop`, which a shell doesn't
# pass on
exec .gradle/tomcat/bin/catalina.sh run
