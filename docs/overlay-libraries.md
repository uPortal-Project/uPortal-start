# Libraries in the overlays

The portlets in `overlays/` come as finished WARs from Maven Central, and some of them have libraries
that don't work on Tomcat 11. This page is for anybody who updates a bundled portlet, adds an overlay or
updates Tomcat. It says what the build changes in those WARs and how it finds what still doesn't fit.
The step from `javax` to `jakarta` comes after that and has [its own page](jakarta-war-transform.md).

The rules live in uPortal-start so that a portlet doesn't have to be released first. The right place for
each fix is the portlet's own project. Once every bundled WAR has it, delete the rule.

## Rules for libraries

`OverlayLibrariesPlugin` in `buildSrc` gives each overlay an `overlayLibraries` block. The rules are in
`overlays/build.gradle`, once for all overlays. A rule applies to an overlay only when its WAR has a jar
that matches.

| Rule | What it does | Why |
| --- | --- | --- |
| `jstl` | Replaces every JSTL jar with Apache Taglibs 1.2.5 (`impl`, `spec` and `jstlel`) | JSTL 1.1.2 links against `javax.servlet.jsp.el`, which Pages 4.0 removed. On Tomcat 11, each JSP with `<c:set>` fails to compile. The new jars have the same URIs for their tag libraries, and the JSPs work as they are. `jstlel` serves the JSTL 1.0 URIs, which `pluto-testsuite` uses. |
| `jackson`, `jacksonJoda`, `jacksonJava8` | One Jackson 2 version for all | The WARs have versions from 2.8 to 2.18, and the modules need the version of the core |
| `commonsFileupload`, `commonsIo` | One Commons FileUpload, and Commons IO 2 in place of 1.x | FileUpload 1.6 needs Commons IO 2 |
| `commonsCollections` | One Commons Collections 3 version | The same version for all portlets |
| `spring3JspEl` (a patch) | Puts a changed `ExpressionEvaluationUtils` into `WEB-INF/classes` | Every form and message tag of Spring 3 calls this class, and it links against `javax.servlet.jsp.el` too. The copy in `overlays/patches/spring3-jsp-el` evaluates through `javax.el`. FeedbackPortlet, ResourceServingWebapp and esup-filemanager need it. |

Each rule is of one of these kinds:

* `replace(name)` drops every jar that matches `jars` and packages `libraries`. Gradle's dependency
  substitution can't do this, because the build copies the published WAR's `WEB-INF/lib` as files.
* `patch(name)` compiles the sources in `source` into `WEB-INF/classes` when the WAR has a jar that
  matches `whenWarContains`. Tomcat reads `WEB-INF/classes` before `WEB-INF/lib`, so the patched class
  hides the one in the jar.

The versions are in `gradle.properties.example`. Each overlay's `build/reports/overlay-libraries.txt`
lists what was replaced and patched. The file is missing when no rule applied.

For the Spring 3 WARs, other fixes were rejected. A newer Spring in the overlay replaces the whole
framework of the portlet for the sake of one class. A jar in `shared/lib` with the removed `jsp.el`
classes brings them back for every web application.

## Changes to one overlay

A file under `overlays/<name>/src/main` replaces the WAR's file of the same path, and an `exclude` in
the overlay's `build.gradle` leaves a file out. These are there for a reason that isn't a site's
configuration:

| Overlay | Change | Why |
| --- | --- | --- |
| BookmarksPortlet | A copy of the class `HibernatePreferencesStore` | See below |
| CalendarPortlet, NewsReaderPortlet | `js-engine-*.jar` is left out | It registers a JavaScript engine that needs Rhino, which the WAR doesn't have. On JDK 25 the imports stop on it (MOD-I590). |
| FeedbackPortlet | Its own `META-INF/context.xml` and `WEB-INF/web.xml` | Tomcat 10 removed `disableURLRewriting`. The descriptor sets the tracking mode instead (MOD-I482). |
| NewsReaderPortlet | `export-PredefinedNewsDefinitions_v1-0.crn.xml` | The portlet's export runs this script, which is missing in the WAR (MOD-I78) |
| NotificationPortlet | `config/application.properties` excludes `EmbeddedServletContainerAutoConfiguration` | Spring Boot 1.5 sees Tomcat's classes and loads its support for an embedded Tomcat. That needs a class that Tomcat 11 removed, and the portlet fails to start (MOD-I62). Boot reads this file after the WAR's own `application.properties`. |

### Bookmarks

BookmarksPortlet 1.3.1 stores a row in `BOOKMARK_PREFS` at a user's first view. It reads the row and
inserts one when there is none. Neither a lock nor a unique key guards this. When the first two
views of a user run in parallel, each inserts a row. The portlet's own class then fails at every
later view with "query did not return a unique result: 2". Of 15 new users on uPortal 5.17.9 and
HSQLDB who opened two tabs at once, 10 had two rows.

The copy in `overlays/BookmarksPortlet/src/main/java` reads the oldest row. A second row can still
be stored, and the portlet works with it. A unique key on the table was rejected. The name in these
rows is null, and HSQLDB accepts two such rows. A key on a generated column works, but then one of
the two first views fails.

`compileJava` stops when `bookmarksPortletVersion` isn't the version of the copy (`patchedVersion` in
`overlays/BookmarksPortlet/build.gradle`). Compare the class with the one of the new version and change
`patchedVersion`, or delete the class if the portlet has the fix. `HibernateBookmarkStore` reads and
inserts in the same way and isn't patched. The test is "works after a new user's first two views at
once" in `tests/ux/portlets/bookmarks.spec.ts`.

A site can delete the extra rows after a backup. The statement keeps the row that the portlet reads, and
was tried on HSQLDB only. Don't do this with `BOOKMARK_STORE`, whose extra rows can have bookmarks.

```sql
DELETE FROM BOOKMARK_PREFS WHERE PREF_ID NOT IN (
    SELECT K FROM (SELECT MIN(PREF_ID) K FROM BOOKMARK_PREFS GROUP BY OWNER, NAME) X);
```

## The scan for removed APIs

```bash
./gradlew :overlays:CalendarPortlet:removedApiScan   # one overlay
./gradlew check                                      # all of them
```

`removedApiScan` fails when a WAR uses a Servlet, JSP, EL or Tomcat API that Tomcat 11 no longer has.
`check` and `tomcatDeploy` run it. It reads the WAR after the rules above and before the step to
`jakarta`, so its rules and reports have the `javax` names. The report is
`overlays/<name>/build/reports/removed-api.txt`. The code is in `RemovedApiScanPlugin` and
`org.apereo.portal.start.removedapi`.

| It finds | How |
| --- | --- |
| A removed class | Any mention in a class file, also in a signature, an annotation or an exception table |
| A removed method or field | A reference that resolves to it the way the JVM does, through the WAR's own classes. `super.encodeUrl(..)` in a subclass counts. |
| A JSP or tag file | `jsp:plugin`, `isThreadSafe`, removed methods in scriptlets, removed class names, and `<spring:eval>` |

A list of method names to search for isn't enough. Every bundled portlet that failed on Tomcat 11 failed
on a removed class in a signature or an exception table. The JVM's verifier or the JSP compiler
loads such a class even when that code never runs. The references to removed methods never failed in 119
browser tests and in a visit to all 94 portlets. They still need a line in the allowlist, because
nobody can see from the reference whether something calls it.

The scan can't see everything:

* It doesn't find a class that code loads by its name.
* It skips a class file that it can't parse, and the report doesn't say so. icu4j 2.6.1 in
  CalendarPortlet and NewsReaderPortlet has one.
* `deployPortletApp` doesn't run it for a WAR of your own. Put the portlet in `overlays/` to scan it.

So render each portlet too. `tests/ux/portlets/portlet-modes.spec.ts` does it for the bundled ones.

### The allowlist

`overlays/removed-api-allowlist.txt` has the accepted uses, one on each line:

```text
webapp | location | source | api | reason
```

`*` matches anything. Accept a use only when Tomcat 11 can't reach it, and say why. Examples are a
wrapper that overrides the removed method and passes it on, or a test class that somebody packaged
by mistake. Fix every other use with a rule, a patch or a newer library. A line without a reason
fails the build. The build warns about a line for one webapp that no longer matches anything, so
that you can delete it.

## Updating a portlet

1. Change its version in `gradle.properties.example` and in your `gradle.properties`.
2. Run `./gradlew :overlays:<name>:assemble :overlays:<name>:check`.
3. Read `overlay-libraries.txt`. If a rule doesn't apply to any overlay now, delete it.
4. If `removedApiScan` fails, fix the use or accept it. Delete the lines that it reports as unused.
5. Read `jakarta-transform.txt` for what needs a look, and for excludes that are now `UNUSED`.
6. Compare the files under `overlays/<name>/src/main` with those of the new WAR.
7. Deploy, and run the portlet's spec and `portlet-modes.spec.ts`.

## Updating Tomcat

`buildSrc/src/main/resources/removed-api` has the rules: `servlet6-pages4.txt` for the APIs, and
`tomcat-internals.txt` for the classes under `org.apache`, which a web application can see. They are
the difference between Tomcat 9.0.122 and 11.0.26. For a new major version of Tomcat, compare the
public and protected API of its `servlet-api`, `jsp-api`, `el-api` and `annotations-api` jars with
those of 9.0.122, and add what is missing there. The repository has no script for that comparison.

## Tests

`./gradlew :buildSrc:test` runs `RemovedApiScannerTest`. It builds small WARs with one use of each kind,
and expects exactly those. CI runs it with the build. The scans run one at a time, because in parallel
they need more memory than Gradle's daemon has.
