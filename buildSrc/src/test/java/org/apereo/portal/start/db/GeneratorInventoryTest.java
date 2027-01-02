package org.apereo.portal.start.db;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import javax.tools.ToolProvider;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Compiles entities against its own copies of the annotations, which the inventory reads by name. */
class GeneratorInventoryTest {

    private static final String RUNTIME =
            "@java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME) public @interface ";

    @TempDir Path dir;

    @Test
    void findsUuidsUnderTheirOldAndNewName() throws Exception {
        annotations();
        entity("OldUuid", "@GeneratedValue(generator = \"UUID\")"
                + " @GenericGenerator(name = \"UUID\", strategy = \"org.hibernate.id.UUIDGenerator\")");
        entity("NewUuid", "@GeneratedValue @UuidGenerator");
        entity("Unnamed", "@GeneratedValue");
        compile();

        List<File> classes = List.of(dir.toFile());
        GeneratorInventory inventory = GeneratorInventory.scan(classes, classes, null);

        Map<String, String> generators = new TreeMap<>();
        for (GeneratorInventory.GeneratedId id : inventory.getIds()) {
            generators.put(id.getEntity(), String.valueOf(id.getGenerator()));
        }
        assertEquals(Map.of("NewUuid", "UUID", "OldUuid", "UUID", "Unnamed", "null"), generators);

        Map<String, Object> strategies = new TreeMap<>();
        for (GeneratorInventory.GeneratorDef definition : inventory.getGeneratorsByName().get("UUID")) {
            strategies.put(definition.getDeclaredOn(), definition.getAttrs().get("strategy"));
        }
        assertEquals(
                Map.of("NewUuid", "org.hibernate.id.UUIDGenerator", "OldUuid", "org.hibernate.id.UUIDGenerator"),
                strategies);
    }

    @Test
    void refusesUuidsThatAreNotRandom() throws Exception {
        annotations();
        entity("TimeUuid", "@GeneratedValue @UuidGenerator(style = UuidGenerator.Style.TIME)");
        compile();

        List<File> classes = List.of(dir.toFile());
        IllegalStateException refused =
                assertThrows(IllegalStateException.class, () -> GeneratorInventory.scan(classes, classes, null));
        assertEquals("TimeUuid: UUIDs of style TIME are not the random ones of 5.17", refused.getMessage());
    }

    private void annotations() throws Exception {
        source("jakarta/persistence/Entity", "package jakarta.persistence; " + RUNTIME + "Entity { String name() default \"\"; }");
        source("jakarta/persistence/Id", "package jakarta.persistence; " + RUNTIME + "Id {}");
        source("jakarta/persistence/GeneratedValue",
                "package jakarta.persistence; " + RUNTIME
                        + "GeneratedValue { String strategy() default \"AUTO\"; String generator() default \"\"; }");
        source("org/hibernate/annotations/GenericGenerator",
                "package org.hibernate.annotations; " + RUNTIME + "GenericGenerator { String name(); String strategy(); }");
        source("org/hibernate/annotations/UuidGenerator",
                "package org.hibernate.annotations; " + RUNTIME + "UuidGenerator { Style style() default Style.AUTO; enum Style { AUTO, RANDOM, TIME } }");
    }

    private void entity(String name, String idAnnotations) throws Exception {
        source(name, "import jakarta.persistence.*; import org.hibernate.annotations.*; @Entity public class "
                + name + " { @Id " + idAnnotations + " String id; }");
    }

    private void source(String name, String text) throws Exception {
        Path file = dir.resolve(name + ".java");
        Files.createDirectories(file.getParent());
        Files.writeString(file, text);
    }

    private void compile() throws Exception {
        List<String> arguments = new ArrayList<>(List.of("-d", dir.toString()));
        try (var files = Files.walk(dir)) {
            files.map(Path::toString).filter(f -> f.endsWith(".java")).forEach(arguments::add);
        }
        assertEquals(0, ToolProvider.getSystemJavaCompiler().run(null, null, null, arguments.toArray(new String[0])));
    }
}
