# Running several instances

How to run uPortal 6.0 on more than one server or container, and add and remove some while people use
it. A test runs the settings for Kubernetes, with fewer resources. Docker Compose was tried by hand. The
settings for Amazon ECS weren't run.

## Shared parts

| Part | Setting |
| --- | --- |
| The database | the same `hibernate.connection.*` on each instance |
| The sessions | Valkey or Redis. Without it, the users of an instance that goes have to sign in again |
| The cache removals | nothing to set. They go through the database |
| `portal.home` | the same files on each instance |

**Cache removals.** The instances send each other their cache removals through two tables of the
database. They don't connect to each other, so the examples open only the HTTP port. A change shows on
the others up to half a second later.

Over JGroups, the option with `org.apereo.portal.cache.cluster.transport=jgroups`, the instances connect
to each other. Open the TCP port 7800 between them and to nothing else, also in the example that you use.
`uPortal.cacheManager.jgroups.tcp.bind_port` changes it. A command-line tool that runs in an instance, such
as `dataImport`, takes the next port, so open 7801 too if you use one. Each instance needs the same key in a keystore,
which uPortal's upgrade guide says how to make. Each instance tells the others its own
address. `uPortal.cacheManager.jgroups.bind_addr` chooses one if it has several, such as
`SITE_LOCAL` for the first private one. An address that is translated on the way doesn't work.

**Sessions.** Set the environment variable `ORG_APEREO_PORTAL_SESSION_STORETYPE=redis`, and the server in
`uPortal.properties`:

```properties
org.apereo.portal.session.redis.host=valkey.example.edu
org.apereo.portal.session.redis.port=6379
```

* uPortal's tests run with Valkey 9.2.2 and Redis 7.2.17. `uPortal-session/README.md` in uPortal has the
  settings for hosted services and the limits.
* Keep a browser on its instance all the same (sticky sessions). The portlets of other web
  applications have their sessions in the memory of that instance. When it goes, the user stays signed
  in, but a form that is half filled in such a portlet is lost.
* Valkey is then needed for every page. Run it with a replica, or use a hosted service.

## The checks

| Address | Use it for |
| --- | --- |
| `/uPortal/health-check/ready` | the load balancer: send users here or not |
| `/uPortal/health-check/live` | the platform: restart this instance or not |

* **Don't restart on `ready`.** It fails while the database is away, and a restart doesn't repair that.
  After a restart of the database, an instance was ready again after about 16 s. Users get errors in
  that time.
* **The first question for `ready` starts a warm-up.** Give it an account, because the first sign-in is
  the slowest request (`org.apereo.portal.warmup.userName` and `.password`).
* **Tomcat opens its port when the portal has started.** Before that, a connection is refused. Allow 5
  minutes, or more on less than one processor.

## Stopping an instance

1. Create the file `uportal-is-stopping` in Tomcat's `temp` directory. `ready` answers 503 from then on.
2. Wait until the load balancer has asked again and sends the users elsewhere.
3. Send SIGTERM. Tomcat closes its port and gives running requests up to 20 s (`docs/faster-setup.md`,
   "Stop").

The examples do the first two steps in a hook. Without them, the load balancer sends requests to a port
that is closed: in the test below 42 of 3,616 requests failed.

## Updating

Stop all instances before you start one with the new build. Instances with different builds must not run
together. Users have no portal from the stop until the first new instance is ready, so choose a quiet
time.

* **Kubernetes:** `strategy: Recreate` in the file does this when you change the image or another
  setting of the instances. Give each build a tag of its own. Otherwise Kubernetes doesn't notice the
  new one, and an instance that starts later can bring it in beside the old ones. After a change of
  the secret, run `kubectl rollout restart deployment/uportal`.
* **ECS:** a service replaces its tasks step by step by default. Suspend its auto scaling, set the desired
  count to 0, and wait until no task runs. Then set the new task definition and the count in one update
  of the service, and resume the auto scaling.
* **Compose:** remove the old containers with
  `docker compose -f docs/scaling/compose.yaml rm --stop --force uportal` before you start the new
  image. The option `--no-recreate` below keeps old containers, so don't use it alone for an update.

## Writable paths

The image runs as user 1000, and also with a read-only root file system if these paths are writable:

| Path in the image | What is written there |
| --- | --- |
| `/tmp` | temporary files of the JVM and the shell |
| `/tomcat/temp` | temporary files, and the stop file |
| `/tomcat/work` | compiled pages |
| `/tomcat/logs` | the logs |
| `/tomcat/webapps/uPortal/WEB-INF/index` | the search index |

`docs/docker-images.md` has the details. `portal.home` can be read-only. The demo image also
writes its database to `.gradle/hsqldb`, from a dump that it only reads.

## Memory

The JVM in the image takes half of the container's memory for the heap, and the portal needs about 700 MB
beside the heap (`docs/docker-images.md`).

| Limit of the container | Heap | |
| --- | --- | --- |
| 1 GB | 512 MB | too small. The container is killed at its start |
| 2 GB | 1 GB | the smallest that works, and the limit in the files for Kubernetes and Compose |
| 4 GB | 2 GB | the limit in the file for ECS |

* **Set a limit for each instance.** Without one, each takes up to half of the machine for its heap, and
  three instances want more than there is.
* **2 GB leaves little room.** An instance used 1.76 GB of it after some minutes with 12 people. A
  container that goes over its limit is killed. In production, start with 3 or 4 GB and watch what it uses.
* A bigger limit gives a bigger heap without another setting. `-Xmx` in `CATALINA_OPTS` takes precedence
  over it.
* When the heap is nearly full, the JVM spends its processors on cleaning up. Pages get slow, and so do the
  answers of `ready` and `live`. The examples wait 5 s for an answer. If instances leave the load balancer or
  are restarted under load, look at the garbage collection before you raise that time. This wasn't
  tested.
* Ask for as much memory as the limit (`requests` in Kubernetes). A JVM doesn't give much back.

## Kubernetes

[scaling/kubernetes.yaml](scaling/kubernetes.yaml) has everything but the database and Valkey: the
deployment with its probes, a service with sticky sessions for Traefik, a network policy for the HTTP
port, a disruption budget and an autoscaler. Before you apply it:

1. Build your image with `./gradlew dockerBuildImageWeb`, push it, and put its name into the file.
2. `kubectl create secret generic uportal-settings --from-file=<your portal.home>`
3. Another ingress controller than Traefik has its own setting for sticky sessions.

* The instances run as a user without rights, with a read-only root file system.
* The numbers for processors, memory and the autoscaler are a start. The test ran with less, and
  without the autoscaler.
* There is no limit for processors, because a start uses all that it gets. A limit of 1 makes a start
  take 100 s in place of 32 s.
* New nodes have to pull the image first. It has about 1.1 GB with all bundled portlets. Leave out
  the ones that you don't use.

## Amazon ECS and Fargate

[scaling/ecs-task-definition.json](scaling/ecs-task-definition.json) is a task definition. It is written
from the documentation of AWS and **wasn't run**. Try it before you rely on it. The service needs:

| Setting | Value |
| --- | --- |
| Network mode | `awsvpc`, so that each task has an address of its own |
| Security group of the tasks | 8080 from the load balancer |
| Health check of the target group | `/uPortal/health-check/ready`, every 10 s, 3 failures |
| `stickiness.enabled` of the target group | `true`, type `lb_cookie` |
| `deregistration_delay.timeout_seconds` | 30. The default is 300, and a scale-in then takes 5 minutes |
| `healthCheckGracePeriodSeconds` of the service | 300 |

* ECS takes a task out of the target group before it stops it. So the stop file isn't needed.
* The check of the container is `live`, because ECS replaces a task whose container check fails.
  Test what your service does when the target group's check fails for a while, as when the database is
  away.
* The container has a limit for memory of its own (`memory`), because the size of the heap follows from
  it.
* The example mounts `portal.home` from EFS, because the portlets read their settings from files.

## Docker Compose

[scaling/compose.yaml](scaling/compose.yaml) runs the instances, Traefik, PostgreSQL and Valkey on one
machine, to try things out:

```bash
docker compose -f docs/scaling/compose.yaml up -d --scale uportal=3 --no-recreate
```

It needs Docker Compose 2.30 for the hook before the stop, and Traefik 3.6 with Docker 29.

## Database connections

Each instance has its own pools. Before you raise the number of instances, make sure that the database
allows their connections:

> `max_connections` ≥ (most instances) × (connections of one instance at its peak) × 1.5

**These numbers are from before a change that lowers them.** A page of uPortal 6.0 now gives its
connection back between reads, and the measurements here weren't repeated with it.
`docs/connection-budget.md` has newer ones for one instance. Measure your own peak.

| Measured on PostgreSQL 18, before that change | Connections at most |
| --- | ---: |
| 1 instance, nobody uses it | about 25 |
| 1 instance, 12 people | 26 and 48 |
| 3 instances, the same 12 people | 64 and 82 |
| 1 instance, 16 people without a pause between pages (`docs/connection-budget.md`) | 127 |

* More instances need more connections for the same people. Before that change it was 17 to 19 for each
  one.
* With the default pools, one instance may open over 300. Set a limit that the database allows for all
  instances, such as `tomcat.jdbc.pool.PortalDb.maxActive=60` in
  `global.properties`. Before that change, 60 was enough for the 16 people
  above, and 50 wasn't.
* With 6 instances at 60 connections, `PortalDb` alone can take 360. A pooler such as
  PgBouncer helps from there on. It wasn't tested.
* Let the autoscaler stop at the number that the database allows. Beyond that, another instance makes
  the portal slower.

## The numbers

On 4 processors, with Java 21 and `-Xmx512m`. Time until an instance is ready, and the first
requests of its users, without the warm-up and with it:

| Processors | Ready after | First guest page | First sign-in |
| --- | --- | --- | --- |
| 4 | 25 s, 32 s | 2.4 s, 0.1 s | 1.7 s, 0.6 s |
| 2 | 43 s, 54 s | 3.7 s, 0.1 s | 3.2 s, 0.7 s |
| 1 | 85 s, 103 s | 7.4 s, 0.2 s | 7.3 s, 1.0 s |

So an instance helps after half a minute to two minutes. Let the autoscaler react early, at 70 % of the
processors, and start more instances before a known peak, such as the first day of a term.

**Java 25 with an AOT cache** made a start 2 to 8 s shorter, about 8 %. The images come without it,
because the build would need a database and a complete start of the portal. The cache adds about
200 MB to the image, and 58 MB to its download. It has to be made again for each JDK and each set of jars.

To make one for your own image, start the portal with `-XX:AOTCacheOutput=<file>` on Java 25, sign in and
stop it. Then start it with `-XX:AOTCache=<file>`. The JVM ignores a cache from another JDK build or for
other options, such as another `--add-opens`. It prints an error, and starts a little slower than without
one. Don't use a CDS archive (`-XX:ArchiveClassesAtExit`) on Java 21. With one,
most starts of the portal crashed.

### The test

`tests/scaling/scale.sh` runs the file for Kubernetes on a k3s in Docker, with sessions in Valkey. 12
people sign in, browse and sign out while it goes from 1 instance to 3 and back to 1. No request may
fail. Then they leave, and the test updates 2 instances: both have to stop before a new one starts, and
the portal has to answer again.

| Run | Requests | Failed | First sign-in on the new instances |
| --- | ---: | ---: | --- |
| With all of the file | 5,792 | 0 | 0.8 s, 0.9 s |
| The same on a CI runner | 6,572 | 0 | 2.2 s, 3.8 s |
| Without the warm-up | 4,976 | 0 | 8.2 s, 8.7 s |
| Without the hook before the stop | 3,616 | 42 | 1.0 s, 0.8 s |

The table is from before the test did the update this way. In all of its runs but the last, the test also
replaced one instance while people browsed.

The test sets the number of instances itself. The autoscaler's rules were checked by Kubernetes for
their form only.
