package org.apereo.portal.start.tomcat;

import java.io.BufferedReader;
import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;

/**
 * The classes that a webapp sees: those of the WAR, of its libraries, of Tomcat and of the JDK. The
 * libraries are copied out of the WAR while this is open, to get at single classes in them. The
 * supertypes in a multi-release jar are read from its base classes only.
 */
final class WebappLibraries implements Closeable {

    private static final String CLASSES = "WEB-INF/classes/";
    private static final String LIB = "WEB-INF/lib/";
    private static final String TOMCATS_WEBSOCKET = "Tomcat's WebSocket";
    private static final String[] NAMESPACES = {"javax", "jakarta"};

    private final Path directory;
    private final ZipFile war;
    private final Map<String, ZipFile> libraries = new LinkedHashMap<>();
    private final List<ZipFile> tomcat = new ArrayList<>();

    /** With null for a class that isn't there. */
    private final Map<String, ClassSummary> classes = new HashMap<>();

    /** Each annotation that an initializer asks for, with the initializer. */
    private final Map<String, String> handledAnnotations = new HashMap<>();

    /** Each other type that an initializer asks for, with the initializer. */
    private final Map<String, String> handledTypes = new HashMap<>();

    /** The type of {@link #handledTypes} among a class's supertypes, or an empty string. */
    private final Map<String, String> handledSupertypes = new HashMap<>();

    /**
     * @param tomcatJars the jars of the installed Tomcat that every webapp sees, if there is one
     * @param directory where the libraries of the WAR go while this is open
     */
    WebappLibraries(File war, Collection<File> tomcatJars, File directory) throws IOException {
        this.directory = Files.createDirectories(directory.toPath());
        this.war = open(war, war.toString());
        try {
            for (ZipEntry entry : Collections.list(this.war.entries())) {
                final String path = entry.getName();
                if (path.startsWith(LIB) && path.endsWith(".jar")) {
                    final Path copy = this.directory.resolve(libraries.size() + ".jar");
                    try (InputStream in = this.war.getInputStream(entry)) {
                        // A build that was killed can have left one
                        Files.copy(in, copy, StandardCopyOption.REPLACE_EXISTING);
                    }
                    libraries.put(
                            path.substring(LIB.length()),
                            open(copy.toFile(), path + " in " + war.getName()));
                }
            }
            for (File jar : tomcatJars) {
                tomcat.add(open(jar, jar.toString()));
            }
            readInitializers();
        } catch (IOException | RuntimeException e) {
            close();
            throw e;
        }
    }

    private static ZipFile open(File jar, String name) throws IOException {
        try {
            return new ZipFile(jar);
        } catch (ZipException e) {
            throw new IOException("Can't read " + name + ": " + e.getMessage(), e);
        }
    }

    Map<String, ZipFile> libraries() {
        return libraries;
    }

    /**
     * Which {@code ServletContainerInitializer} asks for this class with {@code @HandlesTypes}, or
     * null. As in Tomcat, that is a class with one of the annotations, on itself or on a field or
     * method, or with one of the types among its supertypes.
     */
    String initializerFor(ClassSummary found) throws IOException {
        if (found.isAnnotationType()) {
            return null;
        }
        for (Set<String> annotations :
                List.of(found.classAnnotations(), found.memberAnnotations())) {
            for (String annotation : annotations) {
                if (handledAnnotations.containsKey(annotation)) {
                    return handledAnnotations.get(annotation);
                }
            }
        }
        return handledTypes.get(handledSupertype(found));
    }

    private String handledSupertype(ClassSummary found) throws IOException {
        for (String supertype : found.supertypes()) {
            String handled = handledSupertypes.get(supertype);
            if (handled == null) {
                // Against a class that is its own ancestor
                handledSupertypes.put(supertype, "");
                handled = supertype;
                if (!handledTypes.containsKey(supertype)) {
                    final ClassSummary next = find(supertype);
                    handled = next == null ? "" : handledSupertype(next);
                }
                handledSupertypes.put(supertype, handled);
            }
            if (!handled.isEmpty()) {
                return handled;
            }
        }
        return "";
    }

    private void readInitializers() throws IOException {
        // Tomcat's own for WebSocket, also when no Tomcat is installed
        for (String namespace : NAMESPACES) {
            final String websocket = namespace + "/websocket/";
            handledAnnotations.put(websocket + "server/ServerEndpoint", TOMCATS_WEBSOCKET);
            handledTypes.put(websocket + "Endpoint", TOMCATS_WEBSOCKET);
            handledTypes.put(websocket + "server/ServerApplicationConfig", TOMCATS_WEBSOCKET);
        }
        final List<ZipFile> jars = new ArrayList<>(libraries.values());
        jars.addAll(tomcat);
        for (String namespace : NAMESPACES) {
            final String service =
                    "META-INF/services/" + namespace + ".servlet.ServletContainerInitializer";
            readInitializers(war, CLASSES + service, namespace);
            for (ZipFile jar : jars) {
                readInitializers(jar, service, namespace);
            }
        }
    }

    private void readInitializers(ZipFile jar, String service, String namespace)
            throws IOException {
        final ZipEntry entry = jar.getEntry(service);
        if (entry == null) {
            return;
        }
        try (BufferedReader lines =
                new BufferedReader(
                        new InputStreamReader(jar.getInputStream(entry), StandardCharsets.UTF_8))) {
            for (String line = lines.readLine(); line != null; line = lines.readLine()) {
                final String name = line.replaceFirst("#.*", "").trim();
                final ClassSummary initializer =
                        name.isEmpty() ? null : find(name.replace('.', '/'));
                if (initializer != null) {
                    for (String type :
                            initializer.classesIn(namespace + "/servlet/annotation/HandlesTypes")) {
                        // Without its class, such as when no Tomcat is installed, it can be both
                        final ClassSummary handled = find(type);
                        if (handled == null || handled.isAnnotationType()) {
                            handledAnnotations.put(type, name);
                        }
                        if (handled == null || !handled.isAnnotationType()) {
                            handledTypes.put(type, name);
                        }
                    }
                }
            }
        }
    }

    /** Null for a class that isn't there or can't be read. Tomcat stops at such a one too. */
    private ClassSummary find(String name) throws IOException {
        if (!classes.containsKey(name)) {
            try (InputStream in = open(name + ".class")) {
                classes.put(name, in == null ? null : ClassSummary.read(in.readAllBytes()));
            } catch (ClassSummary.UnreadableException e) {
                classes.put(name, null);
            }
        }
        return classes.get(name);
    }

    private InputStream open(String path) throws IOException {
        final InputStream jdk = ClassLoader.getPlatformClassLoader().getResourceAsStream(path);
        if (jdk != null) {
            return jdk;
        }
        final ZipEntry own = war.getEntry(CLASSES + path);
        if (own != null) {
            return war.getInputStream(own);
        }
        for (List<ZipFile> jars : List.of(new ArrayList<>(libraries.values()), tomcat)) {
            for (ZipFile jar : jars) {
                final ZipEntry entry = jar.getEntry(path);
                if (entry != null) {
                    return jar.getInputStream(entry);
                }
            }
        }
        return null;
    }

    @Override
    public void close() throws IOException {
        for (ZipFile jar : libraries.values()) {
            jar.close();
        }
        for (ZipFile jar : tomcat) {
            jar.close();
        }
        war.close();
        for (int i = 0; Files.deleteIfExists(directory.resolve(i + ".jar")); i++) {
            // the next one
        }
    }
}
