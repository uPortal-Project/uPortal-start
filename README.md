![uPortal logo](https://github.com/uPortal-Project/uPortal/blob/master/docs/images/uPortal.png)

[![CI](https://github.com/uPortal-Project/uPortal-start/actions/workflows/CI.yml/badge.svg?branch=master)](https://github.com/uPortal-Project/uPortal-start/actions/workflows/CI.yml)

[:fr: Français docs](https://github.com/uPortal-Project/uPortal/tree/master/docs/fr)

## About uPortal-start

uPortal-start is the mechanism through which individuals and institutions adopt [Apereo uPortal][],
the leading open source enterprise portal framework built by and for higher education institutions,
K-12 schools, and research communities.  **uPortal-start is new for uPortal 5.0**

uPortal-start help you manage:

  - Your uPortal configuration
  - Your uPortal skin
  - Your uPortal data
  - And your uPortal deployments through an integrated suite of CLI tools

### Prerequisites

The following software packages are required for working with uPortal-start:

  - A Java Development Kit (JDK), version 21 ([Oracle JDK 21][], [Corretto 21][], [Eclipse Temurin 21][], or [Azul Zulu 21][])
  - A suitable [Git Client][] for your OS

Download and install the **latest JDK 21 release**.  Make sure you select the full JDK;  _a JRE is
not sufficient!_  Point `JAVA_HOME` at it:  Tomcat, HSQLDB and the uPortal-start CLI tools run on
that JDK.  If `JRE_HOME` is set, Tomcat uses it instead, so unset it or point it at the same JDK.

The Gradle Wrapper runs Gradle on a JDK 21 too (see `gradle/gradle-daemon-jvm.properties`),
whichever JDK `JAVA_HOME` points to.  Gradle finds JDKs installed in the usual places for your OS, with SDKMAN!,
or by IntelliJ IDEA;  for a JDK somewhere else, add
`org.gradle.java.installations.paths=/path/to/jdk-21` to `~/.gradle/gradle.properties`.

You need Node.js only if you run `node`, `npm` or `npx` yourself, such as for the browser tests.  The Gradle
tasks download their own, in the version of `nodejsVersion` in `gradle.properties`.  For your shell and
for CI, the file `.node-version` has the major version.  A version manager can read it:

  - [fnm][] (recommended):  add `eval "$(fnm env --use-on-cd --shell bash)"` to your `.bashrc` and open a
    new shell.  Its readme has the line for other shells.  Run `fnm install` in this directory once.  fnm
    then switches to that version when you enter the directory.
  - [mise][]:  it has to be activated in your shell, and it doesn't read `.node-version` until you run
    `mise settings add idiomatic_version_file_enable_tools node` once.  Then run `mise install` in this
    directory.

:warning: _Always use Git_ to obtain a copy of uPortal-start.  (Please ignore the _Download ZIP_
option provided by GitHub.)  The uPortal Developer Community makes improvements to uPortal-start
every week:  new features, bug fixes, performance enhancements, additions to documentation, _&c._
It is extremely important to be able to update your local copy of uPortal-start and (thereby)
benefit from these contributions.

### uPortal 5.0 Manual

This `README` provides some high-level information on the uPortal-start component, plus some how-to
examples of performing many of the most common tasks.  The complete uPortal 5.0 Manual is hosted in
GitHUb Pages.

  - [uPortal 5.0 Manual][]

As far as possible, **the examples in this `README` are presented in the order in which you will
want to perform them** when you set up a local uPortal dev environment.

## Upgrading from uPortal 5

uPortal 6 runs on Java 21 and Tomcat 11, and it needs a new database.  Follow
[Upgrading to uPortal 6.0][].  Check these three points first.  The first one fails without an error.

  - **You fill Tomcat's `shared/lib` yourself**, such as in your own container image.  Add
    `javax.annotation:javax.annotation-api` 1.3.2.  Tomcat 11 has only `jakarta.annotation`, and without
    this jar Spring ignores `@Resource` and `@PostConstruct` in portlets.  `./gradlew tomcatConfig` adds
    the jar and stops if it is missing, but nothing checks an image of your own.  The guide lists the
    other jars under [Which Tomcat for which uPortal][].
  - **You build uPortal yourself.**  The major version in `uPortalVersion` decides between Tomcat 9 with
    `javax` and Tomcat 11 with `jakarta`.  A build of uPortal 5 gets Tomcat 9 whatever follows the 5,
    such as 5.17.10-SNAPSHOT or 5.17.10-name, and you don't have to set anything for it.
  - **You have your own portlets.**  `./gradlew deployPortletApp -Dwarpath=/path/to/MyPortlet.war`
    converts the WAR to `jakarta.servlet`, and so does the build for a portlet in `overlays/`.  But
    Servlet 6 removed `encodeUrl`, `encodeRedirectUrl`, `setStatus(int, String)`, `getRealPath` on the
    request and `isRequestedSessionIdFromUrl`.  A portlet that calls one fails with a
    `NoSuchMethodError` at run time.  The guide has the replacements.

## Using uPortal-start

uPortal-start provides a build system and several CLI tools through Gradle, and it even comes with a
_Gradle Wrapper_ so you don't have to install Gradle to use it.

Invoking the Gradle Wrapper on \*nix:

```console
    $ ./gradlew {taskname} [{taskname}...]
```

Invoking the Gradle Wrapper on Windows:

```console
    > gradlew.bat {taskname} [{taskname}...]
```

_NOTE:  For the sake of brevity, the remaining examples in this document are \*nix-only._

You can view a comprehensive list of Gradle tasks -- with short descriptions of what they do -- by
running the following command:

```console
    $ ./gradlew tasks
```

### List of Examples:

  - [How To Set Up Everything the First Time](#how-to-set-up-everything-the-first-time)
  - [How To Install Tomcat](#how-to-install-tomcat)
  - [How To Start the Embedded Database](#how-to-start-the-embedded-database)
  - [How To Deploy uPortal Technology to Tomcat](#how-to-deploy-uportal-technology-to-tomcat)
  - [How To Create and Initialize the Database Schema](#how-to-create-and-initialize-the-database-schema)
  - [How To Start Tomcat](#how-to-start-tomcat)
  - [Running more than one portal](#running-more-than-one-portal)
  - [How To Create a Custom Skin](#how-to-create-a-custom-skin)
  - [How To Configure Your Deployment](#how-to-configure-your-deployment)
  - [How To Customize Text](#how-to-customize-text)
  - [How To Run Integration Tests](#how-to-run-integration-tests)

### Bootstrap `gradle.properties`

Before your first build, copy the canonical version pins into `gradle.properties`:

```console
    $ cp gradle.properties.example gradle.properties
```

`gradle.properties` is intentionally not committed (`.gitignore`d). The committed
`gradle.properties.example` always reflects the canonical released versions of uPortal and
the bundled portlets.  Your local `gradle.properties` is yours to edit — pin a `-SNAPSHOT`
of uPortal or any portlet to test local changes against an unreleased build, then revert
when you're done.

**For institutional deployers maintaining a fork**:  the recommended pattern is to comment
out the `/gradle.properties` line in your fork's `.gitignore`, then commit your version
pins to your fork normally.  Upstream changes flow through `gradle.properties.example`, so
`git merge upstream/master` will no longer conflict on your pinned versions — instead, you
get a clean `git diff` of `gradle.properties.example` showing exactly which versions
upstream bumped, and you can apply them selectively to your committed `gradle.properties`.

### How To Set Up Everything the First Time

The remaining examples (below) illustrate how to perform the most common uPortal tasks
individually;  but there's an easy way to do all of them at once when you're just starting out.

Use the following command to set up your portal the first time:

```console
    $ ./gradlew portalInit
```

This command performs the following steps:

  - Starts the integrated HSQLDB instance (`hsqlStart`)
  - Downloads, installs, and configures the integrated Tomcat servlet container (`tomcatInstall`)
  - Deploys all uPortal web applications to Tomcat (`tomcatDeploy`)
  - Creates the database schema, and imports both the Base & Implementation data sets (`dataInit`)

:warning:  After this command, your HSQLDB instance will be running.  That's normally a good thing,
but don't forget to stop it if you need to.

:notebook:  Your Tomcat server, on the other hand, _will not be running_ when this command
finishes.  Don't forget to [follow these instructions](#how-to-start-tomcat) to start it.

:notebook:  You can run this command again later if you want to "reset" your environment to a clean
state.  It's a good idea to **make sure both the Tomcat container and the HSQLDB instance are not
running** when you do.

### How To Install Tomcat

uPortal-start comes pre-integrated with the [Apache Tomcat Servlet Container][], which is a
requirement for running uPortal.  Several Tomcat configuration steps must be performed, moreover,
before the uPortal application software will function properly within it.  uPortal-start handles
these configuration tasks for you.

You can download (from [Maven Central][]), install, and properly configure an appropriate Tomcat
container by running the following command:

```console
    $ ./gradlew tomcatInstall
```

You can run this command again at any time to reset your Tomcat container to the defaults defined
by uPortal-start.

uPortal 6 runs on Tomcat 11, where the Servlet API is `jakarta.servlet`.  uPortal-start transforms
the portlet WARs in `overlays/` from `javax` to `jakarta` when it builds them.  For a portlet WAR that
you build yourself, see [Jakarta WAR transform](docs/jakarta-war-transform.md).  With uPortal 5
as `uPortalVersion`, uPortal-start installs Tomcat 9 and leaves the WARs as they are.
The build also replaces some old libraries in those WARs, see
[Libraries in the overlays](docs/overlay-libraries.md).

### How To Start the Embedded Database

uPortal-start also comes pre-integrated with a Relational Database Management System (RDBMS) called
[HSQLDB][].  A supported RDBMS instance is another uPortal requirement.  For uPortal server
deployments, you will want to choose a different RDBMS platform:  most likely Oracle, MS SQL
Server, MySQL, MariaDB, or PostgreSQL.  The integrated HSQLDB instance, however, is recommended for
local dev environments of uPortal.

uPortal 6.0 runs on, and is tuned for, current database servers. These are its minimum versions:

| Database | uPortal 6.0 minimum | Older versions: copy-migration sources only |
| --- | --- | --- |
| PostgreSQL | 18 | 14, 15, 16 |
| MySQL | 9.7 LTS | 8.0, 8.4 |
| MariaDB | 12.3 LTS | 10.6, 10.11, 11.4 |
| Microsoft SQL Server | 2025 | 2019, 2022 |
| Oracle Database | 23.26 ("26ai") | 21 (tested with XE 21, the closest free stand-in for 19c) |
| HSQLDB (development only) | 2.7.4 | 2.5.1 |

A uPortal 5.17 database is not upgraded in place, on any server. The copy migration reads it
and writes a fresh database on a current server, of the same or another vendor, and verifies every
table (`./gradlew dbMigrate`, see "Copy migration" in
[docs/db-upgrade-harness.md](docs/db-upgrade-harness.md)). The old database is left untouched.

:warning:  On Microsoft SQL Server, also put `hibernate.dialect=org.hibernate.dialect.SQLServerDialect`
in `${portal.home}/feedback.properties`. The Feedback portlet bundles Hibernate 3.2, which has no
`SQLServer2005Dialect` (or later) as named in `global.properties` for the other portlets; without
the override it cannot start and never creates its table. The database upgrade harness does this
for its SQL Server vendors.

Use the following command to start the embedded HSQLDB instance:

```console
    $ ./gradlew hsqlStart
```

:notebook:  the database must be running at all times when uPortal is running, and it also must be
running whenever several of the Import/Export tools are invoked.  (See examples below.)  It is
customary to leave HSQLDB running all day, or as long as you're actively working on uPortal.

You can stop the HSQLDB instance with the following command:

```console
    $ ./gradlew hsqlStop
```

The files of the database grow while it runs.  Stop Tomcat before you stop the HSQLDB instance, because
it frees the space of deleted data only when nothing else is connected.

You can launch the HSQL DB Manager application with the following command:

```console
    $ ./gradlew hsqlOpen
```

### How To Deploy uPortal Technology to Tomcat

When(ever) you perform the `tomcatInstall` task, the Tomcat container will be empty.  You need to
build your uPortal application software and deploy it to Tomcat before you will be able to see it
working.

You can do that with the following command:

```console
    $ ./gradlew tomcatDeploy
```

:notebook:  you will need to _run this command again_ any time you make changes to anything inside
the `overlays` folder.

You can also run this command for one project at a time, for example...

```console
    $ ./gradlew :overlays:Announcements:tomcatDeploy
```

This is a great way to save time when you're working on a specific subproject.

### How To Create and Initialize the Database Schema

uPortal-start provides several Command Line Interface (CLI) tools that allow you to manage the
portal database.  The most important of these is the `dataInit` task.

Use the following command to create the database schema and fill it with _base portal data_ as well
as your _implementation data set_:

```console
    $ ./gradlew dataInit
```

:warning:  This command also _drops the existing database schema_ (beforehand) if necessary.
You probably want to perform this task against the production portal database exactly one time (in
the beginning).  In the case of non-production deployments, however, using `dataInit` for a full
"database reset" is fairly common.

:warning:  Stop every portal that uses the database before you run `dataInit`.  It drops the tables
that a running portal reads, and it doesn't tell the portal to empty its caches, as `dataImport` does.

To set up portals often, such as in containers or CI, see
[docs/faster-setup.md](docs/faster-setup.md).

To run the portal on several servers or containers, see
[docs/several-instances.md](docs/several-instances.md).

### How To Start Tomcat

Once you have deployed uPortal technology, you will need to start the Tomcat server before you can
see your portal working.  You can do that with the following command:

```console
    $ ./gradlew tomcatStart
```

:warning:  It is safest to run Gradle tasks in uPortal-start _only when Tomcat is not running_.
This provision applies to tasks that build and deploy uPortal technology, as well as tasks that
manipulate the portal database.

You can stop the Tomcat server using with this command:

```console
    $ ./gradlew tomcatStop
```

Running requests can take up to 20 s to finish first.  See "Stop" in
[docs/faster-setup.md](docs/faster-setup.md) for what that means for containers.

### First Time Running uPortal via uPortal-start

Assuming all the defaults were left untouched:
* The URL to access uPortal is:  <http://localhost:8080/uPortal/>
* Users sign in with uPortal's own login form (the **Sign In** button).  To sign in through CAS
  instead, see [How To Choose How Users Sign In](#how-to-choose-how-users-sign-in).
* The example credentials (user name = password) also work in a URL.  Available default logins / URLs:
  * admin: <http://localhost:8080/uPortal/Login?userName=admin&password=admin>
  * faculty: <http://localhost:8080/uPortal/Login?userName=faculty&password=faculty>
  * staff <http://localhost:8080/uPortal/Login?userName=staff&password=staff>
  * student <http://localhost:8080/uPortal/Login?userName=student&password=student>
  * guest <http://localhost:8080/uPortal/render.userLayoutRootNode.uP>
* The default tomcat install is:  _uPortal-start/.gradle/tomcat_
* The logs to watch for issues are located in:  _uPortal-start/.gradle/tomcat/logs_

### Running more than one portal

Each uPortal-start checkout runs its own Tomcat and HSQLDB.  To run several of them on one machine
(e.g. in CI, or in separate `git worktree`s), give each checkout its own ports with these Gradle
properties:

| Property             | Default | Used for                                         |
| -------------------- | ------- | ------------------------------------------------ |
| `tomcatHttpPort`     | `8080`  | Tomcat HTTP connector and portal URLs            |
| `tomcatShutdownPort` | `8005`  | Tomcat shutdown port                             |
| `hsqlPort`           | `8887`  | Embedded HSQLDB and the JDBC URLs that use it    |
| `casHttpPort`        | `8090`  | The development CAS server (`-PauthMode=cas`)    |

Set them in that checkout's `gradle.properties`, or pass them with `-P`:

```console
    $ ./gradlew -PtomcatHttpPort=8180 -PtomcatShutdownPort=8105 -PhsqlPort=8987 portalInit tomcatStart
```

The values are written into Tomcat's `server.xml` and `global.properties` in `portal.home` when
they are deployed, so run `tomcatInstall` and `tomcatDeploy` (or
`portalInit`) again after changing them.  Use the same values for every Gradle command in that
checkout (keeping them in `gradle.properties` is easiest):  a command run without them uses the
default ports, so `hsqlStop`, for example, would stop the HSQLDB on port 8887.  `playwrightRun`
tests `http://localhost:{tomcatHttpPort}/uPortal/`;  set `PORTAL_BASE_URL` to test another URL.

### How To Choose How Users Sign In

By default users sign in with uPortal's own login form, against the accounts in the portal
database; no CAS server is needed.  To sign in through CAS instead, set the `authMode` Gradle
property to `cas`, either against the development CAS 8 server that uPortal-start runs in Docker:

```console
    $ echo "authMode=cas" >> gradle.properties
    $ ./gradlew casStart portalInit tomcatStart
```

or against your institution's CAS server, with `casServerUrl=https://cas.example.edu/cas` in
`gradle.properties` as well.  See [docs/authentication.md](docs/authentication.md) for what each
mode configures, how to register the portal with your CAS, and the tests for both modes.

### How To Give Users Their Attributes From LDAP or a Database

Add a source in `overlays/uPortal/src/main/resources/properties/contextOverrides/`, as uPortal's pages about
[LDAP](https://github.com/uPortal-Project/uPortal/blob/master/docs/implement/user-attributes/ldap.md) and
[databases](https://github.com/uPortal-Project/uPortal/blob/master/docs/implement/user-attributes/jdbc.md)
show. If you have one from uPortal 5.17, see [Move your user attribute sources to
6.0](https://github.com/uPortal-Project/uPortal/blob/master/docs/MOVE-ATTRIBUTE-SOURCES.md).

### How To Create a Custom Skin

uPortal-start provides a Gradle task that can get you started on the right foot when you're ready to
create a custom skin.  Use this command to generate a new skin for uPortal Respondr:

```console
    $ ./gradlew skinGenerate -DskinName={name}
```

You _must_ specify a name for your skin.  A valid skin name contains between 3 and 20 alphanumeric
characters.

Your skin files will be placed inside `overlays/uPortal/src/main/webapp/media/skins/respondr`.  You
set your colors and write your own rules in `{name}/css/skin.css`.  It is plain CSS and comes after
uPortal's own.  `{name}.css` and `{name}-rtl.css` load both, the second one for languages that are
written from right to left.

If you have a LESS skin from uPortal 5, put `{name}.less` and the directory `{name}` there and run:

```console
    $ ./gradlew skinConvertLess -DskinName={name}
```

This writes the same three files.  `{name}/css/skin.css` has the variables that you changed, and your own
rules as plain CSS.  Notes at its top say what you have to look at.  Your LESS files stay, and you can
delete them.  Then compare the pages:  the look of uPortal's own parts is that of uPortal 6.

With uPortal 5, `skinGenerate` writes a skin in SCSS.  Its settings are in `{name}/scss/variables.scss` and
its rules in `{name}/scss/skin.scss`.

### How To Configure Your Deployment

uPortal contains many configuration settings.  (Please refer to the [uPortal 5.0 Manual][] for a
comprehensive guide to configuration.)  All settings have default values, which  -- for the most
part -- have been selected to suit the needs of a local development environment (like the one this
`README` guides you through creating).

You can _override_ the value of most configuration settings using one or both of the following local
configuration files:

  - `uPortal.properties`
  - `global.properties`

Both files are optional.  `uPortal.properties` is for _uPortal-only_ settings, whereas
`global.properties` is for settings that may also be read and used by _uPortal Modules_ (such as
portlets).  Both files support all the same settings.  If the same setting is defined in both
files, the value in `uPortal.properties` "wins."

Both files (if you're using them) must be placed in the `portal.home` directory.  The default
location of `portal.home` is '`${catalina.base}`/portal', but you can specify your own location by
defining a `PORTAL_HOME` environment variable.

A sample `uPortal.properties` file -- with several commonly-adjusted settings defined and
documented -- is available in the `etc/portal` directory of this project.  Feel free to customize
that sample with institution-specific defaults in your fork of uPortal-start.

### How To Customize Text

Most of the text strings displayed in the portal are in the
[uPortal](https://github.com/uPortal-Project/uPortal) project, defined in
`Messages.properties` in the directory
`uPortal-webapp/src/main/resources/properties/i18n`.

You can override this
file by **_copying the entire file_** to the **uPortal-start** project and putting it in a
directory named `i18n` under `overlays/uPortal/src/main/resources/properties`.
The full filepath should be
`overlays/uPortal/src/main/resources/properties/i18n/Messages.properties`.

You can make changes to text and rebuild the uPortal-start project without
having to modify the uPortal project.

### Creating a Docker Image

:warning: Support for Docker in uPortal-start requires Docker version 17.05 or above.

uPortal-start provides baked-in support for building Docker images through its CLI.  It knows how
to create three different images (for three different purposes):

  - `apereo/uportal` is the basic, web server-only image
  - `apereo/uportal-cli` is the image for running CLI commands from within a container (e.g. Import/Export)
  - `apereo/uportal-demo` is an image that includes the embedded HSQL database and is suitable for evaluating uPortal

Use one of the following Gradle tasks to build the image(s) you need:

```console
./gradlew dockerBuildImageWeb         // builds apereo/uportal
./gradlew dockerBuildImageCli         // builds apereo/uportal-cli
./gradlew dockerBuildImageDemo        // builds apereo/uportal-demo
./gradlew dockerBuildImages           // builds all three images
```

The build needs a UTF-8 locale. If it fails on a file name, set `LC_ALL=C.UTF-8` first.

:warning: Always make sure both `tomcatInstall` and `tomcatDeploy` have run and their output is
intact before invoking any of the `dockerBuildImage<type>` tasks.

`tests/docker/check-images.sh` starts the images and checks that a user can sign in and that an import
and an export work.  Its first lines say what it needs.

[docs/docker-images.md](docs/docker-images.md) says how to run the images and how to keep them up to date.

### How To Run Integration Tests
uPortal-start comes with integration tests that leverages [Playwright][]. These tests are meant to run out-of-the-box on the quickstart data set of uPortal-start. uPortal should already be running before launching `playwrightRun`. It's encouraged for adopters to add additional tests to meet their specific needs.

The intent is for Playwright installation and execution to be controlled by the following Gradle tasks. Installation of Playwright and it's dependencies (including the browsers) are scoped to the uPortal-start directory.

```console
./gradlew playwrightLint - Lints the tests/ directory across a number of tools. Can also be run as an npm script (see package.json)'
./gradlew playwrightFormat - Formats the files in the tests/ directory via prettier. Can also be run as an npm script (see package.json)
./gradlew playwrightRun - Runs Playwright scripts as per tests/uportal-pw.config.ts
./gradlew playwrightDebug - Runs Playwright scripts as per tests/uportal-pw.config.ts in debug mode
```

[Writing browser and API tests](docs/browser-tests.md) says how to add a spec: which user it signs in as, how
to test two sessions at once, and how the specs of the administration tools are built.
[Continuous integration](docs/developer/ci-jobs.md) says which checks run on GitHub and which one a change
needs, and [Reading a failed CI job](docs/developer/ci-logs.md) helps when one fails.

These tasks leave out the files called `*.red.spec.ts`. Most of them reproduce an open bug and fail until
it is fixed. `tenant-manager-changes.red.spec.ts` passes, but a removed tenant leaves fragments and groups
in the database. The integration workflow runs it last. Run it after a change to Tenant Manager, to its
templates or to the import and deletion of entities. Use a portal of your own, and run `./gradlew dataInit`
afterwards, which replaces all of the portal's data:

```console
RUN_RED_SPECS=1 npx playwright test --config=tests/uportal-pw.config.ts tenant-manager-changes
```

The specs in `tests/failing-portlet` need a portlet that is slow, fails or gets stuck on request. No build
deploys it, and without it these specs are skipped. Put it into a portal of your own, never into one that
others use, because anybody can make it fail:

```console
tests/failing-portlet/deploy.sh .gradle/tomcat
FAILING_PORTLET=required npx playwright test --config=tests/uportal-pw.config.ts tests/failing-portlet
```

The specs in `tests/caching-portlet` need a portlet whose content the portal and the browser may keep. They
work the same way:

```console
tests/caching-portlet/deploy.sh .gradle/tomcat
CACHING_PORTLET=required npx playwright test --config=tests/uportal-pw.config.ts tests/caching-portlet
```

The specs in `tests/mail` follow the links in the portal's mails: the one for a forgotten password and the
one to the contact of a new tenant. They need [GreenMail][], a mail server for tests, and are skipped without
it. `start.sh` gets it from Maven Central and runs it on ports 3025 (SMTP) and 3080 (its API). The new tenant
leaves fragments and groups in the database. Use a portal of your own, and run `./gradlew dataInit`
afterwards, as above. GreenMail is under Apache 2.0, and its jar also has libraries under EPL 2.0 in it
(Jersey, HK2 and Angus Mail). It is only downloaded for tests and isn't part of any build:

```console
tests/mail/configure.sh .gradle/tomcat                  # then start Tomcat again
tests/mail/start.sh build/mail
MAIL_API=http://127.0.0.1:3080 npx playwright test --config=tests/uportal-pw.config.ts tests/mail
kill "$(cat build/mail/greenmail.pid)"
```

The spec in `tests/soffit` opens a page with a soffit, and needs the small soffit beside it. It's skipped
without that soffit. `deploy.sh` also writes new random keys for the tokens into the settings of the deployed
portal. `./gradlew tomcatConfig` takes them out:

```console
tests/soffit/deploy.sh .gradle/tomcat   # then start Tomcat again
SOFFIT=required npx playwright test --config=tests/uportal-pw.config.ts tests/soffit
```

[Apereo uPortal]: https://www.apereo.org/projects/uportal
[uPortal 5.0 Manual]: https://uPortal-Project.github.io/uPortal
[Oracle JDK 21]: https://www.oracle.com/java/technologies/downloads/#java21
[Corretto 21]: https://docs.aws.amazon.com/corretto/latest/corretto-21-ug/downloads-list.html
[Eclipse Temurin 21]: https://adoptium.net/temurin/releases/?version=21
[Azul Zulu 21]: https://www.azul.com/downloads/?version=java-21-lts&package=jdk
[Git Client]: https://git-scm.com/downloads
[fnm]: https://github.com/Schniz/fnm
[mise]: https://mise.jdx.dev/
[Upgrading to uPortal 6.0]: https://github.com/uPortal-Project/uPortal/blob/master/docs/UPGRADING-6.0.md
[Which Tomcat for which uPortal]: https://github.com/uPortal-Project/uPortal/blob/master/docs/UPGRADING-6.0.md#which-tomcat-for-which-uportal
[Apache Tomcat Servlet Container]: https://tomcat.apache.org/
[Maven Central]: https://search.maven.org/
[HSQLDB]: http://hsqldb.org/
[Playwright]: https://playwright.dev/
[GreenMail]: https://greenmail-mail-test.github.io/greenmail/
