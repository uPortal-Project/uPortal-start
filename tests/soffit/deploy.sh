#!/usr/bin/env bash
# Compiles a small soffit and puts it into a Tomcat that has uPortal:
#     tests/soffit/deploy.sh .gradle/tomcat [<uPortal-soffit-renderer jar>]
# The renderer isn't in uPortal's WAR. Its default is the jar of the same version in ~/.m2. The other
# libraries come from uPortal's WAR. To take the soffit out, delete webapps/e2e-soffit.
#
# It also gives the portal new random keys to sign and encrypt the tokens. Start Tomcat again
# afterwards. A new tomcatConfig takes them out.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tomcat=$(cd "$1" && pwd)
lib="$tomcat/webapps/uPortal/WEB-INF/lib"

core=$(basename "$lib"/uPortal-soffit-core-*.jar .jar)
version=${core#uPortal-soffit-core-}
renderer=${2:-$HOME/.m2/repository/org/jasig/portal/uPortal-soffit-renderer/$version/uPortal-soffit-renderer-$version.jar}

build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
webapp="$build/e2e-soffit"
cp -R "$here/webapp" "$webapp"
mkdir -p "$webapp/WEB-INF/lib"
cp "$renderer" "$webapp/WEB-INF/lib/"
# What the renderer needs (its build.gradle and that of uPortal-soffit-core)
for name in uPortal-soffit-core jjwt-api jjwt-impl jjwt-jackson jackson-annotations jackson-core jackson-databind \
    spring-aop spring-beans spring-context spring-core spring-expression spring-web spring-webmvc \
    spring-security-core spring-security-crypto spring-security-web jspecify \
    micrometer-commons micrometer-observation slf4j-api jcl-over-slf4j commons-lang3 jakarta.annotation-api; do
    cp "$lib/$name"-[0-9]*.jar "$webapp/WEB-INF/lib/"
done

"${JAVA_HOME:+$JAVA_HOME/bin/}javac" --release 21 -Xlint:all,-classfile,-processing -Werror -proc:none \
    -cp "$(printf '%s:' "$webapp"/WEB-INF/lib/*.jar "$tomcat"/lib/servlet-api.jar)" \
    -d "$webapp/WEB-INF/classes" "$here"/src/hello/*.java
# The Notification portlet checks tokens of the portal with the same signature key
signature=$(openssl rand -base64 128 | tr -d '\n')
for file in uPortal notification; do
    properties="$tomcat/portal/$file.properties"
    sed -i '/^org\.apereo\.portal\.soffit\.jwt\.\(signatureKey\|encryptionPassword\)=/d' "$properties"
    printf '\norg.apereo.portal.soffit.jwt.signatureKey=%s\n' "$signature" >> "$properties"
done
printf 'org.apereo.portal.soffit.jwt.encryptionPassword=%s\n' "$(openssl rand -hex 24)" \
    >> "$tomcat/portal/uPortal.properties"

rm -rf "$tomcat/webapps/e2e-soffit"
mv "$webapp" "$tomcat/webapps/e2e-soffit"
echo "Deployed $tomcat/webapps/e2e-soffit and set new keys. Start Tomcat again."
