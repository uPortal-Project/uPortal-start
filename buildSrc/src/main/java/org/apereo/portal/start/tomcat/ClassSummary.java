package org.apereo.portal.start.tomcat;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.UTFDataFormatException;
import java.nio.BufferUnderflowException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * What Tomcat's scan reads of a class file: its supertypes, and the annotations that are visible at
 * run time. Names have slashes, as in the file. It doesn't look at the version of the file, so a
 * library that is built for a newer Java can't stop it. Only a new kind of constant could.
 */
final class ClassSummary {

    /** The file is damaged, or not a class file, or has a new kind of constant. */
    static final class UnreadableException extends IOException {
        private static final long serialVersionUID = 1L;

        UnreadableException(String message) {
            super(message);
        }
    }

    private static final int ACC_ANNOTATION = 0x2000;

    private final ByteBuffer in;

    /**
     * Where each Utf8 or Class constant is in the file. Few are used, so they are read when asked.
     */
    private final int[] constants;

    private final String[] texts;
    private final boolean annotationType;
    private final List<String> supertypes = new ArrayList<>();

    /** Each annotation of the class, with the classes that its {@code value} names. */
    private final Map<String, List<String>> classAnnotations = new HashMap<>();

    private final Set<String> memberAnnotations = new HashSet<>();

    private ClassSummary(ByteBuffer in) throws IOException {
        this.in = in;
        if (in.getInt() != 0xCAFEBABE) {
            throw new UnreadableException("not a class file");
        }
        in.getInt();
        this.constants = new int[u2()];
        this.texts = new String[constants.length];
        readConstants();
        this.annotationType = (u2() & ACC_ANNOTATION) != 0;
        u2();
        addSupertype(u2());
        for (int i = u2(); i > 0; i--) {
            addSupertype(u2());
        }
        final Map<String, List<String>> ofMembers = new HashMap<>();
        for (int kind = 0; kind < 2; kind++) { // fields, then methods
            for (int i = u2(); i > 0; i--) {
                skip(6);
                readAttributes(ofMembers);
            }
        }
        memberAnnotations.addAll(ofMembers.keySet());
        readAttributes(classAnnotations);
    }

    static ClassSummary read(byte[] file) throws IOException {
        try {
            return new ClassSummary(ByteBuffer.wrap(file));
        } catch (BufferUnderflowException
                | IllegalArgumentException
                | IndexOutOfBoundsException
                | EOFException
                | UTFDataFormatException e) {
            throw new UnreadableException("a class file that is cut off or damaged");
        }
    }

    boolean isAnnotationType() {
        return annotationType;
    }

    /** The superclass and the interfaces, without {@code java/lang/Object}. */
    List<String> supertypes() {
        return supertypes;
    }

    Set<String> classAnnotations() {
        return classAnnotations.keySet();
    }

    Set<String> memberAnnotations() {
        return memberAnnotations;
    }

    /** The classes in the {@code value} of an annotation of this class. */
    List<String> classesIn(String annotation) {
        return classAnnotations.getOrDefault(annotation, List.of());
    }

    private void readConstants() throws IOException {
        for (int i = 1; i < constants.length; i++) {
            final int tag = in.get() & 0xFF;
            switch (tag) {
                case 1: // Utf8
                    constants[i] = in.position();
                    skip(u2());
                    break;
                case 7: // Class
                    constants[i] = in.position();
                    skip(2);
                    break;
                case 8: // String
                case 16: // MethodType
                case 19: // Module
                case 20: // Package
                    skip(2);
                    break;
                case 15: // MethodHandle
                    skip(3);
                    break;
                case 3: // Integer
                case 4: // Float
                case 9: // Fieldref
                case 10: // Methodref
                case 11: // InterfaceMethodref
                case 12: // NameAndType
                case 17: // Dynamic
                case 18: // InvokeDynamic
                    skip(4);
                    break;
                case 5: // Long
                case 6: // Double
                    skip(8);
                    i++; // takes two places
                    break;
                default:
                    throw new UnreadableException("unknown kind of constant " + tag);
            }
        }
    }

    private void addSupertype(int index) throws IOException {
        if (index != 0) {
            final String name = text(in.getShort(constants[index]) & 0xFFFF);
            if (!name.equals("java/lang/Object")) {
                supertypes.add(name);
            }
        }
    }

    private void readAttributes(Map<String, List<String>> annotations) throws IOException {
        for (int i = u2(); i > 0; i--) {
            final String name = text(u2());
            final int length = in.getInt();
            if (!"RuntimeVisibleAnnotations".equals(name)) {
                skip(length);
                continue;
            }
            for (int j = u2(); j > 0; j--) {
                readAnnotation(annotations);
            }
        }
    }

    private void readAnnotation(Map<String, List<String>> annotations) throws IOException {
        final String type = className(u2());
        final List<String> classes = new ArrayList<>();
        for (int i = u2(); i > 0; i--) {
            final boolean value = "value".equals(text(u2()));
            readElement(value ? classes : new ArrayList<>());
        }
        annotations.put(type, classes);
    }

    private void readElement(List<String> classes) throws IOException {
        switch (in.get() & 0xFF) {
            case 'c':
                classes.add(className(u2()));
                break;
            case 'e':
                skip(4);
                break;
            case '@':
                readAnnotation(new HashMap<>());
                break;
            case '[':
                for (int i = u2(); i > 0; i--) {
                    readElement(classes);
                }
                break;
            default: // a number or a string
                skip(2);
        }
    }

    /** {@code Lcom/example/Type;} without the first and the last character */
    private String className(int index) throws IOException {
        final String descriptor = text(index);
        return descriptor.startsWith("L")
                ? descriptor.substring(1, descriptor.length() - 1)
                : descriptor;
    }

    private int u2() {
        return in.getShort() & 0xFFFF;
    }

    private void skip(int length) {
        in.position(in.position() + length);
    }

    private String text(int index) throws IOException {
        if (texts[index] == null) {
            final int start = constants[index];
            final int length = 2 + (in.getShort(start) & 0xFFFF);
            texts[index] =
                    new DataInputStream(new ByteArrayInputStream(in.array(), start, length))
                            .readUTF();
        }
        return texts[index];
    }
}
