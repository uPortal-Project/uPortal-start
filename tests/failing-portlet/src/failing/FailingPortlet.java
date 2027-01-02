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
package failing;

import java.io.IOException;
import java.io.PrintWriter;
import javax.portlet.ActionRequest;
import javax.portlet.ActionResponse;
import javax.portlet.EventRequest;
import javax.portlet.EventResponse;
import javax.portlet.GenericPortlet;
import javax.portlet.PortletException;
import javax.portlet.PortletRequest;
import javax.portlet.RenderRequest;
import javax.portlet.RenderResponse;
import javax.portlet.ResourceRequest;
import javax.portlet.ResourceResponse;
import javax.xml.namespace.QName;

/**
 * A portlet for tests, which is slow, fails or gets stuck when a test wants it. Its preference
 * "key" names the {@link Control} that says so.
 */
public class FailingPortlet extends GenericPortlet {

    private static final QName EVENT = new QName("https://www.apereo.org/failing-portlet", "sent");

    private static Control control(PortletRequest request) {
        return Control.of(key(request));
    }

    private static String key(PortletRequest request) {
        return request.getPreferences().getValue("key", "none");
    }

    @Override
    protected void doView(RenderRequest request, RenderResponse response)
            throws PortletException, IOException {
        control(request).run("render");
        response.setContentType("text/html");
        final PrintWriter out = response.getWriter();
        out.println("<p>Content of " + key(request) + "</p>");
        out.println("<p>Received: " + request.getParameter("received") + "</p>");
        out.println("<form method=\"post\" action=\"" + response.createActionURL() + "\">");
        out.println("<button type=\"submit\">Act</button></form>");
        out.println("<a href=\"" + response.createResourceURL() + "\">Resource</a>");
    }

    /** Sends an event that every portlet of this kind receives. */
    @Override
    public void processAction(ActionRequest request, ActionResponse response)
            throws PortletException, IOException {
        control(request).run("action");
        response.setEvent(EVENT, "from " + key(request));
    }

    @Override
    public void processEvent(EventRequest request, EventResponse response)
            throws PortletException, IOException {
        control(request).run("event");
        response.setRenderParameter("received", (String) request.getEvent().getValue());
    }

    @Override
    public void serveResource(ResourceRequest request, ResourceResponse response)
            throws PortletException, IOException {
        control(request).run("resource");
        response.setContentType("text/plain");
        response.getWriter().print("Resource of " + key(request));
    }
}
