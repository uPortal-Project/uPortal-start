# Faster setup in containers and CI

What takes the time when a portal is set up and started, the settings that shorten it, and what a stop
does to running requests. The
times are from uPortal 6.0 on PostgreSQL 18, with all bundled portlets. Measure your own: slower
processors change them more than anything else.

| Step | 4 processors | 2 processors |
| --- | --- | --- |
| `dataInit` on a deployed checkout | 41 s | not measured |
| Tomcat's start to the first page for a guest | 29 s | 48 s |

The processors are the limit in both. The database server ran the statements of a `dataInit` in
less than 1 s. More memory at the start and more deploy threads in `server.xml` didn't help.

## What you can set

* **Load a dump in place of `dataInit`.** `etc/db/dump.sh` does that, see below.
* **Deploy when you build the image.** The web image of `docker/Dockerfile` holds the deployed
  Tomcat, so its containers start without Gradle.
* **Leave out the portlets that you don't use.** Take their `include` lines out of
  `settings.gradle`. With uPortal and resource-server alone, the first page came after 19 s in
  place of 29 s.
* **Turn off the second JIT compiler in test portals.** With
  `CATALINA_OPTS=-XX:TieredStopAtLevel=1` in the environment, the first page came after 36 s in
  place of 48 s on 2 processors, and after 25 s in place of 29 s on 4. The first sign-in after it
  took longer, 4 to 5 s in place of 2 to 3 s. Don't set it in production, where the portal runs long
  enough to need that compiler's faster code.
* **Turn off the cluster's cache messages on a single server.** Set
  `org.apereo.portal.cache.cluster.enabled=false` in `uPortal.properties`. With the
  transport `jgroups` it made the start of the import tool about 1 s shorter. The start of Tomcat
  wasn't measured with it. Never set it on a server that shares its database with another.

## Load a dump in place of `dataInit`

`etc/db/dump.sh init` fills a new, empty database. The first time it runs `dataInit` and saves a dump in
`db-dumps/`. From then on it loads that dump.

```bash
etc/db/dump.sh init hsqldb                  # the embedded database of this checkout
etc/db/dump.sh init postgresql my-postgres  # a new container of the postgres image
etc/db/dump.sh init sqlserver my-sqlserver -- -PdbVendor=sqlserver-2025 dbWait dbSetup
```

**Both `init` and `load` replace what is in the database**, as `dataInit` does. For `hsqldb` they delete
`.gradle/hsqldb`.

What follows `--` goes to Gradle when it has to run `dataInit`. Deploy with the settings of that
database first (`tomcatInstall tomcatDeploy`).

| Database | `dataInit` | The dump | Its size |
| --- | --- | --- | --- |
| PostgreSQL 18 | 44 s | 1 s | 255 KB |
| MariaDB 12.3 | 44 s | less than 1 s | 59 KB |
| MySQL 9.7 | 48 s | 1 s | 59 KB |
| Oracle 23 | 61 s | 20 s | 4.8 MB |
| HSQLDB | 47 s | 1 s | 44 KB |
| SQL Server 2025, in CI | 69 s | 6 s, with the start of the database | 1.0 MB |

`tests/db/dump-check.sh` compares the tables, rows and generators of both ways.

**A dump of other data isn't loaded.** The name of a dump has a checksum of what decides the result of
`dataInit`: `data/` and the directories that `build.properties` names, the overlays, `gradle.properties`,
the build's tasks, uPortal's jars, the settings in `portal.home` without the database connection, the
arguments after `--`, and the content of the database's image. After a change to one of them, the dump
doesn't fit. `init` then says so and runs `dataInit`, and `load` ends with status 3. The checksum doesn't see
settings outside the checkout, in Gradle's home directory or `GRADLE_OPTS`. Delete `db-dumps/` after you
change one of those that `dataInit` uses.

**In CI**, keep `db-dumps/` between the jobs or the runs. An old one does no
harm, because its name doesn't fit. **In the demo image**, the dump comes along if you make it before you
build:

```bash
./gradlew portalInit
etc/db/dump.sh init hsqldb
./gradlew dockerBuildImages
```

A container of that image was ready after 33 s on 4 processors, and after 211 s without a dump. It doesn't run Gradle, and it
doesn't download anything. If you mount other data into it, it runs `dataInit` as before.

Use a dump for demos and tests only. A production database is filled once, and it is migrated after
that.

## Stop

When Tomcat gets SIGTERM, it closes its port at once, so new connections are refused. Running requests
have up to 20 s to finish. Then the portal stops, which takes about 2 to 5 s more.
`gracefulStopAwaitMillis` on the `Service` in `etc/tomcat/conf/server.xml` sets the 20 s. It works only
with `bindOnInit="false"` on the `Connector`, so set that on a connector that you add.

**Take the server out of the load balancer first,** and send SIGTERM when the balancer has stopped using
it. An HTTP/1.1 connection that the balancer keeps open can still bring one more request. Tomcat answers
it and closes the connection. An AJP connection isn't closed: it brings requests during the whole 20 s,
so the stop always takes that long while a proxy uses it. A request that still runs about 2 s after the 20 s is cut.

**Allow at least 30 s before the process is killed.** After a kill, running requests get no answer.

| Where | Setting | Default |
| --- | --- | --- |
| Kubernetes | `terminationGracePeriodSeconds` | 30 |
| Amazon ECS and Fargate | `stopTimeout` of the container | 30 |
| Docker | `docker stop -t 30` | 10, too short |
| Docker Compose | `stop_grace_period: 30s` | 10, too short |
| systemd | `TimeoutStopSec` | 90 |

* A connection that is open and idle counts as running. Tomcat closes it 20 s after its last request.
  So a stop behind a load balancer, or with the portal open in a browser, can take the whole 20 s.
  Without open connections it takes about 2 s. A shorter `keepAliveTimeout` makes the stop shorter, but
  behind a load balancer it makes requests fail.
* A load balancer can send a server requests for a moment after SIGTERM. Tell it first:
  `docs/several-instances.md`, "Stopping an instance".
* A user who isn't signed in on the other servers has to sign in again, unless the sessions are in
  Redis.
* `./gradlew tomcatStop` waits until Tomcat has ended. It fails if Tomcat still runs 40 s after its wait
  for requests, so after 60 s with our `server.xml`. If Tomcat is still starting, the task stops it when
  it has started, and fails if that takes more than 3 minutes.
* Tomcat opens its port only when every webapp has started. Until then a connection is refused, and
  before it waited. If another process has the port, `catalina.out` says so only then.
* If you run Tomcat with `jsvc` on a port below 1024, take `bindOnInit="false"` out, because Tomcat then
  opens the port after `jsvc` has dropped its rights. The stop then takes new requests while it waits.

## What doesn't help

* **Bigger batches in the import.** All statements of `dataInit` together take less than 1 s.
* **An import of one type in parallel.** It could save little, because uPortal's import was 7 s of a
  `dataInit` of 74 s. The fixed order also gives the same data the same ids on every server.
* **The `dataInit` of the portlets in parallel.** The tasks deadlock on SQL Server (MOD-I107).
* **Hibernate or other beans that start in the background.** The processors are busy already.
* **Tomcat's `archiveIndexStrategy`, `-Xms` or `-XX:MetaspaceSize`.** The
  difference was within the noise.

## The jars that Tomcat doesn't scan

At its start, Tomcat reads every class in the jars of a webapp, to look for servlet annotations and
initializers. `etc/tomcat/conf/catalina.properties` names the libraries that have none, in
`tomcat.util.scan.StandardJarScanFilter.jarsToSkip`. Your own jars are not on the list and work as
before.

`jarScanCheck` fails when one of the jars on the list has something that Tomcat needs, such as a tag
library. `check`, `tomcatDeploy` and `deployPortletApp` run it. Add the jar that the message names to
`jarsToScan`, further down in the same file, and run `./gradlew tomcatConfig`, which copies the file
into the installed Tomcat. The check reads that copy too, and says so when it is the one that is
wrong.

The check knows what Tomcat looks for: servlet annotations, web fragments, tag libraries, pages in
`META-INF/resources`, and the classes that a `ServletContainerInitializer` asks for with
`@HandlesTypes`. It reads the initializers of the webapp's jars and of the installed Tomcat, so it also
finds the classes for Spring, WebSocket, Jersey or an initializer of your own. As Tomcat does, it
follows the supertypes of a class through all jars.

It can't tell in a few cases:

* A supertype is only in Tomcat's `lib` or `shared/lib`, and no Tomcat is installed yet. `tomcatDeploy`
  runs after `tomcatInstall`, so the check knows it then.
* A jar has other supertypes for a newer Java, in `META-INF/versions`. The check follows the ones for
  the oldest.
* Your code adds an initializer itself and doesn't name it in `META-INF/services`.
* A class file has a kind of constant that the check doesn't know. No Java version up to 25 has one.

### When you upgrade

A deploy that worked before can fail in `jarScanCheck`. Tomcat's own list, at the top of the same
property, is checked too, so the check can find a jar that Tomcat always skipped. Add the jar to
`jarsToScan` in that case as well. Its tag library or fragment then takes effect, maybe for the first
time.

If you have your own `catalina.properties`, take the new names over. Without them the portal works and
starts as slowly as before.
