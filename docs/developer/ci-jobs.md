# Which CI jobs run

This page lists what each uPortal-start workflow runs for each kind of push. The rules for
workstream branches (`<type>/<topic>`, such as `fix/layout-save-lock`) are prototype only (MOD-D30,
MOD-D55, MOD-I306) and go before upstreaming. A push to a workstream branch runs `CI` and
`Workflow lint` only. The slow workflows (`Integration`, `G-index`, `Migration equivalence`,
`HTTP replay` and, for some files, `Docker images`) run on a push to a staging branch (`staging/landing-<n>`) or the integration branch
(`feat/uportal-6`), and on a workstream branch only when started by hand: the staging branch of a
landing is the proof (MOD-D64, which supersedes MOD-D60 for topic pushes). So a topic push no
longer runs the query budgets or builds uPortal on its own JDK (Java 25) in uPortal-start; both
come with a manual `Integration` run or the staging branch. SQL Server 2025 never ran on a topic
push here. A staging branch counts as the integration branch. A manual run on a
workstream branch runs the workstream set of `Integration` (or, with the input `full` ticked, the
set of the integration branch) and of `Migration equivalence`, and the integration branch's set of
the others. The nightly run is the schedule or a manual run with
`nightly` ticked. `CI` has no schedule. Its nightly set runs only from a manual run.

| Workflow | Push to a workstream branch | Manual run on a workstream branch | Integration branch, staging branch | Nightly |
| --- | --- | --- | --- | --- |
| `CI` | Linux with Temurin, one cell | Linux and Windows with Temurin | Linux and Windows with Temurin | Those, plus Linux with Zulu and Corretto, and macOS with Temurin |
| `Integration` | Doesn't run | The uPortal build, Playwright on HSQLDB (local login, and the auth specs with CAS and with sessions in Valkey), the harness and Playwright on PostgreSQL 18, the two-node cluster, the query budgets, one G-migrate pair | Everything on the left, the harness on every 6.0 database, Playwright on MariaDB 12.3, the small G-migrate set | Also MySQL 9.7, the specs of sessions in Valkey and in Redis (`redis-sessions.md`), and the wide G-migrate set, at most 6 pairs at once |
| `G-index` | Doesn't run | PostgreSQL 18 at scale 0.01, then the seeded faults | The same | PostgreSQL 18 and MariaDB 12.3 at scale 0.05 |
| `Migration equivalence` | Doesn't run | One copy, and the export and import | Three copies, and the export and import | A copy from and into every vendor, and the export and import |
| `HTTP replay` | Doesn't run | The replay against 5.17 | Every push | Not scheduled |
| `Publish demo image` | Doesn't run | Builds and checks the demo image on amd64 and arm64, and pushes it to a registry inside the job | The same, when the push changes a file of the demo image | Not scheduled |
| `Docker images` | Doesn't run | Builds the three images and checks them, on amd64 and arm64, and scans their base layers | The same, when the push changes a file that the images are built with (the `paths` of the workflow) | The same |

The `CI` workflow's `commits`, `prose` and `lint` jobs run on every push. `lint` runs
`npm run lint`: tsc, type coverage and ESLint over the tests.

## Starting a slow workflow by hand

When your change needs a slow workflow before the landing (the agent guide's table of checks says
which), start it on your branch with the REST API:

```bash
gh api -X POST repos/ChristianMurphy/uPortal-start/actions/workflows/integration.yml/dispatches \
  -f ref=fix/my-topic
# the others: g-index.yml, migration-equivalence.yml, replay.yml, docker-images.yml; add -f 'inputs[uportal-ref]=<ref>'
# to build another uPortal than the branch of the same name
gh api -X POST repos/ChristianMurphy/uPortal-start/actions/workflows/integration.yml/dispatches \
  -f ref=fix/my-topic -f 'inputs[full]=true'   # the integration branch's set, not the workstream set
```

The run builds the uPortal branch of the same name, else the integration branch, as a push run
does. A newer push to the branch doesn't cancel a manual run.

## Cancelled runs

Each workflow has one concurrency group per branch and event. A newer push to a workstream branch
or a staging branch cancels the older push run of that branch, whose tree is out of date (this
reverses MOD-I500 for staging branches). A running run on the integration branch is never
cancelled. A push doesn't cancel a manual or scheduled run, which has a group of its own. Each group has at most one running and one waiting
run, and a newer waiting run replaces the older one. `branches.test.sh` checks the cancel rule
and the group in every workflow.

## Branch names

`.github/scripts/branches.sh` holds the names, and the workflows and scripts ask it which kind a
branch is. uPortal has the same file. Its table test, `branches.test.sh`, also checks the push
triggers of the workflows against it.

| Kind | Name | Name before 2026-11-10 |
| --- | --- | --- |
| Integration | `feat/uportal-6` | `ccr-43ba0785-hzlrj5` |
| Staging | `staging/landing-<n>` | `ccr-43ba0785-hzlrj5-landing-<n>` |
| Topic (workstream) | `<type>/<topic>`, with `<type>` one of `feat`, `fix`, `ci`, `docs`, `test`, `build`, `refactor`, `chore` and `perf` | `ccr-43ba0785-hzlrj5-<topic>` |

`feat/uportal-6` alone is the integration branch, so `feat/uportal-6-x` is a topic branch. A
branch such as `staging/other` or `style/x` doesn't start any run. The old names are accepted
until the owner deletes those branches.

## Staging branches and the staging check

The coordinator pushes a landing to `staging/landing-<n>` in uPortal and then in
uPortal-start, before it reaches the integration branch. The runs there build the uPortal branch
of the same name and run the jobs of the integration branch.

`CI`, `Integration`, `G-index`, `Migration equivalence` and `HTTP replay` start with the
`Staging check` job, which runs `.github/scripts/staged.sh check`. On a push to the integration
branch, a staging branch or a topic branch it looks for an earlier pass of the workflow's slow jobs
on the same files. The slow jobs are the platform cells of `CI`, and in
the other workflows the uPortal build and every job after it. When they passed, they are skipped,
and the job's notice annotation gives the run that passed. On any other branch or event the job
doesn't look anything up.

The last job of such a run, `Record the pass for this tree`, uploads the marker that the check
looks for. It runs when every slow job passed. The marker is an artifact named
`staged-<workflow>-<key>`, kept for 30 days. The key is the SHA-256 of `git ls-tree -r` of the
commit, without the Markdown files under `docs/developer/modernization` and
`.claude/modernization`. In the workflows that build uPortal, the key also covers the uPortal
commit that `choose-uportal.sh` chose, with the same files left out. A marker counts when a push
run of the same workflow file uploaded it, in this repository, on the integration branch or a
staging branch. A push to a topic branch also counts the markers of its own branch: a topic push
runs the light set, and the light set already passed there for this tree. The integration and
staging branches don't count a topic's marker, and one topic doesn't count another topic's.

The slow jobs run when the lookup fails: GitHub doesn't answer, the files can't be listed, or
no uPortal commit was chosen. The marker isn't written when the build job chose another uPortal
commit than the check did, which happens when uPortal's branch moves between the two jobs.
`.github/scripts/staged.test.sh` checks the key and the lookup with a table of examples. The
design and its limits are in uPortal's `docs/developer/modernization/notes/ci-prelanding.md`.

## Which uPortal a run tests

The workflows that build uPortal from source (`Integration`, `G-index`, `Migration equivalence` and
`HTTP replay`) run `.github/scripts/choose-uportal.sh`. It takes the `uportal-ref` of a manual run,
else uPortal's branch with the name of this branch, else uPortal's integration branch
(`feat/uportal-6`, or `ccr-43ba0785-hzlrj5` while uPortal has only that one), else `master`. It doesn't try shorter versions of the branch name. The job summary and a notice
annotation give the repository, ref and commit that were chosen, and the last step of the
`Build uPortal` job prints them again, so the last lines of its log show which uPortal ran. The
checkout uses that commit. `.github/scripts/choose-uportal.test.sh` checks the order with a table of examples.

## One build of each uPortal commit

`Integration`, `G-index`, `Migration equivalence` and `HTTP replay` often build the same uPortal
commit, minutes apart. Each `Build uPortal` job uploads its build as the artifact
`uportal-m2-<commit>`, with the repository and commit written in `uportal-build.txt`.
Before it builds, `.github/scripts/find-uportal-build.sh` looks for that artifact from an earlier
push, manual or scheduled run of this repository (never a fork or a pull request). When it finds
one, the job downloads it, checks the repository and commit in `uportal-build.txt` against the
chosen ones and uploads that build again for its own jobs. It builds when anything is missing or
doesn't match. A notice annotation and the last lines of the log say which run's build was
reused. The workflows of one push start together, so `G-index`, `Migration equivalence` and
`HTTP replay` also look for the `Build uPortal` job of `Integration`'s run for the same push. When
that job is in progress, they wait for its artifact, asking every 20 seconds for at most 6 minutes,
and build only when it doesn't come. `Integration` never waits. The build itself has no Gradle cache, and a branch's cache stores uPortal-start's own entry
alone. `.github/scripts/find-uportal-build.test.sh` checks the choice with a table of examples,
and the workflow lint job runs it.

## The Gradle cache and the seed

GitHub's cache is scoped to a branch: a push to a topic or staging branch restores its own
branch's entries and the default branch's, never the integration branch's. Each new branch used to
resolve every dependency from Maven Central again and save its own 1.2 GB Gradle home into the
repository's 10 GB of cache. On 2026-12-05 two jobs failed before any test on a 429 from Maven
Central.

The `Playwright: postgres-18` job of `Integration` saves the integration branch's cache. When it
passes on a push to the integration branch, it also resolves the JDBC driver of each vendor and
uploads `~/.gradle/caches/modules-2` and `~/.gradle/wrapper/dists` as the artifact
`gradle-home-seed`, kept for 5 days. Every Linux job that sets up Gradle then runs the local
action `.github/actions/gradle-seed`. On a topic or staging branch it turns off the cache save of
setup-gradle, and when the Gradle home is empty it downloads the newest seed that a passing push run of
this repository uploaded on the integration branch. A staging branch reads the seed on Linux,
and its Windows cell still downloads its dependencies from Maven Central. On the integration branch it does nothing.
`.github/scripts/find-gradle-seed.sh` has the rules, and `find-gradle-seed.test.sh` checks them
with a table of examples.

## G-index on a workstream push

A push to a workstream branch doesn't start G-index now, and a manual run on such a branch runs the
full form. The rule below applies to a workstream push only. It stays in place for when such a push
starts G-index again.

The `Build uPortal` job of `g-index.yml` compares the branch with the integration branch in
uPortal-start and, if uPortal has a branch of the same name, in uPortal. The paths that count are in
`.github/scripts/gindex-changes.sh`: in uPortal-start `tests/db`, `data`, the G-index workflow and
script, the Gradle tasks and build files that `gindex.sh` uses, and the settings of the portal and
Tomcat; in uPortal SQL, Hibernate and JPA mappings and configuration, the DAOs, the RDBM stores,
the aggregation of events, import and export, and the data source and cache contexts.

The job summary and a notice annotation list the files that matched, or say
`no matching changes, G-index skipped`, and the last step of that job prints a one-line report.
Then the uPortal build and the G-index job are skipped. When the script can't fetch a branch or
tell, G-index runs.

When G-index runs on a workstream push, it runs the light form, `G-index: postgres-18 at 0.01,
light`. It loads the same campus and audits the statements of the driver and the analytics jobs,
but leaves out the whole Playwright suite and the seeded faults. It takes about 15 minutes instead
of 39. It still finds a new sequential scan or a missing index on a foreign key in the statements
it runs, 176 distinct statements in job 145691213341 against 379 with the suite. The statements
that only the suite runs, and the seeded faults that test the audit itself, run on the staging
branch, which runs G-index in full before every landing. A workstream push runs it in full when it
changes G-index or its allowlist, the schema snapshots in `tests/db/snapshots`, or in uPortal a
SQL file, a Hibernate mapping or configuration, `orm.xml`, a persistence context, or a Java file
with `@Entity`, `@Table`, `@Index`, `@JoinTable`, `@CollectionTable` or `@NaturalId`
(`FULL_START_PATHS`, `FULL_UPORTAL_PATHS` and `ENTITY_ANNOTATIONS` in `gindex-changes.sh`). `.github/scripts/gindex-changes.test.sh` checks the rule with a table of example
pushes, and the workflow lint job runs it.

## Workflow lint

`Workflow lint` runs on a push that changes `.github`. Besides zizmor and actionlint, it runs
`.github/scripts/check-workflows.sh tests`, which runs `check-uportal-downloads.py` on the
workflows (MOD-I371) and every `*.test.sh` in `.github/scripts`. `check-uportal-downloads.py`
fails when a job downloads the uPortal build under a name other than
`needs.uportal.outputs.artifact`, or `steps.reuse.outputs.artifact` in the `uportal` job.

`check-workflows.sh` finds the tests by name. A new test doesn't need a list entry. When a topic that
changes `.github` is merged, `land-push.sh` runs `check-workflows.sh` with no argument. That form
runs actionlint first and stops with a message when actionlint isn't installed. Workflow lint
runs actionlint 1.7.12, so use that version locally.

## Before you push: the slow jobs on your machine

A topic push takes about two runner hours across the workflows, and the runners are shared by every
agent and both repositories. Run the part your change touches first, and push when it passes.

The portal on HSQLDB with the whole Playwright suite (what `Playwright: hsqldb` runs; JDK 21 in
`JAVA_HOME`, which also runs Gradle, and Node 24):

```bash
cp gradle.properties.example gradle.properties   # set uPortalVersion to your uPortal build
./gradlew portalInit && ./gradlew tomcatStart
until curl -s -f -o /dev/null http://localhost:8080/uPortal/; do sleep 2; done
.github/scripts/wait-for-portlets.sh                 # until every portlet has registered
npm ci && npx playwright install --with-deps chromium
npx playwright test --config=tests/uportal-pw.config.ts tests/ux/smoke   # one folder first
npx playwright test --config=tests/uportal-pw.config.ts                  # then the suite
```

To test a local uPortal build, run `./gradlew install` in uPortal and set `uPortalVersion` to its
`-SNAPSHOT`. The database harness needs Docker, and starts each database from the pinned image in
`tests/db/vendors`:

```bash
tests/db/harness.sh postgres-18                  # dataInit, snapshot, compare with the baseline
tests/db/harness.sh --portal postgres-18         # and the API specs against Tomcat
tests/db/harness.sh --full-suite postgres-18     # and the whole Playwright suite
```

Maven Central rate-limits shared addresses, and a cloud session can get a 429 on its first
build. It doesn't come from your change: wait a few minutes and try again.

## Time per phase

The database scripts print the time of each phase. `ci-logs.md` describes the lines.
