# Continuous integration

This page is for anybody who sends a change to uPortal-start. It says what each GitHub Actions
workflow checks, which one your change needs, and how to add a job. [Reading a failed CI
job](ci-logs.md) helps when one fails.

## The workflows

| Workflow | What it checks | Starts |
| --- | --- | --- |
| `CI` (`CI.yml`) | The build with all overlays and the tests of `buildSrc`, then the install of Tomcat, its start and stop, `dataInit` and a new skin, on Linux and Windows. The Playwright suite against the released uPortal in `gradle.properties.example`. The lint of the tests, the commit messages and the prose of some docs. | Pull requests, `master`, by hand |
| `Integration` (`integration.yml`) | uPortal built from source, with the jobs in the next table | `master`, every night, by hand |
| `G-index` (`g-index.yml`) | The statements and indexes of a portal with the data of a large campus ([G-index](../g-index.md)) | `master`, every night, by hand |
| `Migration equivalence` (`migration-equivalence.yml`) | uPortal 6.0 reads back the data that 5.17 wrote ([migration equivalence](../migration-equivalence.md)), and an export keeps its data ([export and import](../export-import-round-trip.md)) | `master`, every night, by hand |
| `HTTP replay` (`replay.yml`) | Whether each answer to a recorded request is that of 5.17, or a registered new one ([HTTP replay](../http-replay.md)) | `master`, by hand |
| `Docker images` (`docker-images.yml`) | The images build on amd64 and arm64, a user can sign in, and an import and an export work. A scan checks the base layers. A database loaded [from a dump](../faster-setup.md) is the same as a new one, and [several instances](../several-instances.md) start and stop under load. | A change on `master` to a file that the images are built with, every night, by hand |
| `Publish demo image` (`publish-demo-image.yml`) | The demo image builds and works on amd64 and arm64. Only the tag of a release sends it to Docker Hub ([the steps](publish-demo-image.md)). | The tag of a release, a change on `master` to a file that makes or checks the image, by hand |
| `Workflow lint` (`workflow-lint.yml`) | zizmor and actionlint on the workflows, and the tests of `.github/scripts` | Pull requests and pushes to `master` that change `.github`, by hand |

`master` stands for a push to `master`. Pushes to other branches don't start a workflow. GitHub runs the
nightly schedule, and offers a run by hand, only for a workflow file that is on the default branch.

## Merging uPortal 6.0

* **Merge uPortal before uPortal-start.** The workflows on uPortal-start's `master` build uPortal's `master`.
  Before the merge there, that is uPortal 5.17, and the jobs for 6.0 fail.
* **The pull request of uPortal-start shows only `CI`, without its Playwright job, and `Workflow lint`.**
  `Integration`, `G-index`, `Migration equivalence`, `HTTP replay` and `Docker images` don't run for a pull
  request. GitHub can't start them by hand either before their files are on `master`. A fork that has
  them on its default branch can run them on the branch of the pull request.
* **After both merges,** look at the first runs on `master`, and start the nightly sets by hand once.

## The Playwright suite and Integration

No workflow of its own checks the databases. The `DB harness` jobs of `Integration` compare a new 6.0
database with the recorded schema, ID generators and row counts ([the harness](../db-upgrade-harness.md)),
and its `G-migrate` jobs create a 5.17.9 database on the older servers and copy it. Neither runs for a
pull request. There, `CI` runs `dataInit` on HSQLDB.

The Playwright suite is written for uPortal 6.0. While `uPortalVersion` in `gradle.properties.example` is
older, `CI` skips its Playwright job, and the job `Check the released uPortal` prints a notice that says so
(`run-e2e.sh`). The job starts by itself with the first 6.0 there. Until then, run `Integration` for the
suite.

`Integration` has these jobs. Those marked "(nightly)" run in the nightly set only.

| Job | What it tests |
| --- | --- |
| Playwright: hsqldb | The whole suite with local login, then the specs for tenants and for mail |
| Playwright: hsqldb, CAS | Sign-in through [CAS and Shibboleth](../authentication.md), also while CAS fails, and [sessions in Valkey](../redis-sessions.md) |
| Playwright: *vendor* | The whole suite on PostgreSQL 18 and MariaDB 12.3, nightly on MySQL 9.7 too |
| DB harness: *vendor* | A fresh database on each runtime database, and the API specs on it |
| G-migrate: *source* to *target* | [The copy](../db-upgrade-harness.md#copy-migration-dbmigrate) of a 5.17 database into a 6.0 one |
| SmartLDAP groups | Groups from an OpenLDAP server, nightly also with changes while the portal runs |
| Cluster | [Two nodes](../cluster-tests.md), nightly with each seeded fault |
| Query budgets | [The number of SQL statements](../query-budgets.md) of the main requests |
| Directory and CAS, Grouper, Shibboleth, Sessions in Valkey and Redis (nightly) | The specs that need these servers |
| Browsers, Load baseline (nightly) | [Firefox, WebKit, a phone, accessibility and screenshots](../browser-a11y-tests.md), and [response times](../load-tests.md) |

## Which one your change needs

| You change | Run |
| --- | --- |
| A spec or a helper in `tests/` | `npm run lint`, and the spec on your own portal |
| An overlay, `overlays/build.gradle` or `buildSrc` | `CI`, then `Integration` |
| `data/` | `Integration`, `Migration equivalence` and `HTTP replay`, because each compares the rows or pages of a new database |
| uPortal's entities, SQL or Hibernate | `Integration`, `G-index` and `Migration equivalence` |
| URLs, security, Spring or Tomcat | `HTTP replay` and `Integration` |
| uPortal's caches, sessions or scheduled jobs | `Integration` with `nightly` |
| `docker/`, `etc/docker`, or how Tomcat is installed | `Docker images` |
| `.github/` | `.github/scripts/check-workflows.sh` |

To start a workflow on your branch, use its "Run workflow" button on GitHub or `gh`:

```bash
gh workflow run integration.yml --ref my-branch
gh workflow run integration.yml --ref my-branch -f nightly=true
gh workflow run g-index.yml --ref my-branch -f uportal-ref=my-uportal-branch   # another uPortal
```

`CI`, `Integration`, `G-index` and `Migration equivalence` take `nightly`. The workflows that build
uPortal also take `uportal-repository` and `uportal-ref`, a branch, a tag or a commit. `G-index`
takes `scale`, and `HTTP replay` takes `record`, which makes a new recording.

### On your own machine

The slow jobs take hours of runner time. Run the part that your change touches first. This is the job
`Playwright: hsqldb`, with a JDK 21 in `JAVA_HOME` and the
Node.js of `.node-version` ([how to get it](../../README.md#prerequisites)):

```bash
cp gradle.properties.example gradle.properties   # set uPortalVersion to your uPortal build
./gradlew portalInit && ./gradlew tomcatStart
until curl -s -f -o /dev/null http://localhost:8080/uPortal/; do sleep 2; done
.github/scripts/wait-for-portlets.sh             # until every portlet has registered
npm ci && npx playwright install --with-deps chromium
npx playwright test --config=tests/uportal-pw.config.ts tests/ux/smoke   # one folder, or leave it out
```

For a local uPortal, run `./gradlew install` there and set `uPortalVersion` to its `-SNAPSHOT`. The
database jobs need Docker, and start each database from the pinned image in `tests/db/vendors`:

```bash
tests/db/harness.sh postgres-18                  # dataInit, snapshot, compare with the baseline
tests/db/harness.sh --portal postgres-18         # and the API specs
tests/db/harness.sh --full-suite postgres-18     # and the whole Playwright suite
```

## Failures

Open the run's summary first. Most jobs write a table or a report there, and the scripts add an
annotation with the cause. [Reading a failed CI job](ci-logs.md) has the lines to look for. The jobs
upload their logs, the Playwright report and Tomcat's logs as artifacts.

* **A test passed on its retry.** The run fails all the same. The test or the portal has a race. See
  [Writing browser and API tests](../browser-tests.md).
* **`429 Too Many Requests` from Maven Central.** It doesn't come from your change. Wait and start
  the job again.

## The build of uPortal

`Integration`, `G-index`, `Migration equivalence`, `HTTP replay` and `Docker images` build uPortal
in their job `Build uPortal`. `.github/scripts/choose-uportal.sh` takes the `uportal-ref` of a
manual run, else uPortal's branch with the name of this branch, else `master`. The
summary, a notice and the last lines of the job's log give the repository, the ref and the commit.

The job uploads its build as the artifact `uportal-m2-<commit>`. Before it builds,
`find-uportal-build.sh` looks for that artifact from an earlier push, manual or nightly run of this
repository, never of a fork. The job checks the commit in `uportal-build.txt` and then skips the build.
The other workflows of a push wait up to 6 minutes for the build of `Integration`.

## Adding a job

Add it to `integration.yml` when it needs uPortal from source, and make it a nightly job when it
takes long or needs another server. Copy a job that is close to yours, such as `grouper` for a
nightly one with a server of its own. Then check these points:

* The job has `timeout-minutes` and the least permissions that it works with.
* Actions and container images are pinned by commit or digest, with the version in a comment. `checkout`
  has `persist-credentials: false`.
* It downloads uPortal by the name `needs.uportal.outputs.artifact`. `check-uportal-downloads.py` fails
  on any other name, because the job could then test an old build.
* The logic is in a script that also runs on a developer's machine. The workflow only calls it.
* It waits for the portal with `wait-for-portlets.sh` before the first test.
* It uploads its logs with `if: always()`, and prints `tomcat-log-summary.sh` when it fails.
* It runs `thread-dumps.sh` with `if: cancelled()` before that upload, and before a step that stops a
  server. A job that runs into its `timeout-minutes` counts as canceled, and its logs then include a
  thread dump of each JVM.
* The script prints the time of each of its phases, as [ci-logs](ci-logs.md#time-per-phase) describes.
* A step that must fail, such as one with a seeded fault, checks the reason too. A crash must not
  pass for the expected failure.

A script in `.github/scripts` gets a test `<name>.test.sh` beside it. `check-workflows.sh` finds the
tests by their names. Without an argument it also runs actionlint. Install the version that
`workflow-lint.yml` pins, because another version can have other findings.

## Sets of jobs

Each run of `Integration`, `G-index` and `Migration equivalence` has one of these sets:

| Set | When | `Integration` | `G-index` | `Migration equivalence` |
| --- | --- | --- | --- | --- |
| push | A push to `master`, and a manual run | All jobs that aren't nightly, with six pairs of databases to copy | PostgreSQL 18, then the seeded faults | Three copies |
| nightly | The schedule, or `nightly` | All jobs, with 36 pairs | PostgreSQL 18 and MariaDB 12.3 with more data, and the sign-in at full size | A copy from and into every vendor |

`CI` has a nightly set too, for a manual run only. It adds Zulu and Corretto on Linux, and macOS.

A push doesn't start the jobs of `Docker images` for dumps and for several instances.

## Cancelled runs

When a pull request gets a newer push, the run of the older one stops. All other runs go on. GitHub keeps
one waiting run for each group, though, and a newer one replaces it. A push to `master` can stay without
a run of its own for that reason.

## Gradle's cache

`setup-gradle` saves a cache only on the default branch, and other branches and pull requests read it.
GitHub never replaces a cache entry, so one job for each operating system and architecture saves it. On
Linux that is `Playwright: postgres-18` of `Integration` for x64, and the arm64 job of `Docker images` for
arm64. On Windows and macOS it is the build of `CI`. A failed job saves nothing. Every other job has
`cache-read-only: true`, or `cache-disabled: true` where it builds uPortal. A new job needs one of them.
