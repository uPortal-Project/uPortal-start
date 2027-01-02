<%@ page contentType="text/plain" import="caching.CachingPortlet" %><%
/*
 * control.jsp?key=k : answers how often the portlets with the key k have run
 * control.jsp?key=k&change=yes : also gives them new content, and so a new ETag
 */
String key = request.getParameter("key");
if (request.getParameter("change") != null) {
    CachingPortlet.change(key);
}
%><%= CachingPortlet.getRuns(key) %>
