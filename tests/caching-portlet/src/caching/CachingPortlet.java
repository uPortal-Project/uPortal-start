/**
 * Licensed to Apereo under one or more contributor license agreements. See the NOTICE file
 * distributed with this work for additional information regarding copyright ownership. Apereo
 * licenses this file to you under the Apache License, Version 2.0 (the "License"); you may not use
 * this file except in compliance with the License. You may obtain a copy of the License at the
 * following location:
 *
 * <p>http://www.apache.org/licenses/LICENSE-2.0
 *
 * <p>Unless required by applicable law or agreed to in writing, software distributed under the
 * License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
 * express or implied. See the License for the specific language governing permissions and
 * limitations under the License.
 */
package caching;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import javax.portlet.ActionRequest;
import javax.portlet.ActionResponse;
import javax.portlet.CacheControl;
import javax.portlet.GenericPortlet;
import javax.portlet.MimeResponse;
import javax.portlet.PortletRequest;
import javax.portlet.RenderRequest;
import javax.portlet.RenderResponse;
import javax.portlet.ResourceRequest;
import javax.portlet.ResourceResponse;

/**
 * A portlet for tests that says in its content how often it has run, so a test can tell content
 * from a cache. Its preferences say how the content may be cached:
 *
 * <ul>
 *   <li>expiration: seconds. Default: the expiration-cache of portlet.xml.
 *   <li>scope: public, for all users, or private. Default: private.
 *   <li>etag: yes, to send an ETag and keep expired content that still has it.
 *   <li>size: characters to add to the content.
 *   <li>links: yes, to add a resource link and an action form.
 *   <li>key: counts the runs. Each test has its own.
 * </ul>
 */
public class CachingPortlet extends GenericPortlet {

    private static final Map<String, AtomicInteger> RUNS = new ConcurrentHashMap<>();
    private static final Map<String, AtomicInteger> VERSIONS = new ConcurrentHashMap<>();

    public static int getRuns(String key) {
        return counter(RUNS, key).get();
    }

    public static void change(String key) {
        counter(VERSIONS, key).incrementAndGet();
    }

    private static AtomicInteger counter(Map<String, AtomicInteger> counters, String key) {
        return counters.computeIfAbsent(key, k -> new AtomicInteger());
    }

    private static String preference(PortletRequest request, String name, String otherwise) {
        return request.getPreferences().getValue(name, otherwise);
    }

    @Override
    protected void doView(RenderRequest request, RenderResponse response) throws IOException {
        response.setContentType("text/html");
        final String content = content(request, request.getETag(), response);
        if (content == null) {
            return;
        }
        response.getWriter().printf("<p>%s</p>", content);
        if ("yes".equals(preference(request, "links", "no"))) {
            response.getWriter()
                    .printf(
                            "<a href=\"%s\">Resource</a>"
                                    + "<form method=\"post\" action=\"%s\">"
                                    + "<button type=\"submit\">Act</button></form>",
                            response.createResourceURL(), response.createActionURL());
        }
    }

    @Override
    public void serveResource(ResourceRequest request, ResourceResponse response)
            throws IOException {
        response.setContentType("text/plain");
        final String content = content(request, request.getETag(), response);
        if (content != null) {
            response.getWriter().print(content);
        }
    }

    /** Does nothing. The portal drops the portlet's cached content before an action. */
    @Override
    public void processAction(ActionRequest request, ActionResponse response) {}

    /** Returns null if the content that the portal or the browser has is still good. */
    private static String content(PortletRequest request, String etag, MimeResponse response) {
        final String key = preference(request, "key", "none");
        final int run = counter(RUNS, key).incrementAndGet();

        final CacheControl cache = response.getCacheControl();
        cache.setPublicScope("public".equals(preference(request, "scope", "private")));
        final String expiration = preference(request, "expiration", null);
        if (expiration != null) {
            cache.setExpirationTime(Integer.parseInt(expiration));
        }
        if ("yes".equals(preference(request, "etag", "no"))) {
            final String current = "\"version-" + counter(VERSIONS, key) + "\"";
            if (current.equals(etag)) {
                cache.setUseCachedContent(true);
                return null;
            }
            cache.setETag(current);
        }

        final int size = Integer.parseInt(preference(request, "size", "0"));
        return "Run " + run + " for " + request.getRemoteUser() + " " + "x".repeat(size) + " end";
    }
}
