# Choosing how users sign in

uPortal-start can run the portal in one of two authentication modes, chosen with the `authMode`
Gradle property:

| `authMode`        | Sign In goes to                          | Needs                                    |
| ----------------- | ---------------------------------------- | ---------------------------------------- |
| `local` (default) | uPortal's own login form (`/p/login`)    | nothing beyond the portal                |
| `cas`             | the CAS server at `casServerUrl`         | a CAS server: the bundled CAS 8 container, or yours |

Local login is the default for demos and development. A fresh checkout signs users in with no
setup. A production portal should sign users in through the institution's single sign-on, with
`authMode=cas` or its own SSO configuration. uPortal's own `security.properties` defaults are
unchanged.

Both modes keep the URL login that scripts and tests use,
`/uPortal/Login?userName=student&password=student`: uPortal checks the password in its own
database (`SimpleSecurityContextFactory`) either way.

uPortal-start doesn't deploy a CAS server into the portal's Tomcat. The overlay for that,
`overlays/cas` with CAS 3.6, is removed. CAS runs as its own service, on a current version.

## Local login (the default)

Nothing to set up. `portalInit` (or `tomcatInstall`, which runs `tomcatConfig`) copies
`etc/portal/*.properties` into `portal.home`, and those defaults:

* turn off the CAS security context
  (`org.apereo.portal.security.provider.cas.CasAssertionSecurityContextFactory.enabled=false`);
* point the Sign In button at the login portlet
  (`org.apereo.portal.channels.CLogin.CasLoginUrl=${portal.context}/p/login`; the property
  keeps its historical name);
* send a guest who opens a page that needs a login to that form, with the page in a `refUrl`
  parameter, and open the page after signing in. A wrong password returns to the form, which says
  so (`login.refUrlEncoder=local`);
* send users back to the guest page when they sign out (`logout.redirect=`).

The quickstart users sign in with their user name as password: `admin`, `faculty`, `staff` and
`student`. Change or add local accounts with the portal's User Administration, or import `user`
entity files with `dataImport`.

## CAS with the bundled development server

`docker/cas` runs the official [Apereo CAS image](https://hub.docker.com/r/apereo/cas)
(`apereo/cas:8.0.2`, pinned by digest in `docker/cas/compose.yaml`) with Docker Compose:

* plain HTTP on port `casHttpPort` (8090), at `http://localhost:8090/cas`;
* the quickstart users from a static user store (`cas.authn.accept.users` in
  `docker/cas/config/cas.properties`), with the same passwords as in the portal database. A user
  added to the portal later is not known to this CAS: add them there too. The
  `cas-first` users are for a spec that signs in somebody the portal has never seen;
* one service definition (`docker/cas/services/uPortal-1001.json`) that lets any URL on
  `localhost` use CAS and ask for proxy tickets.

It needs Docker with Compose v2. The container shares the host's network, so that CAS can call the
portal's proxy-granting ticket callback on `localhost`; on Docker Desktop (macOS, Windows) turn on
host networking in its settings.

```console
    $ ./gradlew casStart                       # waits until CAS answers
    $ ./gradlew -PauthMode=cas portalInit       # or tomcatInstall / tomcatConfig on an existing portal
    $ ./gradlew tomcatStart
    ...
    $ ./gradlew casStop
```

Keep `authMode=cas` in `gradle.properties` rather than passing `-P` to every command: any later
`tomcatInstall` or `tomcatConfig` without it writes the local-login settings back.

With `authMode=cas`, `tomcatConfig` appends two files to the copies in `portal.home`:

* `etc/cas/global.properties`: `cas.protocol`, `cas.server` and `cas.context`, split from
  `casServerUrl`. uPortal builds `cas.protocol.server.context` from them, and portlets such as
  esup-filemanager read them too;
* `etc/cas/uPortal.properties`: turns on the CAS security context and the proxy-granting ticket
  callback at `/uPortal/CasProxyServlet`. Sign In goes to
  `<casServerUrl>/login?service=<portal>/Login`, and logout goes through
  `<casServerUrl>/logout?service=<portal>/`.

Later lines of a properties file win. These settings override the local-login defaults above
them.

### Proxy tickets

`overlays/uPortal/src/main/resources/properties/contextOverrides/overridesContext.xml` turns on
uPortal's `casTicketUserInfoService`, which uPortal itself leaves commented out. It gives portlets
that request the `casProxyTicket` user attribute a proxy ticket for their own URL. The *Portlet CAS
Test* portlet (`/uPortal/p/portlet-cas-test`, from `cas-proxy-test-portlet`) shows the result:
"Proxy ticket validated" in CAS mode; with local login, "No proxy ticket in UserInfo map", since
there is no CAS session to get one from. Each render of such a portlet costs a round trip to CAS.

## CAS with your own server

Adopters who already run CAS keep using it. Put `authMode=cas` and your `casServerUrl` in
`gradle.properties` and run `tomcatConfig` (`tomcatInstall` and `portalInit` include it):

```properties
authMode=cas
casServerUrl=https://cas.example.edu/cas
```

Do not run `casStart`. If nobody signs in with a password stored in the portal, turn the local
password check off in production, in `etc/portal/uPortal.properties`:

```properties
org.apereo.portal.security.provider.SimpleSecurityContextFactory.enabled=false
```

The URL login that scripts and the Playwright specs use needs it, so keep it on in development and
test portals.

On the CAS side:

* register the portal as a CAS service matching `https://portal.example.edu/uPortal/Login`, the
  `service` the portal sends. With proxy tickets, the service must match the portlets' URLs too;
* for proxy tickets, allow proxying with a callback on `https://portal.example.edu/uPortal/CasProxyServlet`.
  CAS must be able to reach that URL, and production CAS servers call back only over HTTPS;
* for the logout redirect back to the portal, set `cas.logout.follow-service-redirects=true`.

If you used to customise the bundled CAS (`overlays/cas`), move those changes to your CAS server.
What was special to that overlay:

* `cas.ticketValidationFilter.encodeServiceUrl=false` was only for CAS 3.6. Leave it at uPortal's
  default (`true`).
* The CAS data source in `deployerConfigContext.xml` (MOD-I85) is gone: the portal and its
  database no longer depend on a CAS that reads the portal's tables.
* CAS 3.6 accepted `logout?url=`. CAS 5 and later use `logout?service=` and follow it only with
  `cas.logout.follow-service-redirects=true`.

To change one of the CAS settings, edit `etc/cas/uPortal.properties` (or `etc/cas/global.properties`)
rather than `etc/portal/uPortal.properties`: the CAS block is appended after the latter, so it wins.

## Tests

The Playwright specs read `AUTH_MODE` (`local` unless it is `cas`) and `CAS_BASE_URL` (default
`http://localhost:8090/cas/`), and drive the login form of that mode:

```console
    $ npx playwright test --config=tests/uportal-pw.config.ts                     # local login
    $ AUTH_MODE=cas npx playwright test --config=tests/uportal-pw.config.ts \
          tests/ux/auth tests/ux/portlets/cas-proxy-test.spec.ts                   # against CAS
```

`tests/cas-away` signs people in while the portal can't check their tickets at CAS: CAS doesn't
answer, answers with an error or with something else, or refuses the connection.
`cas-validation.mjs` stands between the portal and CAS for these checks only, and the browser still
signs in at CAS itself. The CAS job of the Integration workflow runs the spec after the others.

```console
    $ node tests/cas-away/cas-validation.mjs &
    $ tests/cas-away/configure.sh .gradle/tomcat     # then restart Tomcat
    $ AUTH_MODE=cas CAS_VALIDATION_CONTROL_URL=http://127.0.0.1:8092/ \
          npx playwright test --config=tests/uportal-pw.config.ts --workers=1 tests/cas-away
```

The specs in `tests/directory` need an LDAP directory next to CAS, and one worker. The job "Directory
and CAS: hsqldb" of the Integration workflow sets both up and runs them at night. Its steps work on
your own machine too.

`tests/directory/smartldap-groups.spec.ts` is the exception: it runs against a real OpenLDAP, not
CAS, and signs a person in through the portal's own LDAP. It checks that a SmartLDAP group gives the
person a tab and a portlet, directly (`cn=chemists`) and through a group in a group
(`cn=scientists`), and that a wrong password is refused. `tests/directory/openldap/start.sh` runs
slapd with the memberof overlay, so the person's `memberOf` is computed by the server rather than
written into the LDIF. The job "SmartLDAP groups: hsqldb" runs the spec in the core set, once for
each way SmartLDAP reads a person's groups. To run it against a deployed portal yourself (needs
`slapd` and `ldap-utils`, e.g. `apt-get install slapd ldap-utils`):

```console
    $ tests/directory/openldap/start.sh /tmp/slapd 1390 portal           # a real slapd on 1390
    $ LDAP_USER="cn=portal,dc=example,dc=edu" \
          tests/directory/configure.sh .gradle/tomcat memberOf           # point the portal at it
    $ ./gradlew tomcatStop tomcatStart                                   # apply the configuration
    $ SMARTLDAP_DIRECTORY=1 \
          npx playwright test --config=tests/uportal-pw.config.ts \
          tests/directory/smartldap-groups.spec.ts
```

Run `configure.sh .gradle/tomcat members` and restart to check the other way. To watch a seeded
fault turn the first test red, take the person out of the group: delete the memberOf mapping from
`directoryContext.xml`, or in the directory delete the person's `member` line from `cn=chemists`;
with `personGroupsFrom=memberOf` both the direct and the group-in-group tab go together.

The tests under "the directory changes while the portal runs" run nightly, in the job "SmartLDAP groups,
live changes: hsqldb". A person joins and leaves a group, slapd stops and starts, and its answers hang,
are slow or are cut. `tests/directory/openldap/control.mjs` runs slapd and a proxy to it, and changes
them when the spec asks. `LDAP_REFRESH` makes the portal forget the groups after 5 seconds. To run these
tests yourself:

```console
    $ node tests/directory/openldap/control.mjs /tmp/slapd 1390 1392 portal &
    $ LDAP_URL=ldap://localhost:1391 LDAP_USER="cn=portal,dc=example,dc=edu" LDAP_REFRESH=5 \
          tests/directory/configure.sh .gradle/tomcat members
    $ ./gradlew tomcatStop tomcatStart
    $ SMARTLDAP_DIRECTORY=1 SLAPD_CONTROL_URL=http://localhost:1392/ \
          npx playwright test --config=tests/uportal-pw.config.ts \
          -g "directory changes while the portal runs" \
          tests/directory/smartldap-groups.spec.ts
```

They need `members`. With `memberOf`, a person's groups come with their attributes, so the tabs are gone while
the directory is away. On Ubuntu, AppArmor lets slapd
use only the system's directories. If it can't start, run
`sudo apparmor_parser -R /etc/apparmor.d/usr.sbin.slapd` first, as the job does.

With the same setup, `tests/directory/smartldap-admin.spec.ts` uses a SmartLDAP group in the admin pages. An
administrator finds it by its `cn` or DN, can't change it, and gives it a portlet and a permission. The
group page says "No Members" unless `ldap.smartLdap.displayPersonMembers` is `true`.

`tests/directory/person-attributes.spec.ts` checks what the portal knows about people from an LDAP
directory: their attributes at sign-in, a lookup of somebody else and a search. One source reads people
with a `uid`, and one reads accounts as Active Directory has them. Both are written
as for uPortal 5.17, which still works in 6.0. The core set runs it with
`openldap/start.sh`, and the nightly job with `control.mjs`, which stops slapd for the last test. To run it
yourself, with `control.mjs` running as above:

```console
    $ LDAP_URL=ldap://localhost:1391 LDAP_USER="cn=portal,dc=example,dc=edu" LDAP_REFRESH=5 \
          LDAP_ATTRIBUTES=1 tests/directory/configure.sh .gradle/tomcat members
    $ ./gradlew tomcatStop tomcatStart
    $ LDAP_ATTRIBUTES=1 SLAPD_CONTROL_URL=http://localhost:1392/ \
          npx playwright test --config=tests/uportal-pw.config.ts \
          tests/directory/person-attributes.spec.ts
```

A portal that starts while the directory is away doesn't know the SmartLDAP groups yet.
`tests/directory/smartldap-restart.spec.ts` checks that an administrator can save a portlet then, and that
the group still has it afterwards. Run it with `SMARTLDAP_RESTART=before`, stop Tomcat and slapd
(`curl -X POST http://localhost:1392/stop`), start Tomcat, and run it with `SMARTLDAP_RESTART=after`.

`tests/directory/large-directory.spec.ts` runs at night with 50,000 people, a group of 40,000 of them and
2,000 courses in 100 departments. It needs `personGroupsFrom=members`, because slapd fills no `memberOf`
when it loads so many people at once. To run it yourself:

```console
    $ node tests/directory/openldap/large-ldif.mjs > /tmp/large.ldif
    $ LDAP_LDIF=/tmp/large.ldif tests/directory/openldap/start.sh /tmp/slapd-large 1490
    $ LDAP_URL=ldap://localhost:1490 LDAP_USER="cn=reader,dc=example,dc=edu" LDAP_REFRESH=900 \
          LDAP_ATTRIBUTES=1 tests/directory/configure.sh .gradle/tomcat members
    $ ./gradlew tomcatStop tomcatStart
    $ LARGE_DIRECTORY=1 npx playwright test --config=tests/uportal-pw.config.ts \
          tests/directory/large-directory.spec.ts
```

A site has longer times. With the default settings, a person gains or loses a tab after a change in the
directory as follows (the first row's new sign-in is measured, the rest is worked out from the settings):

| `personGroupsFrom` | At a new sign-in       | In an open session                 |
| ------------------ | ---------------------- | ---------------------------------- |
| `memberOf`         | at once                | after up to 2 hours and 20 minutes |
| `members`          | after about 15 minutes | after up to 2 hours and 20 minutes |

SmartLDAP reads the groups again when somebody asks for them after 15 minutes
(`groupsTreeRefreshIntervalSeconds`). It does so in the background, so that first request still gets the
old groups. If it is a sign-in, that session can keep them for as long as an open one. A group that is new
in the directory needs this too, also with `memberOf`.

A sign-in empties the caches of that person, for their open sessions too. Without one, the attributes are
cached for 15 minutes, the groups of a person for 5 minutes and the layout for 2 hours, or until nobody
has read it for 15 minutes.

The same job checks encrypted connections with `tests/directory/secure-ldap.spec.ts`, once with an
`ldaps://` address and once with StartTLS. slapd refuses each password on a connection that isn't encrypted.
With a certificate that the portal trusts, a person signs in and has their attributes. If the certificate is from an unknown CA, for
another host or expired, the portal refuses the connection and `portal.log` has the reason. To run it
yourself, with `control.mjs` running as above:

```console
    $ curl -X POST http://localhost:1392/certificate/good
    $ LDAP_URL=ldaps://localhost:1636 LDAP_USER="cn=portal,dc=example,dc=edu" LDAP_REFRESH=5 \
          LDAP_TRUST=/tmp/slapd/tls/trust.p12 tests/directory/configure.sh .gradle/tomcat members
    $ ./gradlew tomcatStop tomcatStart
    $ SECURE_LDAP=1 SLAPD_CONTROL_URL=http://localhost:1392/ \
          npx playwright test --config=tests/uportal-pw.config.ts tests/directory/secure-ldap.spec.ts
```

For StartTLS, use `LDAP_URL=ldap://localhost:1390 LDAP_STARTTLS=1`. uPortal has no setting for StartTLS.
`tests/directory/startTlsContext.xml` shows the beans that a site needs for it. `ldaps://` needs only the
address and a CA that Java trusts.

`tests/grouper` checks that a Grouper group gives its members a tab, that people who are removed lose
it, and that people can still sign in while Grouper hangs. The portal talks to
`tests/grouper/grouper-ws.mjs`, a small program that answers like Grouper's web services, so this
says nothing about a real Grouper server. The job "Grouper: hsqldb" runs it at night. The comment at
the top of `tests/grouper/grouper-group.spec.ts` says how to run it on your own machine.

`tests/shibboleth` signs people in with a real Shibboleth identity provider and Apache httpd in front
of the portal. [Tests with Shibboleth](shibboleth-tests.md) says how to run it.

`playwrightRun` passes `authMode` on as `AUTH_MODE`. CI runs the whole suite with local login. The
Integration workflow also runs the auth and proxy ticket specs against the CAS container, then
stops CAS and requires the auth spec to fail.
