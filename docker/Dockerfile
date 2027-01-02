# This Dockerfile governs the most common uPortal Docker image:  portal web server only.  The
# portal must be fully assembled (based on tomcatInstall + tomcatDeploy) before building the Docker
# image.  docs/docker-images.md says how to run it and how it is kept up to date.

# The operating system and Java.  The base image can be weeks old, so take the updates of its packages.
# tests/docker/scan.sh checks this stage in CI.  Pebble is a service manager that Ubuntu puts in its
# images, outside of its packages, so no update reaches it.  Nothing here uses it.  apt-get doesn't list the
# packages, because the log of a public build is public
FROM eclipse-temurin:25-jre@sha256:daac5882d913911e9e6a8636545b89fa774963a97a2f18f57825d288246ff15a AS os
RUN apt-get update -qq && DEBIAN_FRONTEND="noninteractive" apt-get upgrade -y -qq > /dev/null && \
    apt-get clean -y && rm -rf /var/lib/apt/lists/* /usr/bin/pebble

# The fully-assembled Tomcat container, readable for every user.  (A stage of its own, because COPY can
# set the mode only with BuildKit, which the Gradle tasks don't use)
FROM os AS files
COPY .gradle/tomcat /tomcat
# Webapps to leave out, separated by spaces (dockerImageWithoutWebapps in gradle.properties)
ARG withoutWebapps=""
RUN cd /tomcat && \
    for webapp in $withoutWebapps; do \
        [ -d "webapps/$webapp" ] || { echo "There is no webapp $webapp to leave out" >&2; exit 1; }; \
        rm -rf "webapps/$webapp"; \
    done && \
    rm -rf logs work temp webapps/uPortal/WEB-INF/index && \
    mkdir -p conf/Catalina/localhost && \
    chmod -R u=rwX,go=rX .

FROM os
COPY --from=files /tomcat /tomcat

# Everything that the portal writes.  With a read-only root file system, mount these four and /tmp.
# Every user may write there, because platforms such as OpenShift choose the user themselves, and
# because Docker gives a --tmpfs to root and takes only the mode from here
RUN cd /tomcat && mkdir -m 1777 logs work temp webapps/uPortal/WEB-INF/index

# Half of the container's memory for the heap.  The portal needs about 700 MB beside it.  -Xmx in
# CATALINA_OPTS takes precedence
ENV JDK_JAVA_OPTIONS="-XX:MaxRAMPercentage=50"

# The base image has labels of its own, which describe Ubuntu
ARG uPortalVersion=""
LABEL org.opencontainers.image.created="" \
      org.opencontainers.image.title="uPortal" \
      org.opencontainers.image.description="Apereo uPortal on Tomcat" \
      org.opencontainers.image.source="https://github.com/uPortal-Project/uPortal-start" \
      org.opencontainers.image.version="$uPortalVersion"

# A user without rights.  With the group, it isn't in the other groups that Ubuntu gives this user
USER 1000:1000

# TCP traffic from this image is available on port 8080
EXPOSE 8080

# Execute a container based on this image by starting Tomcat in the foreground.  On SIGTERM it closes
# its port and finishes the running requests, for up to 20 seconds.  `docker stop` kills it after 10
# unless you pass `-t 30` (docs/faster-setup.md, "Stop")
ENTRYPOINT ["tomcat/bin/catalina.sh", "run"]

# The container is healthy if Tomcat can serve the health check page within 3 seconds.  The image has
# neither wget nor curl. The check doesn't ask /health-check/ready, because uPortal
# 5.17 has no such page
HEALTHCHECK --start-period=1m --interval=1m --timeout=3s \
    CMD ["bash", "-c", "exec 3<> /dev/tcp/127.0.0.1/8080 && printf 'GET /uPortal/health-check HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q ' 200 '"]
