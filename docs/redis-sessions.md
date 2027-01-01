# Tests with sessions in Redis or Valkey

uPortal can keep its sessions in Redis or Valkey (`uPortal-session` in uPortal, whose README has the
settings). `tests/redis/run.sh` starts the server in a container, configures the portal for it and
runs the specs:

```console
$ ./gradlew portalInit
$ tests/redis/run.sh valkey           # every part
$ tests/redis/run.sh redis core       # one part
```

It needs Docker, and Tomcat must be down. Afterwards Tomcat is down again, and the portal keeps its
sessions in memory again. `tests/redis/servers.properties` has the two images.

Both servers have the BSD 3-clause license. The tests only pull the images, and nothing that uPortal
releases contains them. The tests stay on Redis 7.2, the last version that has it.
"Redis" below stands for either server.

## In the CI

| Where | What | Time |
| --- | --- | --- |
| Every run of `Integration`: the job "Playwright: hsqldb, CAS" | `core` with Valkey, with CAS and the portal's own sign-in | About 2 minutes |
| Nightly: the job "Sessions in redis: hsqldb" | Every part with Redis | About 30 minutes, 6 of them for the setup |
| Nightly: the job "Sessions in valkey: hsqldb" | Every part with Valkey | the same |

The times are estimates from local runs of 2 and 22 minutes.

## What is covered

| Part | What it shows |
| --- | --- |
| `core` | A sign-in starts a session in Redis, and the sign-out ends it. A portlet's settings, new tabs and a guest's language are there on the next page, also when requests overlap. A session ends after its time limit, and one without a limit stays. With `AUTH_MODE=cas` and CAS running, the sign-in goes through CAS. |
| `nightly` | The login form works in each new session. A request starts the time limit again. When a session ends, the portal drops the pages that it kept for it. |
| `specs` | The specs of the suite that depend on the session: the API, sign-in, everyday use, and portlets. |
| `restart` | People are still signed in after the portal restarts. The colors of the skin are still on the page. |
| `outage` | See below. |
| `tls` | The tests of `core` again, with a server that takes only TLS and asks for a certificate, and with a user of its ACL. `tests/redis/certificates.sh` makes the certificates. |
| `nodes` | A second portal shares the database and Redis with the first. Somebody who signed in on the first goes on with the second and can sign out there. |
| `cas` | The CAS specs of the suite (`cas-sign-in.spec.ts`). The attributes that CAS sent at the sign-in are there on every page. The sign-out ends the session in Redis. |

### When Redis goes away

Until Redis is back, everybody gets an error page with status 500, guests too. With
`org.apereo.portal.session.redis.timeout=2000`, as in these tests, a signed-in user gets it after
about 2 seconds. When Redis is back, the portal connects again by itself:

- If Redis kept its data, people are still signed in. In the test, Redis stops in the regular way and
  writes its data to disk. A crash can lose the latest changes, and no test covers that.
- If the data is gone, people are guests and can sign in again.

Within 30 seconds the portal also hears of ended sessions again.

## What isn't covered

- Redis as a cluster or with Sentinel, and hosted services. The unit tests of
  `uPortal-session` check these settings without a server.
- A server that refuses the command `CONFIG`.
- The sessions of portlets from other web applications. They stay in the memory of each Tomcat, so a
  load balancer has to send a user to the same portal.
- Layout changes that overlap, such as from two tabs of a browser. The README of `uPortal-session` says
  that only one of them is kept.
- Many users at once.

## Another spec with Redis

Set `SESSION_STORE=redis` for a portal that you configured yourself, because the session cookie is
`SESSION` there. Specs that read it use `config.sessionCookie`:

```console
$ tests/redis/configure.sh .gradle/tomcat        # expects Redis on port 6399
$ ./gradlew tomcatStart
$ SESSION_STORE=redis npx playwright test --config=tests/uportal-pw.config.ts tests/ux/portlets
$ ./gradlew tomcatStop
$ tests/redis/configure.sh .gradle/tomcat off
```

The two "External Application Scoped Attribute Test" of `pluto-testsuite.spec.ts` fail with Redis.
They need a session that two web applications share.
