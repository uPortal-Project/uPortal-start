/* global Buffer, Headers, URL */
// Seeded violations of the replay's rules (tests/replay/evaluate.mjs), so each rule is shown to
// fail a run. Run with: node --test tests/replay/evaluate.check.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evaluate, headingsOf, loadRegistry } from './evaluate.mjs';
import { isPageView, normaliseBody, normaliseCookie, normaliseResponse, outcome, Session } from './lib.mjs';

const response = (status, location, body = { kind: 'empty' }) => ({ status, ...(location ? { location } : {}), headers: {}, body });
const exchange = (role, path, status, location) => ({ set: 'crawl', role, method: 'GET', path, response: response(status, location) });
const keyOf = (e) => `${e.set} ${e.role} ${e.method} ${e.path}`;
const matrixOf = (exchanges) => {
    const matrix = {};
    for (const e of exchanges) {
        matrix[`${e.method} ${e.path}`] ??= {};
        matrix[`${e.method} ${e.path}`][e.role] = `${e.response.status} ${outcome(e.response)}`;
    }
    return matrix;
};
const headings = headingsOf('# Upgrading\n\n## Servlet controllers are mapped by RequestMappingHandlerMapping\n\n## The `/resources/*` servlet is gone\n');
const security = { logins: {}, loginCookies: [], headers: {} };

function run(recorded, actual, differences, options = {}) {
    const registry = loadRegistry({ differences }, headings);
    return evaluate({
        recorded,
        actual,
        keyOf,
        recordedMatrix: matrixOf(recorded),
        actualMatrix: matrixOf(actual),
        recordedSecurity: options.recordedSecurity ?? security,
        security: options.security ?? security,
        registry,
        expectations: options.expectations,
        selfCheck: options.selfCheck ?? false,
    });
}

const entry = (fields) => ({ reason: 'test', log: 'MOD-D29', visible: false, ...fields });

test('a run without differences passes', () => {
    const recorded = [exchange('guest', '/uPortal/api/permissions/owners.json', 403)];
    assert.equal(run(recorded, recorded, []).failed, false);
});

test('rule 1: a guest-visible admin route fails even when a registry entry excuses it', () => {
    const recorded = [exchange('guest', '/uPortal/api/permissions/owners.json', 403)];
    const actual = [exchange('guest', '/uPortal/api/permissions/owners.json', 200)];
    const result = run(recorded, actual, [
        entry({
            id: 'excuse-the-gain',
            path: '/uPortal/api/permissions/*',
            field: 'status',
            from: 403,
            to: 200,
            visible: true,
            upgrading: 'Servlet controllers are mapped by RequestMappingHandlerMapping',
        }),
    ]);
    assert.equal(result.failed, true);
    assert.equal(result.privilegeGains.length, 1);
    assert.equal(result.failures.length, 0, 'the status difference itself is registered');
    assert.equal(result.matrixChanges[0].registered, false, 'and the matrix cell still counts as unexplained');
});

test('rule 1: a redirect to the login page that turns into a page is a gain too', () => {
    const recorded = [exchange('guest', '/uPortal/p/portlet-admin/max/render.uP', 302, '/cas/login?service=x')];
    const actual = [exchange('guest', '/uPortal/p/portlet-admin/max/render.uP', 200)];
    assert.equal(run(recorded, actual, [entry({ id: 'e', path: '*', field: '*' })]).privilegeGains.length, 1);
});

test('rule 2: lost access needs an entry that names its UPGRADING-6.0.md section', () => {
    const recorded = [exchange('admin', '/uPortal/resources/spring/Spring.js', 200)];
    const actual = [exchange('admin', '/uPortal/resources/spring/Spring.js', 404)];
    const without = run(recorded, actual, [entry({ id: 'no-section', path: '/uPortal/resources/*', field: '*' })]);
    assert.equal(without.failed, true);
    assert.equal(without.lostAccess.length, 1);
    const withSection = run(recorded, actual, [
        entry({ id: 'with-section', path: '/uPortal/resources/*', field: '*', visible: true, upgrading: 'The /resources/* servlet is gone' }),
    ]);
    assert.equal(withSection.failed, false);
});

test('rule 3: a visible entry without a section, or with a section UPGRADING-6.0.md lacks, is a problem', () => {
    const recorded = [exchange('guest', '/uPortal/api/x', 405)];
    const actual = [exchange('guest', '/uPortal/api/x', 404)];
    const noSection = run(recorded, actual, [entry({ id: 'visible-no-section', path: '/uPortal/api/*', field: 'status', visible: true })]);
    assert.equal(noSection.failed, true);
    assert.match(noSection.problems[0], /names its UPGRADING-6.0.md section/);
    const wrongSection = run(recorded, actual, [entry({ id: 'wrong', path: '/uPortal/api/*', field: 'status', visible: true, upgrading: 'No such section' })]);
    assert.match(wrongSection.problems[0], /has no section/);
    const unclassified = run(recorded, actual, [{ id: 'unclassified', path: '/uPortal/api/*', field: 'status', reason: 'r', log: 'l' }]);
    assert.match(unclassified.problems[0], /"visible"/);
});

test('rule 4: an entry that matches nothing fails the run', () => {
    const recorded = [exchange('guest', '/uPortal/', 302)];
    const result = run(recorded, recorded, [entry({ id: 'unused', path: '/uPortal/api/never/*', field: 'status' })]);
    assert.equal(result.failed, true);
    assert.deepEqual(
        result.stale.map((s) => s.id),
        ['unused'],
    );
});

test('rule 4: an unused entry that says where it applies, with a reason, passes', () => {
    const recorded = [exchange('guest', '/uPortal/', 302)];
    const result = run(recorded, recorded, [entry({ id: 'local-only', path: '/uPortal/media/*', field: 'body', where: 'local', whereReason: 'npm versions' })]);
    assert.equal(result.failed, false);
    assert.equal(result.unusedElsewhere.length, 1);
    const noReason = run(recorded, recorded, [entry({ id: 'local-no-reason', path: '/uPortal/media/*', field: 'body', where: 'local' })]);
    assert.equal(noReason.failed, true);
    assert.deepEqual(noReason.problems, ['local-no-reason: "where" needs a "whereReason"']);
});

test('rule 4 does not apply to the reference replayed against itself', () => {
    const recorded = [exchange('guest', '/uPortal/', 302)];
    assert.equal(run(recorded, recorded, [entry({ id: 'unused', path: '/x', field: 'status' })], { selfCheck: true }).failed, false);
});

test('rule 6: a request with an expected answer has to get exactly that answer', () => {
    const recorded = [exchange('guest', '/uPortal/', 302)];
    const probe = (status) => ({ ...exchange('student', '/uPortal/api/layout', status), method: 'POST' });
    const key = keyOf(probe(403));
    const options = { expectations: new Map([[key, '403 forbidden']]) };
    // The recording doesn't have the request, and that isn't a difference
    const refused = run(recorded, [...recorded, probe(403)], [], options);
    assert.equal(refused.failed, false);
    assert.equal(refused.compared, 1);
    // No registry entry excuses another answer
    const excuse = entry({
        id: 'excuse',
        path: '/uPortal/api/*',
        field: '*',
        visible: true,
        upgrading: 'Servlet controllers are mapped by RequestMappingHandlerMapping',
    });
    for (const [status, answer] of [
        [200, '200 allowed'],
        [404, '404 not-found'],
        [500, '500 server-error'],
    ]) {
        const result = run(recorded, [...recorded, probe(status)], [excuse], options);
        assert.equal(result.failed, true);
        assert.deepEqual(result.unexpected, [{ key, expected: '403 forbidden', answer }]);
    }
    const missing = run(recorded, recorded, [], options);
    assert.equal(missing.failed, true);
    assert.deepEqual(missing.unexpected, [{ key, expected: '403 forbidden', answer: '(not requested)' }]);
});

test('routes.json: every write without a token is expected to be refused (MOD-I130)', () => {
    const { routes } = JSON.parse(readFileSync(new URL('routes.json', import.meta.url), 'utf8'));
    const writes = routes.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method) && !r.csrfToken && !r.csrfHeader);
    assert.ok(writes.length >= 19, `only ${writes.length} writes without a token`);
    for (const route of writes) assert.equal(route.expect, '403 forbidden', `${route.method} ${route.path}`);
});

test('the recording has no request with an expected answer', () => {
    const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
    const expected = new Set(
        read('routes.json')
            .routes.filter((r) => r.expect)
            .flatMap((r) => (typeof r.expect === 'object' ? Object.keys(r.expect) : ['guest', 'student', 'staff', 'faculty', 'admin']).map((role) => [r, role]))
            .map(([r, role]) => `${role} ${r.method ?? 'GET'} ${r.path} ${r.body ?? ''} ${JSON.stringify(r.headers ?? {})} ${r.csrfToken ?? false}`),
    );
    const recorded = read('fixtures/5.17/crawl.json').filter((e) =>
        expected.has(`${e.role} ${e.method} ${e.path} ${e.requestBody ?? ''} ${JSON.stringify(e.headers ?? {})} ${e.csrfToken ?? false}`),
    );
    assert.deepEqual(
        recorded.map((e) => `${e.role} ${e.method} ${e.path}`),
        [],
    );
});

test('an unregistered difference fails', () => {
    const recorded = [exchange('guest', '/uPortal/api/session.json', 200)];
    const actual = [exchange('guest', '/uPortal/api/session.json', 500)];
    const result = run(recorded, actual, []);
    assert.equal(result.failed, true);
    assert.equal(result.failures.length, 1);
});

test('a body that changed for two registered reasons needs an entry for every changed line', () => {
    const page = (outline) => response(200, null, { kind: 'html', outline });
    const recorded = [{ ...exchange('guest', '/uPortal/f/welcome/normal/render.uP', 200), response: page(['a#login[href=/cas/login]']) }];
    const actual = [{ ...exchange('guest', '/uPortal/f/welcome/normal/render.uP', 200), response: page(['a#login[href=/uPortal/p/login]', 'meta[name=_csrf]']) }];
    const login = entry({ id: 'login', path: '/uPortal/*', field: 'body', detail: 'a#login' });
    const csrf = entry({ id: 'csrf-meta', path: '/uPortal/*', field: 'body', detail: 'meta\\[name=_csrf' });
    const loginOnly = run(recorded, actual, [login]);
    assert.equal(loginOnly.failed, true, 'one entry explains only some lines');
    assert.deepEqual(loginOnly.failures.map((f) => f.exchange.path), ['/uPortal/f/welcome/normal/render.uP']);
    assert.ok(loginOnly.failures[0].differences[0].detail.includes('+ meta[name=_csrf]'), 'the line no entry explains');
    const both = run(recorded, actual, [login, csrf]);
    assert.equal(both.failed, false);
    assert.deepEqual(
        both.intended.map((i) => i.entry.id),
        ['login', 'csrf-meta']
    );
});

test('a line after many explained ones still needs an entry', () => {
    const path = '/uPortal/f/welcome/normal/render.uP';
    const known = Array.from({ length: 200 }, (_, index) => `a#known${String(index).padStart(3, '0')}`);
    const entries = [entry({ id: 'known', path, field: 'body', detail: 'known' })];
    const outline = (lines) => [{ ...exchange('guest', path, 200), response: response(200, null, { kind: 'html', outline: lines }) }];
    const value = (keys) => [{ ...exchange('guest', path, 200), response: response(200, null, { kind: 'json', value: Object.fromEntries(keys.map((key) => [key, 1])) }) }];
    for (const [body, added] of [
        [outline, '+ z#new'],
        [value, '$.z#new: added (1)'],
    ]) {
        const explained = run(body([]), body(known), entries);
        assert.equal(explained.failed, false);
        assert.equal(explained.bodyLines, 200);
        const result = run(body([]), body([...known, 'z#new']), entries);
        assert.equal(result.failed, true);
        assert.equal(result.bodyLines, 201);
        assert.deepEqual(result.failures[0].differences[0].unexplained, [added]);
    }
});

test('"methods" and "status" limit an entry to the requests that answer that status now', () => {
    const recorded = [exchange('guest', '/uPortal/api/layout', 401), exchange('guest', '/uPortal/api/session.json', 401)];
    const actual = [exchange('guest', '/uPortal/api/layout', 403), exchange('guest', '/uPortal/api/session.json', 500)];
    recorded[0].method = actual[0].method = 'POST';
    const csrf = entry({ id: 'csrf', path: '/uPortal/api/*', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], status: 403, field: '*' });
    const result = run(recorded, actual, [csrf]);
    assert.deepEqual(
        result.failures.map((f) => f.exchange.path),
        ['/uPortal/api/session.json']
    );
});

test('a matrix cell whose redirect now points at the login form needs its location change registered', () => {
    const recorded = [exchange('guest', '/uPortal/Login?userName=admin&password=wrong', 302, '/uPortal/f/welcome/normal/render.uP')];
    const actual = [exchange('guest', '/uPortal/Login?userName=admin&password=wrong', 302, '/uPortal/p/login')];
    assert.equal(run(recorded, actual, []).matrixChanges[0].registered, false);
    const form = entry({ id: 'form', path: '/uPortal/Login*', field: 'location', to: '/uPortal/p/login' });
    const result = run(recorded, actual, [form]);
    assert.equal(result.matrixChanges[0].registered, true);
    assert.equal(result.failed, false);
});

// A JSON response as a replay normalises it now; the recorded side stays as the fixture stores it
const origin = 'http://localhost:8080';
const json = (path, value) => normaliseBody(Buffer.from(JSON.stringify(value)), 'application/json', origin, path);
const answered = (role, path, body) => ({ ...exchange(role, path, 200), response: response(200, null, body) });

test('two exports of a user with the same password have the same body', () => {
    const exported = (password) =>
        normaliseBody(Buffer.from(`<?xml version="1.0"?><user username="student"><password>${password}</password></user>`), '', origin);
    const first = exported(`{pbkdf2-sha256-600000}${'0123456789abcdef'.repeat(6)}`);
    assert.deepEqual(exported(`{pbkdf2-sha256-600000}${'fedcba9876543210'.repeat(6)}`), first);
    assert.notDeepEqual(exported(`{pbkdf2-sha256-1000}${'0123456789abcdef'.repeat(6)}`), first, 'fewer iterations');
    assert.notDeepEqual(exported(`{pbkdf2-sha256-600000}${'0123456789abcdef'.repeat(4)}`), first, 'a shorter hash');
    assert.notDeepEqual(exported('(MD5)mhmjKvf2F3gPizS9DrA+CsFmqj74oTSb'), first, 'an old hash');
});

test('a health check on day 1 to 9 matches its recording from a two-digit day', () => {
    // HealthCheckController writes the time with java.time's RFC_1123_DATE_TIME, in 5.17.9 and
    // in 6.0, and that formatter writes the day without a leading zero, as in
    // "Sun, 8 Nov 2026 06:43:24 GMT". The fixture holds the masked date.
    const path = '/uPortal/health-check?detail=ALL';
    const recorded = [answered('guest', path, { kind: 'json', value: { Time: { 'Current Time': '{http-date}' } } })];
    const actual = [answered('guest', path, json(path, { Time: { 'Current Time': 'Sun, 8 Nov 2026 06:43:24 GMT' } }))];
    const result = run(recorded, actual, []);
    assert.deepEqual(result.failures.flatMap((f) => f.differences.flatMap((d) => d.detail)), []);
    assert.equal(result.failed, false);
});

test('a header date that loses the leading zero of its day still shows', () => {
    // RFC 9110 requires IMF-fixdate, with a two-digit day, in header fields
    const path = '/uPortal/media/skins/respondr/defaultSkin.css';
    const expires = (value) => normaliseResponse({ status: 200, headers: new Headers({ expires: value }), setCookies: [], body: Buffer.alloc(0) }, origin);
    const recorded = [{ ...exchange('guest', path, 200), response: expires('Thu, 15 Oct 2026 17:21:39 GMT') }];
    assert.equal(run(recorded, [{ ...recorded[0], response: expires('Sun, 08 Nov 2026 06:43:24 GMT') }], []).failed, false);
    const result = run(recorded, [{ ...recorded[0], response: expires('Sun, 8 Nov 2026 06:43:24 GMT') }], []);
    assert.deepEqual(
        result.failures.flatMap((f) => f.differences),
        [{ field: 'header:expires', from: '{http-date}', to: 'Sun, 8 Nov 2026 06:43:24 GMT' }]
    );
});

test("the entity type id in a person's principal key is a generated id", () => {
    // uPortal numbers the entity types in the order it imports their files, which is the order
    // the file system lists them. The same uPortal build gave IPerson 14 on one
    // image of the CI runner and 13 on a later one.
    const path = '/uPortal/api/entities/person/admin.json';
    const recorded = [answered('admin', path, { kind: 'json', value: { jsonEntityBean: { principalString: '14.admin' } } })];
    const now = (principalString) => [answered('admin', path, json(path, { jsonEntityBean: { principalString } }))];
    const result = run(recorded, now('13.admin'), []);
    assert.deepEqual(result.failures.flatMap((f) => f.differences.flatMap((d) => d.detail)), []);
    assert.equal(result.failed, false);
    // A principal key in another form still shows
    assert.equal(run(recorded, now('PERSON.admin'), []).failed, true);
    assert.equal(run(recorded, now('13.staff'), []).failed, true);
});

test('the CSRF token in an action URL may have the form of 5.17 or of 6, and nothing else', () => {
    // 5.17 writes a UUID. 6 writes 96 characters of base64url that change on every request.
    const path = '/uPortal/p/search/max/render.uP';
    const to = (token) => normaliseResponse({ status: 302, headers: new Headers({ location: `/uPortal/p/search/max/action.uP?_csrf=${token}&pP_a=b` }), setCookies: [], body: Buffer.alloc(0) }, origin);
    const recorded = [{ ...exchange('student', path, 302), response: to('0b1f7a52-6d2e-4c57-9a43-1f0e8d7c6b5a') }];
    const now = (token) => run(recorded, [{ ...recorded[0], response: to(token) }], []).failed;
    assert.equal(now('Ab-_'.repeat(24)), false);
    assert.equal(now('Ab-_'.repeat(23)), true, 'a shorter text');
    assert.equal(now(''), true, 'no token');
});

// A cookie as the fixtures of 5.17 on Tomcat 8.5 have it, and headers as Tomcat 11 writes them
const COUNTER = { name: 'COUNT', path: '/uPortal', secure: true, httponly: true };
const RECORDED_SET = { ...COUNTER, value: 'set', 'max-age': '30', expires: 'set' };
const RECORDED_DELETED = { ...COUNTER, value: 'empty', 'max-age': '0', expires: 'set' };
const inAMinute = () => new Date(Date.now() + 60_000).toUTCString();

function replayCookie(recordedCookie, header) {
    const withCookie = (cookie) => [{ ...exchange('guest', '/uPortal/', 200), response: { ...response(200), cookies: [cookie] } }];
    const actual = normaliseCookie(header);
    const inTheCrawl = run(withCookie(recordedCookie), withCookie(actual), []);
    const page = (cookie) => ({ ...security, headers: { 'guest /uPortal/': { status: 200, cookies: [cookie] } } });
    const inTheSnapshot = run([], [], [], { recordedSecurity: page(recordedCookie), security: page(actual) });
    const atTheLogin = run([], [], [], { recordedSecurity: { ...security, loginCookies: [recordedCookie] }, security: { ...security, loginCookies: [actual] } });
    assert.equal(inTheSnapshot.failed, inTheCrawl.failed, 'the header snapshot agrees');
    assert.equal(atTheLogin.failed, inTheCrawl.failed, 'the login agrees');
    return inTheCrawl.failed ? 'fails' : 'passes';
}

test('the order of the attributes of a cookie does not count', () => {
    assert.equal(replayCookie(RECORDED_SET, `COUNT=1; Expires=${inAMinute()}; Max-Age=30; Path=/uPortal; Secure; HttpOnly`), 'passes');
});

test('a changed or missing attribute of a cookie fails', () => {
    for (const header of [
        `COUNT=1; Expires=${inAMinute()}; Max-Age=60; Path=/uPortal; Secure; HttpOnly`,
        `COUNT=1; Expires=${inAMinute()}; Path=/uPortal; Secure; HttpOnly`,
        'COUNT=1; Max-Age=30; Path=/uPortal; Secure; HttpOnly',
        `COUNT=1; Expires=${inAMinute()}; Max-Age=30; Path=/uPortal; HttpOnly`,
        `COUNT=1; Expires=${inAMinute()}; Max-Age=30; Path=/uPortal; Secure`,
        `COUNT=1; Expires=${inAMinute()}; Max-Age=30; Path=/; Secure; HttpOnly`,
    ]) {
        assert.equal(replayCookie(RECORDED_SET, header), 'fails', header);
    }
});

test('a cookie can be deleted by Max-Age or by an Expires in the past', () => {
    const over = 'Thu, 01 Jan 1970 00:00:10 GMT';
    for (const header of [
        `COUNT=; Max-Age=0; Expires=${over}; Path=/uPortal; Secure; HttpOnly`,
        `COUNT=; Expires=${over}; Path=/uPortal; Secure; HttpOnly`,
        'COUNT=; Max-Age=0; Path=/uPortal; Secure; HttpOnly',
    ]) {
        assert.equal(replayCookie(RECORDED_DELETED, header), 'passes', header);
    }
});

test('a cookie that should be deleted and is not fails', () => {
    for (const header of [
        // Empty, but the browser keeps it
        'COUNT=; Path=/uPortal; Secure; HttpOnly',
        `COUNT=; Expires=${inAMinute()}; Path=/uPortal; Secure; HttpOnly`,
        'COUNT=; Expires=soon; Path=/uPortal; Secure; HttpOnly',
        // Max-Age counts, and not Expires (RFC 6265, 5.3)
        'COUNT=; Max-Age=30; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/uPortal; Secure; HttpOnly',
        `COUNT=1; Expires=${inAMinute()}; Max-Age=30; Path=/uPortal; Secure; HttpOnly`,
        // Another cookie of the same name
        'COUNT=; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/; Secure; HttpOnly',
    ]) {
        assert.equal(replayCookie(RECORDED_DELETED, header), 'fails', header);
    }
});

test('a cookie that is deleted now and was set before fails', () => {
    assert.equal(replayCookie(RECORDED_SET, 'COUNT=; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/uPortal; Secure; HttpOnly'), 'fails');
});

test('a registry entry may name the attributes of a cookie in any order', () => {
    const cookie = { name: 'JSESSIONID', value: 'set', path: '/', httponly: true };
    const recorded = [{ ...exchange('guest', '/uPortal/health-check', 200), response: { ...response(200), cookies: [cookie] } }];
    const actual = [exchange('guest', '/uPortal/health-check', 200)];
    const explains = (from) => !run(recorded, actual, [entry({ id: 'e', path: '/uPortal/health-check', field: 'cookie:JSESSIONID', from, to: null })]).failed;
    assert.equal(explains(cookie), true);
    assert.equal(explains({ ...cookie, secure: true }), false);
});

const suiteRequests = JSON.parse(readFileSync(new URL('fixtures/5.17/suite-requests.json', import.meta.url), 'utf8')).requests;

test('the harvest takes page views only', () => {
    for (const { method, path } of suiteRequests) assert.equal(isPageView(method, path), true, path);
    assert.equal(isPageView('POST', '/uPortal/p/example/max/render.uP'), false);
    assert.equal(isPageView('GET', '/uPortal/api/example'), false);
    assert.equal(isPageView('GET', '/uPortal/p/example/max/render.uP?pP__eventId=example'), false);
    assert.equal(isPageView('GET', '/uPortal/p/example/max/render.uP?pP__eventId=next&pP__eventId=example'), false);
});

test('a session sends the redirect count that a request asks for', () => {
    const name = 'UrlCanonicalizingFilter.REDIRECT_COUNT';
    const session = new Session('http://localhost');
    session.setRedirectCount(4);
    assert.equal(session.cookieHeader('/uPortal/p/example'), `${name}=4`);
    // The portal's own cookie takes its place
    session.store([`${name}=5; Path=/uPortal; Max-Age=30; Secure; HttpOnly`], '/uPortal/p/example');
    assert.equal(session.cookieHeader('/uPortal/p/example'), `${name}=5`);
    session.setRedirectCount(0);
    assert.equal(session.cookieHeader('/uPortal/p/example'), '');
});

test('the redirect counts in the list are ones that the portal can have', () => {
    const counts = suiteRequests.filter((r) => r.redirects !== undefined).map((r) => r.redirects);
    assert.ok(counts.every((count) => Number.isInteger(count) && count >= 0 && count <= 5));
});

const page = (...outline) => response(200, undefined, { kind: 'html', outline });
const classChange = (before, now) =>
    run(
        [{ ...exchange('student', '/uPortal/p/x', 200), response: page(before) }],
        [{ ...exchange('student', '/uPortal/p/x', 200), response: page(now) }],
        [],
    );

test('the Bootstrap 6 name of a class is no difference', () => {
    for (const [before, now] of [
        ['  button#save.btn.btn-primary[type=submit] "Save"', '  button#save.btn.btn-solid.theme-primary[type=submit] "Save"'],
        ['  div#region.col-md-8.col-sm-6.text-start', '  div#region.md:col-8.sm:col-6.text-start'],
        ['  a#options.btn.btn-link.dropdown-toggle[href=#]', '  a#options.btn.btn-link[href=#]'],
    ]) {
        assert.equal(classChange(before, now).failed, false, before);
    }
});

test('another class, and a new name that turns into an old one, still show', () => {
    for (const [before, now] of [
        ['  button.btn.btn-primary', '  button.btn.btn-solid.theme-danger'],
        ['  button.btn.btn-solid.theme-primary', '  button.btn.btn-primary'],
        ['  div#region.col-md-8', '  div#region.md:col-4'],
        ['  h2.title "hidden.hidden"', '  h2.title "d-none.d-none"'],
    ]) {
        assert.equal(classChange(before, now).failed, true, before);
    }
});
