#!/bin/sh

# Start the embedded HSQL database, create the schema, import all the data
# (without its tables, the portal can't answer)
./gradlew --no-daemon hsqlStart dataInit || exit 1

# Start the Tomcat container.  With exec it gets the SIGTERM of `docker stop`, which a shell doesn't
# pass on
exec .gradle/tomcat/bin/catalina.sh run
