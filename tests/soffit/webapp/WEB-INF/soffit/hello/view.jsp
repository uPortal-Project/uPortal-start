<%@ page contentType="text/html;charset=UTF-8" session="false" %>
<div class="e2e-soffit">
    <h2>${greeting}</h2>
    <dl>
        <dt>Mail</dt><dd class="mail">${bearer.attributes['mail'][0]}</dd>
        <dt>Groups</dt><dd class="groups">${bearer.groups}</dd>
        <dt>Color</dt><dd class="color">${preferences.getValues('color')[0]}</dd>
        <dt>Mode</dt><dd class="mode">${portalRequest.attributes['mode'][0]}</dd>
        <dt>Keys</dt><dd class="keys">${keys}</dd>
        <dt>Title</dt><dd class="title">${definition.title}</dd>
    </dl>
</div>
