/* global console, process, URL, URLSearchParams */
// HTTP differential replay and security matrix (docs/http-replay.md).
//
//   node tests/replay/replay.mjs record --origin http://localhost:8080 [--suite suite.json] [--out dir] [--label text]
//   node tests/replay/replay.mjs replay --origin http://localhost:8080 [--fixtures dir] [--report file] [--actual saved.json]
//                                       [--upgrading path/to/UPGRADING-6.0.md] [--self-check true] [--registry file]
//
// record  runs the route crawl (routes.json) and the requests the Playwright suite made (from
//         harvest.mjs) as every role against a freshly initialised portal, plus the security
//         checks, and writes the normalised results as fixtures (default tests/replay/fixtures/5.17).
// replay  runs the same requests against another freshly initialised portal and compares every
//         response with the fixtures. A difference fails unless intended-differences.json lists
//         it. Writes a Markdown report (to $GITHUB_STEP_SUMMARY too) and error annotations.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, headingsOf, loadRegistry } from './evaluate.mjs';
import {
    LOCAL_ACCOUNTS,
    NORMALISER_VERSION,
    ROLES,
    SECURITY_HEADERS,
    Session,
    currentUser,
    exchangeKey,
    login,
    nodeIdResolver,
    normaliseCookie,
    normaliseResponse,
    outcome,
    renormalise,
    resolvePath,
    sessionFor,
} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [command, ...rest] = process.argv.slice(2);
const options = {};
for (let i = 0; i < rest.length; i += 2) options[rest[i].replace(/^--/, '')] = rest[i + 1];
const origin = (options.origin ?? 'http://localhost:8080').replace(/\/$/, '');
const fixtures = options.fixtures ?? options.out ?? join(here, 'fixtures', '5.17');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`);

// ---------------------------------------------------------------------------------------------
// The plan: what is requested, as whom, in which order
// ---------------------------------------------------------------------------------------------

// Suite requests that are not replayed on another portal: they name something by a generated id, which
// differs from machine to machine (see the generated ids in lib.mjs): a typed principal key (14.admin), a group or category key
// (local.22), a permission activity (/permissions/13/) or a portlet id (pP_portletId=97).
const replayable = (path) =>
    !/[?&](principal|principals%5B%5D|principals\[\]|pP_principalKey)=\d+\./.test(path) &&
    !/\blocal\.\d+|\/permissions\/\d+\/|[?&]pP_portletId=\d+|PORTLET_ID\.\d+/.test(path);

/**
 * What 6.0 has to answer to a request, as "<status> <outcome>", or undefined. Such a request is judged
 * by that answer alone. No recording has it, and the reference gets it only when later requests need
 * what it creates ("csrfHeader").
 */
const expectation = (route, role) => (typeof route.expect === 'object' ? route.expect[role] : route.expect);

function plan(routes, suite, { reference = false } = {}) {
    const suiteRoles = [...new Set((suite?.requests ?? []).map((r) => r.role))].filter((r) => !ROLES.includes(r)).sort();
    const items = [];
    for (const role of [...ROLES, ...suiteRoles]) {
        const forRole = (route) => !route.roles || route.roles.includes(role);
        const crawl = ROLES.includes(role) ? routes.routes.filter((r) => !r.probe && forRole(r)) : [];
        const portlets = ROLES.includes(role)
            ? routes.portlets.flatMap((fname) => routes.portletStates.map((state) => ({ path: `/uPortal/p/${fname}/${state}/render.uP` })))
            : [];
        const fromSuite = (suite?.requests ?? []).filter((r) => r.role === role && replayable(r.path));
        const probes = ROLES.includes(role) ? routes.routes.filter((r) => r.probe && forRole(r)) : [];
        for (const route of [...crawl, ...portlets]) items.push({ set: 'crawl', role, method: route.method ?? 'GET', path: route.path, route });
        for (const request of fromSuite)
            items.push({ set: 'suite', role, method: request.method, path: request.path, headers: request.headers, route: request });
        for (const route of probes) items.push({ set: 'crawl', probe: route.probe, role, method: route.method ?? 'GET', path: route.path, route });
    }
    return reference ? items.filter((item) => item.route.csrfHeader || expectation(item.route, item.role) === undefined) : items;
}

const itemKey = (item) => {
    const headers = item.headers ?? item.route?.headers;
    const token = (item.csrfToken ?? item.route?.csrfToken) ? ' with _csrf' : '';
    const body = item.requestBody ?? item.route?.body;
    return `${item.set} ${exchangeKey(item)}${token}${headers && Object.keys(headers).length > 0 ? ` ${JSON.stringify(headers)}` : ''}${body ? ` body ${body}` : ''}`;
};

async function execute(items) {
    const exchanges = [];
    let session;
    let current;
    let resolver;
    let csrfMeta = {};
    let done = 0;
    for (const item of items) {
        if (item.role !== current) {
            current = item.role;
            session = await sessionFor(origin, item.role);
            resolver = nodeIdResolver();
            csrfMeta = {};
        }
        const { route } = item;
        if (route.redirects !== undefined) session.setRedirectCount(route.redirects);
        const headers = { ...route.headers };
        if (route.contentType) headers['content-type'] = route.contentType;
        // Recorded paths carry the recording portal's layout node ids
        let url = resolvePath(item.path, resolver);
        if (route.csrfToken) {
            // The token the portal puts into its own action URLs for this session: a UUID in 5.17,
            // 96 characters in 6
            const page = await session.send('GET', '/uPortal/f/welcome/normal/render.uP');
            const token = page.body.toString('utf8').match(/[?&;]_csrf=([0-9A-Za-z_-]+)/)?.[1] ?? 'none';
            url += `${url.includes('?') ? '&' : '?'}_csrf=${token}`;
        }
        if (route.csrfHeader) {
            // Setup requests send the session's CSRF header, as the portal's own scripts do
            // (up.csrfHeaders()), from the last page this session loaded: another request here would
            // change the UrlCanonicalizingFilter cookie the next requests see. In a recording of
            // 5.17 the header is "none".
            headers[csrfMeta.header ?? 'X-CSRF-TOKEN'] = csrfMeta.token ?? 'none';
        }
        const response = await session.send(item.method, url, { body: route.body, headers });
        const page = response.body.toString('utf8');
        const meta = (name) => page.match(new RegExp(`<meta[^>]*name="${name}"[^>]*content="([^"]*)"`))?.[1];
        if (meta('_csrf')) csrfMeta = { header: meta('_csrf_header'), token: meta('_csrf') };
        if (item.set === 'crawl' && item.method === 'GET') resolver.learn(item.path, response.body);
        const exchange = { set: item.set, role: item.role, method: item.method, path: item.path };
        const requestHeaders = item.headers ?? route.headers;
        if (requestHeaders && Object.keys(requestHeaders).length > 0) exchange.headers = requestHeaders;
        if (item.probe) exchange.probe = item.probe;
        if (route.csrfToken) exchange.csrfToken = true;
        if (route.body) exchange.requestBody = route.body;
        exchange.response = normaliseResponse(response, origin, item.path);
        exchanges.push(exchange);
        if (++done % 250 === 0) console.error(`  ${done}/${items.length} requests`);
    }
    return exchanges;
}

// ---------------------------------------------------------------------------------------------
// Security checks
// ---------------------------------------------------------------------------------------------

/** Logs in through CAS's login form, the way a browser does; returns whether the portal knows the user. */
async function casLogin(username, password) {
    const session = new Session(origin);
    const service = `${origin}/uPortal/Login`;
    const form = await session.send('GET', `/cas/login?service=${encodeURIComponent(service)}`);
    const html = form.body.toString('utf8');
    const hidden = Object.fromEntries([...html.matchAll(/<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const action = html.match(/<form[^>]*action="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&') ?? '/cas/login';
    const body = new URLSearchParams({ ...hidden, username, password }).toString();
    const posted = await session.send('POST', action.startsWith('/') ? action : `/cas/${action}`, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    const location = posted.headers.get('location') ?? '';
    if (!(posted.status === 302 && location.includes('ticket='))) return { formStatus: form.status, status: posted.status, ok: false };
    const ticketUrl = new URL(location);
    const { response } = await session.follow(`${ticketUrl.pathname}${ticketUrl.search}`);
    const user = await currentUser(session);
    return { formStatus: form.status, status: posted.status, ok: response.status === 200 && user === username };
}

async function casOutcome(username, password) {
    try {
        return (await casLogin(username, password)).ok ? 'accepted' : 'refused';
    } catch (error) {
        return `error: ${String(error.message ?? error).replaceAll(/\d+/g, '9')}`;
    }
}

// Pages whose security headers and cookies are kept as a readable snapshot (also compared as
// part of the crawl).
const SNAPSHOT_PAGES = [
    ['guest', '/uPortal/'],
    ['guest', '/uPortal/f/welcome/normal/render.uP'],
    ['guest', '/uPortal/api/session.json'],
    ['guest', '/uPortal/health-check'],
    ['guest', '/uPortal/media/skins/respondr/defaultSkin.css'],
    ['admin', '/uPortal/f/welcome/normal/render.uP'],
    ['admin', '/uPortal/p/portlet-admin/max/render.uP'],
    ['admin', '/uPortal/api/v5-0/people/me'],
    ['admin', '/uPortal/api/portlet-list/'],
];

async function securityChecks(exchanges) {
    const logins = {};
    for (const account of LOCAL_ACCOUNTS) {
        const right = await login(new Session(origin), account);
        const wrong = await login(new Session(origin), account, `${account}-wrong`);
        logins[account] = {
            portal: { password: right.ok ? 'accepted' : `refused (${right.status})`, wrongPassword: wrong.ok ? 'accepted' : 'refused' },
            cas: { password: await casOutcome(account, account), wrongPassword: await casOutcome(account, `${account}-wrong`) },
        };
    }
    // The session cookie the portal sets when a user logs in, with its attributes
    const session = new Session(origin);
    const query = new URLSearchParams({ userName: 'student', password: 'student' });
    const loginResponse = await session.send('GET', `/uPortal/Login?${query}`);
    const loginCookies = loginResponse.setCookies.map((c) => normaliseCookie(c)).sort((a, b) => a.name.localeCompare(b.name));

    const headers = {};
    for (const [role, path] of SNAPSHOT_PAGES) {
        const exchange = exchanges.find((e) => e.set === 'crawl' && e.role === role && e.path === path && e.method === 'GET');
        if (!exchange) continue;
        const values = Object.fromEntries(SECURITY_HEADERS.map((h) => [h, exchange.response.headers?.[h] ?? null]));
        headers[`${role} ${path}`] = { status: exchange.response.status, ...values, cookies: exchange.response.cookies ?? [] };
    }
    return { logins, loginCookies, headers };
}

function securityMatrix(exchanges) {
    const matrix = {};
    for (const exchange of exchanges.filter((e) => e.set === 'crawl')) {
        const route = `${exchange.method} ${exchange.path}`;
        matrix[route] ??= {};
        matrix[route][exchange.role] = `${exchange.response.status} ${outcome(exchange.response)}`;
    }
    return matrix;
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/** How many lines of a body the report shows. The rules judge all of them. */
const SHOWN_LINES = 40;

async function record() {
    const routes = readJson(join(here, 'routes.json'));
    const suite = options.suite
        ? readJson(options.suite)
        : existsSync(join(fixtures, 'suite-requests.json'))
          ? readJson(join(fixtures, 'suite-requests.json'))
          : null;
    mkdirSync(fixtures, { recursive: true });
    if (options.suite) writeJson(join(fixtures, 'suite-requests.json'), suite);
    const items = plan(routes, suite, { reference: true });
    console.error(`record: ${items.length} requests against ${origin}`);
    const unrecorded = new Set(items.filter((item) => expectation(item.route, item.role) !== undefined).map((item) => itemKey(item)));
    const exchanges = (await execute(items)).filter((exchange) => !unrecorded.has(itemKey(exchange)));
    const security = await securityChecks(exchanges);
    const matrix = securityMatrix(exchanges);
    const label = options.label ?? 'uPortal 5.17';
    writeJson(join(fixtures, 'meta.json'), {
        $comment: 'How these fixtures were recorded; see docs/http-replay.md',
        label,
        normaliserVersion: NORMALISER_VERSION,
        roles: [...new Set(exchanges.map((e) => e.role))],
        counts: {
            crawl: exchanges.filter((e) => e.set === 'crawl').length,
            suite: exchanges.filter((e) => e.set === 'suite').length,
            routes: Object.keys(matrix).length,
        },
    });
    writeJson(
        join(fixtures, 'crawl.json'),
        exchanges.filter((e) => e.set === 'crawl'),
    );
    writeJson(
        join(fixtures, 'suite.json'),
        exchanges.filter((e) => e.set === 'suite'),
    );
    writeJson(join(fixtures, 'security.json'), security);
    writeJson(join(fixtures, 'security-matrix.json'), matrix);
    console.error(`record: wrote ${exchanges.length} exchanges and ${Object.keys(matrix).length} matrix routes to ${fixtures}`);
}

const escapeCell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
const show = (value) => (value === null || value === undefined ? '(none)' : typeof value === 'string' ? value : JSON.stringify(value));

function annotate(message) {
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=HTTP replay::${message.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
}

async function replay() {
    const routes = readJson(join(here, 'routes.json'));
    const meta = readJson(join(fixtures, 'meta.json'));
    if (meta.normaliserVersion !== NORMALISER_VERSION) {
        throw new Error(
            `The fixtures were normalised with version ${meta.normaliserVersion}, this code is version ${NORMALISER_VERSION}: re-record them (docs/http-replay.md)`,
        );
    }
    const suiteRequests = existsSync(join(fixtures, 'suite-requests.json')) ? readJson(join(fixtures, 'suite-requests.json')) : null;
    const expected = [...readJson(join(fixtures, 'crawl.json')), ...readJson(join(fixtures, 'suite.json'))];
    const selfCheck = options['self-check'] === 'true';
    const items = plan(routes, suiteRequests, { reference: selfCheck });
    const expectations = new Map(items.map((item) => [itemKey(item), expectation(item.route, item.role)]).filter(([, answer]) => answer !== undefined));
    console.error(`replay: ${items.length} requests against ${origin}, compared with ${meta.label}`);
    // --actual re-evaluates a saved run (build/replay/actual.json), for example after editing the
    // registry or a mask. The current masks apply to its responses, as they do to the recording.
    const saved = options.actual ? readJson(options.actual) : null;
    const actual = saved ? saved.exchanges.map((e) => ({ ...e, response: renormalise(e.response, e.path) })) : await execute(items);
    const upgrading = options.upgrading ? headingsOf(readFileSync(options.upgrading, 'utf8')) : null;
    const registry = loadRegistry(readJson(options.registry ?? join(here, 'intended-differences.json')), upgrading);
    const recordedMatrix = readJson(join(fixtures, 'security-matrix.json'));
    const actualMatrix = securityMatrix(actual.filter((e) => !expectations.has(itemKey(e))));
    const recordedSecurity = readJson(join(fixtures, 'security.json'));
    const security = saved ? saved.security : await securityChecks(actual);
    const result = evaluate({
        recorded: expected,
        actual,
        keyOf: itemKey,
        recordedMatrix,
        actualMatrix,
        recordedSecurity,
        security,
        registry,
        expectations,
        selfCheck,
    });
    const {
        failed,
        compared,
        bodyLines,
        failures,
        intended,
        privilegeGains,
        lostAccess,
        unexpected,
        matrixChanges,
        securityChanges,
        securityFailures,
        stale,
        unusedElsewhere,
        missing,
        problems,
    } = result;

    // Report
    const lines = [];
    lines.push(`## HTTP replay against ${meta.label}: ${failed ? 'differences found' : 'no unexplained differences'}`);
    lines.push('');
    lines.push(
        `* Requests: ${actual.length} (${actual.filter((e) => e.set === 'crawl').length} crawl, ${actual.filter((e) => e.set === 'suite').length} from the Playwright suite), roles: ${[...new Set(actual.map((e) => e.role))].join(', ')}`,
    );
    const skipped = (suiteRequests?.requests ?? []).filter((r) => !replayable(r.path)).length;
    if (skipped > 0) lines.push(`* Suite requests not replayed because they name a generated id: ${skipped}`);
    lines.push(
        `* Compared with the recording: ${compared}; unexplained differences in ${failures.length} exchanges; intended differences applied: ${intended.length}`,
    );
    lines.push(`* Changed lines of JSON and HTML bodies: ${bodyLines}, and each was judged`);
    lines.push(
        `* Security matrix: ${Object.keys(recordedMatrix).length} routes x ${ROLES.length} roles; changed cells: ${matrixChanges.length} (${matrixChanges.filter((c) => !c.registered).length} unexplained)`,
    );
    lines.push(`* Requests that 6.0 has to answer in one way ("expect" in routes.json): ${expectations.size}; other answers: ${unexpected.length}`);
    lines.push(`* Logins and header snapshot: ${securityChanges.length} changes (${securityFailures.length} unexplained)`);
    if (missing.length > 0) lines.push(`* Recorded but not replayed: ${missing.length} (routes.json changed? re-record)`);
    if (unusedElsewhere.length > 0)
        lines.push(`* Registry entries for other machines, unused here: ${unusedElsewhere.map((s) => `${s.id} (${s.where})`).join(', ')}`);
    const fail = (title, rows) => {
        if (rows.length === 0) return;
        lines.push('', `### ${title}`, '', ...rows.map((row) => `* ${row}`));
        for (const row of rows) annotate(`${title}: ${row}`);
    };
    fail(
        'Privilege gains (rule 1, no registry entry excuses them)',
        privilegeGains.map((g) => `\`${escapeCell(itemKey(g.exchange))}\`: ${g.from} -> ${g.to}`),
    );
    fail(
        'Lost access without an UPGRADING-6.0.md section (rule 2)',
        lostAccess.map((g) => `\`${escapeCell(itemKey(g.exchange))}\`: ${g.from} -> ${g.to}`),
    );
    fail(
        'Answers that 6.0 must not give (rule 6)',
        unexpected.map((u) => `\`${escapeCell(u.key)}\`: expected ${u.expected}, got ${u.answer}`),
    );
    fail(
        'Registry entries that matched nothing (rule 4)',
        stale.map((s) => `${s.id}: remove it, or give it "where" and "whereReason"`),
    );
    fail('Registry problems', problems);
    if (securityFailures.length > 0) {
        lines.push('', '### Security changes', '', '| Check | 5.17 | Now |', '| --- | --- | --- |');
        for (const change of securityFailures)
            lines.push(`| \`${escapeCell(change.path)}\` | ${escapeCell(show(change.from))} | ${escapeCell(show(change.to))} |`);
        for (const change of securityFailures) annotate(`Security: ${change.path}: ${show(change.from)} -> ${show(change.to)}`);
    }
    const unexplainedCells = matrixChanges.filter((c) => !c.registered);
    if (unexplainedCells.length > 0) {
        lines.push('', '### Security matrix changes', '', '| Route | Role | 5.17 | Now |', '| --- | --- | --- | --- |');
        for (const change of unexplainedCells) lines.push(`| \`${escapeCell(change.route)}\` | ${change.role} | ${change.from} | ${change.to} |`);
    }
    if (failures.length > 0) {
        lines.push('', '### Unexplained differences', '');
        for (const { exchange, differences } of failures.slice(0, 150)) {
            lines.push(`<details><summary><code>${escapeCell(itemKey(exchange))}</code>: ${differences.map((d) => d.field).join(', ')}</summary>`, '', '```');
            for (const difference of differences) {
                if (difference.detail) {
                    const { detail, unexplained } = difference;
                    lines.push(`${difference.field}, ${unexplained.length} of ${detail.length} changed lines without an entry:`, ...unexplained.slice(0, SHOWN_LINES).map((d) => `  ${d}`));
                    if (unexplained.length > SHOWN_LINES) lines.push(`  ... and ${unexplained.length - SHOWN_LINES} more`);
                } else lines.push(`${difference.field}: ${show(difference.from)} -> ${show(difference.to)}`);
            }
            lines.push('```', '</details>');
            annotate(
                `${itemKey(exchange)}: ${differences.map((d) => (d.detail ? `${d.field} (${d.unexplained.length} of ${d.detail.length} changes)` : `${d.field}: ${show(d.from)} -> ${show(d.to)}`)).join('; ')}`,
            );
        }
        if (failures.length > 150) lines.push('', `... and ${failures.length - 150} more`);
    }
    if (intended.length > 0) {
        const byEntry = new Map();
        for (const i of intended) byEntry.set(i.entry.id, (byEntry.get(i.entry.id) ?? 0) + 1);
        lines.push('', '### Intended differences applied', '', '| Registry entry | Differences | Reason | Log |', '| --- | --- | --- | --- |');
        for (const entry of registry.entries.filter((r) => byEntry.has(r.id)))
            lines.push(`| ${entry.id} | ${byEntry.get(entry.id)} | ${escapeCell(entry.reason)} | ${entry.log ?? ''} |`);
    }
    const report = `${lines.join('\n')}\n`;
    const reportPath = options.report ?? join('build', 'replay', 'report.md');
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, report);
    writeJson(join(dirname(reportPath), 'actual.json'), { exchanges: actual, security, matrix: actualMatrix });
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    console.log(report);
    process.exitCode = failed ? 1 : 0;
}

if (command === 'record') await record();
else if (command === 'replay') await replay();
else {
    console.error('usage: replay.mjs record|replay --origin <url> [options]; see docs/http-replay.md');
    process.exitCode = 2;
}
