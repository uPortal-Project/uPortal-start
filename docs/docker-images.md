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
* **Memory.** Give it 2 GB or more. The heap gets half of the container's memory, and the portal needs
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

The portal image contains every webapp that is deployed, also those for tests and administration. Name
the ones that you don't want in `gradle.properties` or with `-P`:

```console
./gradlew dockerBuildImageWeb "-PdockerImageWithoutWebapps=manager host-manager pluto-testsuite"
```

A name that isn't deployed fails the build. Pages with a portlet from a webapp that you left out show an
error in its place, so take the portlet out of your data too.

## Keep them up to date

* **Java and the base image.** The Dockerfiles have the digest of the base image. Renovate proposes the
  new one when it is out.
* **The packages of the operating system.** The build updates them, because the base image can be weeks
  old. Docker keeps that step from the last build, so build with `-PdockerNoCache` to take new updates.
  Rebuild a published image at least once a week. A later build of the same commit can have newer
  packages, and its bill of materials says which.
* **The check for vulnerabilities.** `tests/docker/scan.sh <image>` fails when an update fixes a high or critical
  vulnerability in the packages of the operating system. With `--libraries` it also looks at the
  libraries of the webapps. It doesn't know the JDK, whose fixes come with the base image. It prints no
  findings unless you add `--details`. Don't use that in a public CI.
* **What is in an image.** `tests/docker/scan.sh --sbom <file> <image>` writes a bill of materials in
  the CycloneDX format.

The workflow `Docker images` does all this every night, on amd64 and on arm64, if it is on the default
branch. It builds the images,
checks them with `tests/docker/check-images.sh`, scans their base layers and writes the bills of
materials. It publishes nothing.

An image for both architectures needs a build on each of them, or an emulator. The webapps are the same
files on both.
