<%@ page contentType="text/plain" import="failing.Control" %><%
/*
 * control.jsp?key=k&render=throw : the portlets with the key k fail to render from now on
 * control.jsp?key=k&release=yes : what waits in them goes on
 * Answers with the number of requests that wait.
 */
Control control = Control.of(request.getParameter("key"));
for (String kind : new String[] {"render", "action", "event", "resource"}) {
    if (request.getParameter(kind) != null) {
        control.set(kind, request.getParameter(kind));
    }
}
if (request.getParameter("release") != null) {
    control.release();
}
%><%= control.getWaiting() %>
