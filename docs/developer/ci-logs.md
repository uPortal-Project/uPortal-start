# Reading a failed CI job

A CI job log can run to several thousand lines, and the line that says why the job failed is one of
them. This page is the short way to find it. It applies to the uPortal-start workflows and to
uPortal's, which follow the same log rules. [CI](ci-jobs.md) says what each workflow checks.

## Find the cause

1. Open the run's summary page first, before any log. It lists the failed jobs. The DB harness and
   G-migrate scripts also add an error annotation for a failed vendor or pair: the drift report, or
   the failed specs with their file and line. Often that is the whole answer.
2. Read the end of the failed job's log. In the browser, open the failed step and go to its last lines.
   On the command line, use GitHub's `gh`:

   ```bash
   gh run view <run id> --log-failed | tail -n 300
   ```

3. Look in those lines for the first match in the table below.
4. If nothing matches, read more lines: 600, then 1000. `gh run view <run id> --log` prints the whole
   log of the run, with the job and the step at the start of each line.

| Kind of failure | What to look for in the last lines |
| --- | --- |
| Gradle task failed | `FAILURE: Build failed with an exception`, then `What went wrong` with the task and its cause. Compiler errors are above it, as `error:` lines. |
| DB harness found a difference | `RESULT: DRIFT`, then the changed tables and sequences. The whole report is in the `db-harness-<vendor>` artifact. |
| Playwright test failed | `N failed`, then one `file.spec.ts:line` for each failed test. The error and the code around the line are above that summary. |
| Data import failed | `N failed: FAIL: <type> - <file>`, then `Caused by:` lines from the report of each failed entity. |
| Tomcat did not start | The `Show Tomcat startup errors` step, which prints the errors from the Tomcat logs. |

## Output the workflows cut

These were cut so that the lines above are not buried. Each one has a switch for running the same
step on your own machine with the full output.

* **Compiler warnings.** uPortal builds with `-PquietCompile` in every job except the Linux,
  Temurin 21 leg of its `CI` workflow, and uPortal-start passes the property when it builds uPortal.
  Errors always print. Leave the property out to see the warnings.
* **Gradle stack traces.** The workflows no longer pass `-S` or `--stacktrace`, because Gradle's own
  frames were about 190 lines. The `What went wrong` block still names the task and its cause. To get a
  trace, run the step again with `--stacktrace`.
* **The data import.** With the `CI` environment variable set, or `-PquietImport`, the shell tools
  and the portlet import scripts log warnings and errors only. After each import the script prints
  one line per entity type, such as `Import from data/base: portlet-definition: 41 imported`.
  Without `CI`, or with `-PquietImport=false`, every entity logs its own line.
* **Passing Playwright tests.** With `CI` set, Playwright prints one dot for each passing test and
  the `github` reporter adds an annotation for each failure. Locally it prints a line for each test.
  The note that requests were still in flight after 3 seconds appears only for a test that failed;
  for a passing test it is in the HTML report.

## Time per phase

The DB harness, G-migrate, migration-equivalence and G-index scripts each run as one workflow step,
so the step list shows only their total time. Each script prints its phases (start the database,
deploy and load the data, start the portal, the Playwright run, stop the portal) as a log group,
and ends each one with a line such as `---- start the portal: 41s, ok`. A phase that failed ends
with `FAILED`, and its output is inside the group above that line. At the end the script prints the
table of all its phases, adds it to the run's job summary and writes it as a notice annotation,
so it is on the run's summary page and in GitHub's API. Locally the groups are `====` headings.

## Output that stays

Warnings and errors from the code under test, the output of failed steps, and the result of every
check. A short log with no cause in it means one of the cuts above went too far. Report that job.
