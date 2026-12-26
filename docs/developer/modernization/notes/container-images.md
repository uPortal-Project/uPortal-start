# The Docker images on Java 25 and without root

Branch `build/container-images` in uPortal-start, on `feat/uportal-6` at `45b4e6dab`. uPortal has no
branch of that name. `docs/docker-images.md` describes the images.

## What wasn't tested

* `setenv.bat`. I have no Windows here.
* The integration workflow with the new heap default. Its cluster job runs two Tomcats on one runner.
* A database other than HSQLDB with these images.
* Whether Renovate waits a week for a new digest of the scanner's tag, as it does for a new version.
* Graviton, Cobalt and Ampere. The arm64 results are from GitHub's runner.

## Decisions

* The portal image has a JRE 25. The CLI and demo images keep the JDK 21, because
  `gradle/gradle-daemon-jvm.properties` sets it and `buildSrc` is compiled when a container starts.
* Every user can write to the directories that the portal writes to. Docker gives a `--tmpfs` to root
  and copies only the mode of the directory below it. With an owner in place of the mode, the image's
  own user couldn't write.
* The files get their mode in a stage of their own. `COPY --chmod` needs BuildKit, and the Gradle plugin
  uses Docker's older builder.
* The build doesn't print the names of the packages that it updates, and the scan prints only whether an
  image passes. The logs of this repository are public.
* `Docker images` runs every night, so there is no weekly workflow.
* Sites build their own portal and CLI images, because of their overlays, portlets and settings. Whether
  a demo image of 6.0 is published isn't decided, so there is no workflow for it.
* The default image keeps every webapp.

## The start, with and without a cache

Neither the AOT cache of Java 25 nor a CDS archive is in the image. Seconds from `docker run` to the
first page of a guest, the median of 4 starts in turns, with 2 GB of memory. Compare the numbers of one
column only.

| Image | Xeon, 2 | Xeon, 4 | EPYC 7763, 2 | EPYC 7763, 4 | Neoverse-N2, 2 | Neoverse-N2, 4 |
| --- | --- | --- | --- | --- | --- | --- |
| Before: JDK 21, `-Xmx512m` | | | 72.0 | 47.0 | 53.4 | 39.3 |
| Now: JRE 25 | 50.0 | 38.3 | 66.6 | 45.0 | 50.5 | 38.1 |
| with an AOT cache | 53.2 | 34.2 | 66.1 | 42.3 | 48.2 | 35.0 |
| with a CDS archive | 49.0 | 34.8 | 65.5 | 42.0 | 47.5 | 34.6 |

The number after the processor is how many the container had. The Xeon (2.10 GHz) is the machine I worked
on. The other two are GitHub's runners, run 51962448572.

* The JVM takes webapp classes from the cache too, about 30 % of all that it loads: about 80 % of
  uPortal's, and 13 to 17 % of Spring's. Probably because many WARs have the same Spring classes,
  and the cache keeps one of each name.
* The first sign-in took 2 to 4 s and was at most 0.4 s shorter with a cache.
* A cache adds 150 to 200 MB to the image. The build would have to start the portal with a filled
  database, on each architecture.
* The JVM ignores an AOT cache that is missing, cut off, from another JDK build, or made for other
  settings, such as another `--add-opens` or `-XX:+UseCompactObjectHeaders`. It prints an error and
  starts. It then also does without the archive of the JDK. With a cut-off cache the first page came
  after 38.4 s in place of 36.9 s.
* A changed class of a webapp is loaded from its own file, and an added webapp deploys as before.
* On Java 21 a CDS archive crashed the JVM at every start on amd64. On Java 25 it didn't.

To save the 3 s in your own image, make a cache with `-XX:AOTCacheOutput`, and make a new one whenever
the base image changes.

## Results

Run 51962409507 of `Docker images`, at `847aafe`: `tests/docker/check-images.sh` passes for the three
images on amd64 and arm64, and the base layers pass the scan. The portal image is 1.09 GB to download on
amd64, and was 1.16 GB.
