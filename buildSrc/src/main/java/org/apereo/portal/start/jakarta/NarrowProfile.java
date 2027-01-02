package org.apereo.portal.start.jakarta;

import java.util.regex.Pattern;
import org.apache.tomcat.jakartaee.EESpecProfile;

/**
 * The packages the WAR transform renames from javax to jakarta:  the APIs that Tomcat 11
 * provides to every webapp, and nothing else (ADR 0011).
 *
 * <p>The tool's own TOMCAT profile is wider.  It also renames all of javax.ejb, javax.mail and
 * javax.persistence, javax.transaction except javax.transaction.xa, and the javax.annotation
 * classes that Jakarta Annotations defines (Resource, PostConstruct and others).  The
 * portlet WARs package their own javax.persistence and javax.mail jars, and Hibernate 3 to 5
 * inside them reads those APIs under the javax names, so they keep them.  javax.portlet is never renamed:  the portal provides
 * a javax.portlet API compiled against jakarta.servlet.
 */
public final class NarrowProfile implements EESpecProfile {

    /** Group 1 is everything after "javax", as the tool's own profiles have it. */
    private static final Pattern PATTERN =
            Pattern.compile("javax([/.](servlet|el|websocket|security[/.]auth[/.]message)(?![A-Za-z0-9_]))");

    @Override
    public String getSource() {
        return "javax";
    }

    @Override
    public String getTarget() {
        return "jakarta";
    }

    @Override
    public Pattern getPattern() {
        return PATTERN;
    }

    @Override
    public String toString() {
        return "uPortal narrow profile (servlet, servlet.jsp, el, websocket, security.auth.message)";
    }
}
