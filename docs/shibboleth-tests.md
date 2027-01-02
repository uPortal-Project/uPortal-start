# Tests with Shibboleth

`tests/shibboleth` signs people in with Shibboleth, as many universities do. The tests
use the real programs:

* Shibboleth's identity provider 5.3, which knows made-up people and asks for their password;
* Apache httpd with Shibboleth's service provider 3.6 (`mod_shib` and `shibd`) in front of the portal;
* the portal's Tomcat, which takes the user from httpd (`REMOTE_USER`).

uPortal's page about [`REMOTE_USER`](https://github.com/uPortal-Project/uPortal/blob/master/docs/implement/authentication/REMOTE_USER.md)
says how a site sets this up. The tests use the same settings.

## Running them

You need Docker with Compose v2, `openssl` and Python 3. The ports 8009, 8443 and 9443 must be free, and
the portal's own ports, such as 8080 for Tomcat. You can change those with `tomcatHttpPort` and its
neighbors in `gradle.properties`. The service provider uses the host's network. On Docker Desktop
(macOS, Windows), turn on host networking in its settings.

```console
    $ ./gradlew portalInit
    $ tests/shibboleth/start.sh                       # after portalInit, which deletes build/
    $ tests/shibboleth/configure.sh .gradle/tomcat
    $ ./gradlew tomcatStart                           # or tomcatStop tomcatStart
    $ SHIBBOLETH_OUT=$PWD/build/shibboleth PORTAL_BASE_URL=https://localhost:8443/uPortal/ \
          npx playwright test --config=tests/shibboleth-pw.config.ts
    $ tests/shibboleth/stop.sh
```

To look around yourself, open `https://localhost:8443/uPortal/` and accept the test certificate. The
people are `admin`, `student`, `shib-chemist`, `shib-names` and `shib-bare`. Everybody has the password
`at-the-idp`.

`start.sh` makes new keys, certificates, SAML metadata and an AJP secret each time and puts them in
`build/shibboleth`. None of them is in the repository. The names under `example.org` stand for the two
providers and are never looked up. `tomcatInstall`, `tomcatDeploy` and `tomcatConfig` undo
`configure.sh`.

The Integration workflow runs all specs at night, in the job "Shibboleth: hsqldb". The specs tagged
`@core` run on every push, at the end of the CAS job.

## The setup, and why

* **AJP between httpd and Tomcat.** uPortal reads the user from `getRemoteUser()`. `mod_proxy_ajp`
  sends the user and the attributes next to the headers of the request, and Tomcat's AJP connector
  hands them on. A browser can only send headers. `mod_proxy_http` has no such place, so a site would
  need headers and extra code in Tomcat to read them. Shibboleth's own documentation uses AJP for Java
  applications too.
* **The images of Internet2.** Internet2 publishes an image of each provider for the universities of
  InCommon and updates them often. A stand-in such as SimpleSAMLphp would test less. `compose.yaml`
  pins both by digest. Version 4 of the service provider came out in December 2026. The tests use
  3.6, which sites run today. Shibboleth is under the Apache License 2.0. The images also hold
  packages of their operating system under other licenses, such as the GPL. CI only pulls them for
  these tests. No uPortal release contains them.
* **Everybody signs in first.** httpd sends each visitor without a session to the identity provider.

## Covered

* A person signs in at the identity provider and gets their own name and tabs. The password in the
  portal's database doesn't work there.
* When the service provider's session has ended, a person signs in again and gets the page they asked
  for.
* A link to a tab or a portlet opens after signing in, with its parameters.
* A person whom the portal has never seen gets an account that keeps their changes.
* The name, mail address, `employeeType` and `eduPersonAffiliation` reach the portal. A PAGS group and
  its tab follow from one of them. Names keep their accents and scripts.
* Signing out ends the session at the portal, the service provider and the identity provider.
* Headers such as `REMOTE_USER`, `Remote-User` or `displayName` from a browser don't sign anybody in and
  don't change a person's attributes.

## Not covered

* A portal with a guest page and a Sign In button.
* A sign-out that starts at the identity provider or at another application.
* A discovery page for several identity providers, and metadata from a federation.
* User names with other characters than ASCII, and scoped names (`eppn`) as the user name.
* `mod_proxy_http`, `mod_jk`, nginx or IIS in front of Tomcat, and several Tomcats behind httpd.
* `autoCreateUsers=false`, which keeps out people who have no account.
* Real session timeouts. The tests delete the session's cookie instead.
