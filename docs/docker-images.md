# Docker images

`./gradlew dockerBuildImages` builds three images from the assembled Tomcat (README, "Creating a Docker
Image"). They run on amd64 and arm64.

| Image | For | Base | User |
| --- | --- | --- | --- |
| `apereo/uportal` | The portal | Temurin 25 JRE on Ubuntu | 1000 |
| `apereo/uportal-cli` | Gradle tasks, such as import and export | Temurin 21 JDK on Ubuntu | root |
| `apereo/uportal-demo` | A portal with its own database, to try out | the CLI image | 1000 |

The CLI image has a JDK 21, because `gradle/gradle-daemon-jvm.properties` sets that version for the
Gradle daemon. uPortal itself supports Java 21 and 25.

**Passwords.** The images contain the settings of `.gradle/tomcat/portal`, and the CLI and demo images
also `gradle.properties`. Anybody who can pull an image can read them. Build a shared image with the
quickstart settings, and mount your own directory with `PORTAL_HOME` when you run it.

## Run the portal image

```console
docker run -d -p 8080:8080 --memory 2g \
    -v /etc/uportal:/settings:ro -e PORTAL_HOME=/settings \
    --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp --tmpfs /tomcat/temp --tmpfs /tomcat/work --tmpfs /tomcat/logs \
    --tmpfs /tomcat/webapps/uPortal/WEB-INF/index \
    apereo/uportal
```

`/etc/uportal` stands for your copy of `portal.home`, readable for the user of the container.

* **Files.** The portal writes only to the five directories that the example mounts with `--tmpfs`. The
  read-only file system is optional. Without the index directory uPortal doesn't start, while Tomcat runs
  on and answers 404.
* **User.** The image runs as user 1000. Any other user works too.
* **Memory.** 2 GB is the least, enough to try it out. Give it 3 or 4 GB in production: with 12 people for
  some minutes, one instance used 1.76 of 2 GB. The heap gets half of the container's memory, and the portal needs
  about 700 MB beside the heap. With 1 GB it was killed at its start. `-Xmx` in `CATALINA_OPTS` sets a
  heap size of your own.
* **Logs.** The files in `/tomcat/logs` are gone with the container, and with `--tmpfs` they count as
  its memory. Mount a volume to keep them.

The demo image needs a writable file system, because Gradle builds in it.

## Outside of Docker

`setenv` no longer limits the heap to 512 MB. Without `-Xmx` in `CATALINA_OPTS`, the JVM takes up to a
quarter of the machine's memory. If the machine also runs other programs, or has less than 2 GB, set `-Xmx` yourself. The same
holds for the demo image.

## Leave webapps out

The portal image contains every webapp that is deployed, unless you list it in
`dockerImageWithoutWebapps`, in `gradle.properties` or with `-P`. A production site usually leaves these
out:

| Webapp | What it is |
| --- | --- |
| `manager`, `host-manager` | Tomcat's own administration |
| `pluto-testsuite` | Tests of the portlet container |
| `cas-proxy-test-portlet` | A test of CAS proxy tickets |

```console
./gradlew dockerBuildImageWeb \
    "-PdockerImageWithoutWebapps=manager host-manager pluto-testsuite cas-proxy-test-portlet"
```

A name that isn't deployed fails the build. Pages with a portlet from a webapp that you left out show an
error in its place, so take the portlet out of your data too.

## Build your own images and keep them up to date

Build your own portal and CLI images, with your overlays, your portlets and your settings, and put them
into your own registry. uPortal-start has the three Dockerfiles, in `docker/`, and the Gradle tasks.

The project publishes only the demo image (see "The demo image" below).

Rebuild at least once a week, and when the scan fails:

1. Take over the new digest of the base image. The Dockerfiles have it in their `FROM` lines, and Renovate
   proposes the new one when it is out. It also brings the fixes for Java.
2. Build with `./gradlew dockerBuildImages -PdockerNoCache`. The build updates the packages of the
   operating system, because the base image can be weeks old. Without `-PdockerNoCache`, Docker can keep
   that step from your last build.
3. Scan your image: `tests/docker/scan.sh registry.example.edu/uportal:6.0.0`. It fails when an update
   fixes a high or critical vulnerability in the packages of the operating system. With `--libraries` it
   also looks at the libraries of the webapps. It doesn't know the JDK. It prints the findings only with
   `--details`. Don't use that in a public CI.
4. Keep a list of what is in the image, if you need one:
   `tests/docker/scan.sh --sbom uportal.cdx.json registry.example.edu/uportal:6.0.0` writes it in the
   CycloneDX format. A later build of the same commit can have newer packages.

The scan needs the image in your local Docker, so pull it first if you built it elsewhere.

The workflow `Docker images` checks the Dockerfiles every night, on amd64 and on arm64, if it is on the
default branch. It builds the images, runs `tests/docker/check-images.sh` and scans their base layers.

An image for both architectures needs a build on each of them, or an emulator. The webapps are the same
files on both.

## The demo image

`apereo/uportal-demo` on Docker Hub is for trying uPortal out. From 6.0 on, a release publishes it for
amd64 and arm64. Don't run it in production. Everybody knows its accounts, such as `admin` with the password
`admin`. Its database is deleted with the container.

```console
docker run --rm -p 8080:8080 apereo/uportal-demo:6.0.0
```

It fills its database first, which takes a few minutes. Then open <http://localhost:8080/uPortal>.

A version such as `6.0.0` doesn't change once it is published. `latest` is the highest version.

To check that an image comes from uPortal's own release workflow, run this with the [GitHub CLI][], after
`gh auth login`:

```console
gh attestation verify oci://index.docker.io/apereo/uportal-demo:6.0.0 \
    --repo uPortal-Project/uPortal-start \
    --signer-workflow uPortal-Project/uPortal-start/.github/workflows/publish-demo-image.yml \
    --source-ref refs/tags/v6.0.0 --deny-self-hosted-runners
```

It fails if somebody else built the image, or if it comes from a branch and not from the tag. If you know
the commit of the release, add `--source-digest <commit>`: a tag can move, and a commit can't. It doesn't say that the image has no vulnerability. With
`--predicate-type https://cyclonedx.org/bom` added, it checks the lists of what is in the image, one for
each architecture, and `--format json` prints them. Versions before 6.0 have no such signature.

[GitHub CLI]: https://cli.github.com/

## Licenses

The packages of the operating system have their own licenses, some of them the GPL, the JDK is under the
GPL 2 with the Classpath Exception, uPortal is under Apache 2.0, and the other libraries and portlets have
their own licenses.
