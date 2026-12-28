# Jakarta WAR transform

uPortal 6 runs on Tomcat 11, where the servlet, JSP and EL APIs are in `jakarta`
packages. The portlet WARs that uPortal-start bundles, and most portlets that sites build, are
compiled against the `javax` names and will stay that way upstream. ADR 0011 in uPortal decided
that uPortal-start transforms them from `javax` to `jakarta` when it builds the overlays. This
page describes that step, which every build for uPortal 6 runs.

## The packages it renames

The step runs [Tomcat's Jakarta EE migration tool](https://github.com/apache/tomcat-jakartaee-migration)
on a WAR, with a narrow profile. It renames these packages and nothing else:

| `javax` | `jakarta` |
| --- | --- |
| `javax.servlet` (and `javax.servlet.jsp`, JSTL's `javax.servlet.jsp.jstl`) | `jakarta.servlet` |
| `javax.el` | `jakarta.el` |
| `javax.websocket` | `jakarta.websocket` |
| `javax.security.auth.message` | `jakarta.security.auth.message` |

Tomcat provides these APIs to every webapp. The step leaves every other `javax` package alone:

* `javax.portlet` stays, because the portal provides the Portlet 2.0 API in `shared/lib`,
  compiled against `jakarta.servlet`. In that API only the methods for cookies use a Servlet type.
* `javax.persistence`, `javax.mail`, `javax.transaction` and `javax.xml.bind` stay. The WARs that
  use them package those APIs, and Hibernate 3 to 5 inside the WARs reads them under the `javax`
  names. The tool's own `TOMCAT` profile renames all of `javax.persistence`, `javax.ejb` and
  `javax.mail`, `javax.transaction` except `javax.transaction.xa`, and the JSR-250 annotations.
  The step uses its own profile for that reason.
* `javax.annotation` stays too, and that needs `shared/lib` to provide it. Tomcat 9 gave every
  webapp the JSR-250 API (`javax.annotation.Resource`, `PostConstruct`, `PreDestroy`) from its own
  `lib`. Tomcat 11 gives only `jakarta.annotation`. A WAR that doesn't package
  `javax.annotation-api` then loses `@Resource` and `@PostConstruct` without an error, because Spring
  doesn't register the processor for them when it can't see the API. On 5.17, FeedbackPortlet,
  ResourceServingWebapp, basiclti-portlet, cas-proxy-test-portlet, esup-filemanager and
  pluto-testsuite package no such API, and esup-filemanager injects with `@Resource`. So
  `tomcatConfig` puts `javax.annotation-api` 1.3.2
  (`javaxAnnotationApiVersion`, untransformed) in `shared/lib`, and fails if it isn't there. A
  site that fills `shared/lib` itself adds it. The report says when a WAR uses these annotations
  without the API.

The tool rewrites class files (constant pool names and string constants), descriptors (`web.xml`,
`web-fragment.xml`), TLDs, JSPs, tag files, properties and XML files, and service files under
`META-INF/services`, whose names it also renames. It drops the signature of each jar it changes. A
jar it doesn't change keeps its signature.

The step doesn't take the tool's word for the result. It reads the input and the output WAR
again, nested jars included, and writes a report:

* which jars changed, and how many classes and other files in each;
* each descriptor, TLD, JSP, service and properties file that changed;
* each jar it excluded, and why;
* each file a webapp reads at run time (classes, JSPs, TLDs, XML, properties, service files, and
  any text file of the WAR itself, such as a JSP include named `.inc`) that still uses a renamed
  `javax` name. Such a file fails the step unless an exclude accepts it. A failed step leaves no
  WAR in `build/jakarta`;
* what needs a person to look at it: a WAR that uses JSR-250 annotations without the API, uPortal
  jars inside the WAR, jars that bundle the servlet, EL, WebSocket or portlet API, which the WAR
  shouldn't carry, excluded jars that still use the old names, and signature files it dropped;
* the jars that the tool's own default excludes copied unchanged (the tool knows them to have no
  Java EE references). The report still checks them;
* the other `javax` APIs each jar uses, which stay as they are.

## The bundled overlays

```bash
./gradlew :overlays:CalendarPortlet:jakartaWar
./gradlew assemble      # every overlay but uPortal
```

Each overlay's transformed WAR is `overlays/<name>/build/jakarta/<name>.war`, and its report is
`overlays/<name>/build/reports/jakarta-transform.txt`. The input is the WAR that `tomcatDeploy`
deploys, after the Pluto assembler for the portlets. The uPortal overlay is left out: uPortal moves
to `jakarta` in its source.

`tomcatDeploy` deploys the transformed WARs. `shared/lib` and the data tools (`dataInit`,
`dataImport` and `dataExport`) use uPortal's own build of the portlet API and the `jakarta.servlet`
API.

`uPortalVersion` turns the transform on and off. uPortal 6 runs on `jakarta.servlet`. For a released
uPortal 5, such as 5.17.9 or a site's own 5.17.9-uni1, the overlays don't have the task. `tomcatDeploy` then deploys the `javax`
WARs, and `tomcatInstall` installs Tomcat 9 (`javaxTomcatVersion`) in place of Tomcat 11
(`tomcatVersion`). With a suffix, a version counts as uPortal 5 up to 5.17.9. `-PjakartaTransform` and
`-PjakartaTransform=false` override the choice.

`tomcatDeploy`, `tomcatConfig` and `deployPortletApp` stop when the installed Tomcat has the other
Servlet API or an older one, such as Tomcat 10.1, as after an update of a checkout. Run `./gradlew tomcatInstall tomcatDeploy` then. It
replaces the Tomcat directory, with its logs, webapps and `portal/`. That is the default `portal.home`, so
keep a copy of a file that you changed there, such as `uPortal.properties`.

## Your own code in the uPortal overlay

A class, jar or JSP that you add to `overlays/uPortal` must use `jakarta.servlet`. The step doesn't
transform that overlay. `tomcatDeploy` warns about each file in its WAR that still has one of the old
names, and `./gradlew :overlays:uPortal:javaxNames` does the same without a deployment. The list is in
`overlays/uPortal/build/reports/javax-names.txt`. It leaves out the libraries of uPortal that have such
names in classes that uPortal doesn't use. They are in the excludes file, under `uPortal`. It looks for the packages in the table above only.
UPGRADING-6.0 in uPortal lists the others that your code has to change, such as `javax.persistence`.

## Your own portlet WARs

```bash
./gradlew deployPortletApp -Dwarpath=/path/to/MyPortlet.war
```

This transforms the WAR and deploys it, and writes `build/reports/jakarta-transform-MyPortlet.txt`. To
transform a WAR without deploying it:

```bash
./gradlew jakartaTransformWar -PjakartaWar=/path/to/MyPortlet.war
```

This runs the same step on any WAR or jar. It writes `build/jakarta/MyPortlet.war` and
`build/reports/jakarta-transform-MyPortlet.txt`, and fails as the overlay step does. Deploy the
transformed WAR in place of the original when you copy WARs to a server yourself. A WAR
that has the Servlet API inside, such as `WEB-INF/lib/servlet-api.jar`, can fail the step. Take that jar
out, because Tomcat provides the API. The portlet's source and its build stay as they are: a
portlet built for uPortal 6 still compiles against `javax.portlet` and `javax.servlet`.

## Excludes

`overlays/jakarta-transform-excludes.txt` lists what the step leaves alone, one line each:

```text
webapp | jar glob | reason
```

* `webapp` is a glob on the overlay's name, or on the file name without `.war` or `.jar` for
  `jakartaTransformWar` (`MyPortlet`). `*` matches every WAR.
* `icu4j-2.6.1.jar` names a jar in the WAR (`*` and `?` work). The tool copies it unchanged.
  Exclude a jar when the tool can't read it, or when it must keep the `javax` names, and say why
  in the reason.
* `ehcache-2.*.jar!/rest-management-private-classpath/*` names files inside a jar. The tool still
  transforms the jar, and the report accepts that those files keep a `javax` name. Use this for
  files that nothing loads in your deployment, and say why.
* `!/WEB-INF/old.inc` does the same for a file of the WAR itself.

The task refuses a line without a reason, and it warns about an exclude that doesn't match any
jar or file in the WAR. The report marks that exclude `UNUSED`.

## The choice of the tool and the profile

The step runs `jakartaee-migration` through its Java API, because its command line can't take a profile
of our own. `NarrowProfile` in `buildSrc` (`org.apereo.portal.start.jakarta`) has the four packages.
The alternatives were tried on the 14 WARs that uPortal-start had at the time:

* **The tool's own profiles** don't fit. `SERVLET` leaves `javax.el` and `javax.websocket` behind, and
  `EE` renames every Java EE package. `TOMCAT` also renames the packages that the WARs bring
  themselves: in a portlet with Hibernate, 72 to 838 more classes then name `jakarta.persistence`.
* **Eclipse Transformer 1.0.0** left old names in 1 to 8 jars of every WAR. It doesn't rewrite a
  generic signature that starts with type parameters, such as the one of `WebUtils.getNativeRequest`
  in Spring. The code links, but reflection on such a method fails with a `TypeNotPresentException`.
  With Tomcat's tool and the narrow profile, all files that are read at run time had the new names,
  after 4 to 10 seconds for each WAR.
* **Tomcat's `legacyAppBase`**, which transforms a WAR when Tomcat deploys it, can't take a profile or
  excludes. One class file in `icu4j-2.6.1.jar` that the tool can't read stops the whole WAR.

`WarTransformTest` guards the profile and the report (`./gradlew :buildSrc:test`).

The build accepts the tool's jar only with the SHA-256 in `jakartaeeMigrationSha256`, which the task
`verifyMigrationTool` checks in every build. To update the tool, change `jakartaeeMigrationVersion` and
that hash together. Then transform every overlay and compare the reports.

## Limits of the transform

Apart from `javax.annotation` (above), renaming the packages broke none of the bundled portlets.
Some of them failed on Tomcat 11 because they use APIs that newer Servlet and JSP versions removed.
[Libraries in the overlays](overlay-libraries.md) describes the fixes and `removedApiScan`, which
looks for such uses before the transform.

The `web.xml` of WebProxyPortlet 2.4.1 and of esup-filemanager 4.0.0 declare a Servlet version that
their XML namespace doesn't have. Tomcat accepts that by default. It refuses them when a site turns on
`xmlValidation`, on `javax` as well.

## Checking a transformed WAR on Tomcat 11

`tests/jakarta/deploy-check.sh` deploys transformed WARs on a standalone Tomcat 11, without a
portal. For each one it reports whether the context started, whether each servlet initialized
(`PortletServlet` included), whether the classes named in `portlet.xml` and `web.xml` and every class
in `WEB-INF/classes` load with their members, and whether the JSPs compile with Tomcat's JspC.
It also reports whether each webapp sees `javax.annotation`, and whether Spring's root context
registered its annotation processor. `VALIDATE=1` also has Tomcat validate `web.xml`,
`web-fragment.xml` and the TLDs against their schemas.

```bash
./gradlew portalInit   # the database, portal.home, shared/lib and the transformed WARs
JAVA_HOME=/path/to/jdk-21 PORTAL_HOME=.gradle/tomcat/portal ANT_JAR=/path/to/ant-1.10.15.jar \
    tests/jakarta/deploy-check.sh tomcat-11.0.30.tar.gz .gradle/tomcat/shared/lib \
    overlays/*/build/jakarta/*.war
```

Tomcat's JspC needs Apache Ant's `ant.jar` (`org.apache.ant:ant` on Maven Central), which isn't in
Tomcat's download. Get the Tomcat archive from Maven Central too (`org.apache.tomcat:tomcat`). Check
each download against the checksum Maven Central publishes next to it before you use it:

```bash
echo "$(curl -s <url>.sha512)  tomcat-11.0.30.tar.gz" | sha512sum -c    # Tomcat publishes SHA-512
echo "$(curl -s <url>.sha1)  ant-1.10.15.jar" | sha1sum -c               # Ant and the APIs, SHA-1
```

Without `PORTAL_HOME`, the portlets that read their database settings from `global.properties`
don't start.

Results are in `build/jakarta-deploy-check/summary.txt`, with each webapp's details and log
lines in `build/jakarta-deploy-check/results/`. The check fails when a context doesn't start, a
servlet is unavailable, a webapp can't see `javax.annotation`, or a class or JSP fails because of
a `javax` or `jakarta` container API.
It lists other JSP errors without failing. Compare those with Tomcat 9's JspC on the `javax` WAR.
Without a portal, nothing renders a portlet: `PortletServlet` starts and waits for the portal to
register it. The Playwright specs render the portlets.
