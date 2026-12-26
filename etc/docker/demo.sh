#!/bin/sh

# Start the embedded HSQL database, create the schema, import all the data
# (without its tables, the portal can't answer)
# In the background, because a shell handles the SIGTERM of `docker stop` only once the command in the
# foreground has ended
trap 'exit 143' TERM
./gradlew --no-daemon hsqlStart dataInit &
wait $! || exit 1
trap - TERM

# Start the Tomcat container.  With exec it gets the SIGTERM of `docker stop`, which a shell doesn't
# pass on
exec .gradle/tomcat/bin/catalina.sh run
