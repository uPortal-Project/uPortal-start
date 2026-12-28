#!/usr/bin/env bash
# Starts GreenMail, a mail server for tests:  start.sh <work directory> [port] [port of its API]
# It takes mail for every address and only keeps it in memory. The specs read it through the API.
# The first start downloads its jar, pinned by checksum, into the work directory.
# Stop it with: kill "$(cat <work directory>/greenmail.pid)".
set -euo pipefail
work="${1:?usage: start.sh <work directory> [port] [port of its API]}"
port="${2:-3025}"
api="${3:-3080}"
version=2.1.18
sha256=8f019f365616fd530a0ca68460a29bd65df646301f89ac4b762981813f0d1387

# Otherwise the check below could reach another program on the port of the API
for taken in "$port" "$api"; do
    if (exec 3<> "/dev/tcp/127.0.0.1/$taken") 2> /dev/null; then
        echo "Port $taken is in use. Stop the program that has it, or give start.sh other ports" >&2
        exit 1
    fi
done

mkdir -p "$work"
jar="$work/greenmail-standalone-$version.jar"
if [ ! -f "$jar" ]; then
    path=com/icegreen/greenmail-standalone/$version/greenmail-standalone-$version.jar
    # Maven Central can answer 429 to a CI runner, so Google's copy of it comes next
    curl -sSfL --retry 2 -o "$jar" "https://repo.maven.apache.org/maven2/$path" ||
        curl -sSfL --retry 3 -o "$jar" "https://maven-central.storage-download.googleapis.com/maven2/$path"
fi
if ! echo "$sha256  $jar" | sha256sum -c --quiet; then
    echo "Checksum mismatch for $jar" >&2
    rm -f "$jar"
    exit 1
fi

nohup "${JAVA_HOME:+$JAVA_HOME/bin/}java" \
    -Dgreenmail.smtp.hostname=127.0.0.1 -Dgreenmail.smtp.port="$port" \
    -Dgreenmail.api.hostname=127.0.0.1 -Dgreenmail.api.port="$api" \
    -jar "$jar" > "$work/greenmail.log" 2>&1 &
echo $! > "$work/greenmail.pid"

for _ in $(seq 1 60); do
    if ! kill -0 "$(cat "$work/greenmail.pid")" 2> /dev/null; then break; fi
    if curl -s -f -o /dev/null "http://127.0.0.1:$api/api/service/readiness"; then
        echo "GreenMail takes mail on 127.0.0.1:$port, API on http://127.0.0.1:$api (pid $(cat "$work/greenmail.pid"))"
        exit 0
    fi
    sleep 0.5
done
echo "GreenMail did not start:" >&2
cat "$work/greenmail.log" >&2
exit 1
