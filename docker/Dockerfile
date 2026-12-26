# This Dockerfile governs the most common uPortal Docker image:  portal web server only.  The
# portal must be fully assembled (based on tomcatInstall + tomcatDeploy) before building the Docker
# image.

# This image aims for maximum slimness
FROM eclipse-temurin:21-jdk@sha256:a23dfdaf46f0fed2a5332565fe504fc02cfe0149ca68f6a58722ab96020cf68d

RUN apt-get update && DEBIAN_FRONTEND="noninteractive" apt-get install -y wget && \
    apt-get clean -y && rm -rf /var/lib/apt/lists/*

# For this image, we only need the fully-assembled Tomcat container
COPY .gradle/tomcat tomcat

# TCP traffic from this image is available on port 8080
EXPOSE 8080

# Execute a container based on this image by starting Tomcat in the foreground.  On SIGTERM it closes
# its port and finishes the running requests, for up to 20 seconds.  `docker stop` kills it after 10
# unless you pass `--time 30` (docs/faster-setup.md, "Stop")
ENTRYPOINT ["tomcat/bin/catalina.sh", "run"]

# The container is healthy if Tomcat can serve the health check page within 3 seconds
HEALTHCHECK --start-period=1m --interval=1m --timeout=3s \
    CMD wget --quiet --tries=1 --spider http://localhost:8080/uPortal/health-check || exit 1
