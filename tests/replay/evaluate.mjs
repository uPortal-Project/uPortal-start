// The rules that decide whether a replay passes (docs/http-replay.md, "Rules"). replay.mjs feeds
// them a recording and a run; evaluate.check.mjs tests them with seeded violations.
//
//   1. No privilege gain: a request that 5.17 did not serve (401, 403, 404, 405, or a redirect to
//      the login) and that is served now (2xx) always fails. No registry entry can excuse it.
//   2. Lost access is a breaking change: a request that 5.17 served and that is not served now
//      fails unless a registry entry for its status names an UPGRADING-6.0.md section.
//   3. Entries that change what a user, admin or API client sees ("visible": true) name the
//      UPGRADING-6.0.md section adopters read about them in ("upgrading"), and that section exists.
//   4. A registry entry that matches nothing fails the run, unless it says where it applies
//      ("where", with a reason): an entry for one machine's tools does not apply in CI.
//   5. Every difference the registry does not list fails.
//   6. A request with an expected answer ("expect" in routes.json), such as a write without the
//      session's token, has to get exactly that answer. It isn't compared with the recording, and no
//      registry entry can excuse another answer.
import { canonicalCookie, compare, outcome, renormalise } from './lib.mjs';

// Auth outcomes (lib.mjs outcome()) in which the portal did not serve the request
export const NOT_SERVED = new Set(['unauthorized', 'forbidden', 'not-found', 'method-not-allowed', 'redirect-to-login']);
export const SERVED = new Set(['allowed']);

export function globToRegExp(glob) {
    return new RegExp(`^${glob.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
}

/** Registry entries with a matcher and a use count; problems with the entries themselves are listed. */
export function loadRegistry(document, upgradingHeadings = null) {
    const problems = [];
    const entries = document.differences.map((entry) => {
        const id = entry.id ?? '(no id)';
        if (!entry.reason || !entry.log) problems.push(`${id}: every entry needs a "reason" and a "log" reference`);
        if (typeof entry.visible !== 'boolean') problems.push(`${id}: say whether users, admins or API clients see the change ("visible": true or false)`);
        if (entry.visible && !entry.upgrading) problems.push(`${id}: a visible change names its UPGRADING-6.0.md section ("upgrading")`);
        if (entry.upgrading && upgradingHeadings && !upgradingHeadings.has(entry.upgrading)) {
            problems.push(`${id}: UPGRADING-6.0.md has no section "${entry.upgrading}"`);
        }
        if (entry.where && !entry.whereReason) problems.push(`${id}: "where" needs a "whereReason"`);
        // A cookie in an entry is compared in the same form as the cookies of the run
        const cookie = String(entry.field).startsWith('cookie:');
        const value = (v) => (cookie && v ? canonicalCookie(v) : v);
        return {
            ...entry,
            ...('from' in entry ? { from: value(entry.from) } : {}),
            ...('to' in entry ? { to: value(entry.to) } : {}),
            used: 0,
            // With a line, only that changed line of a JSON or HTML body has to match "detail"
            matches(exchange, difference, line) {
                if (!entry.path) return false;
                if (entry.roles && !entry.roles.includes(exchange.role)) return false;
                if (entry.method && entry.method !== exchange.method) return false;
                if (entry.methods && !entry.methods.includes(exchange.method)) return false;
                // 'status': the status the request answers now, whatever the difference is
                if ('status' in entry && entry.status !== exchange.response.status) return false;
                if (entry.set && entry.set !== exchange.set) return false;
                if (!globToRegExp(entry.path).test(exchange.path)) return false;
                if (entry.field !== '*' && !globToRegExp(entry.field).test(difference.field)) return false;
                if ('from' in entry && JSON.stringify(this.from) !== JSON.stringify(difference.from)) return false;
                if ('to' in entry && JSON.stringify(this.to) !== JSON.stringify(difference.to)) return false;
                if (entry.fromMatch && !new RegExp(entry.fromMatch).test(String(difference.from))) return false;
                if (entry.toMatch && !new RegExp(entry.toMatch).test(String(difference.to))) return false;
                // 'detail': a regular expression every changed line of a JSON or HTML body must match
                if (entry.detail) {
                    const pattern = new RegExp(entry.detail);
                    const lines = line === undefined ? difference.detail : [line];
                    if (!lines || !lines.every((l) => pattern.test(l))) return false;
                } else if (line !== undefined) {
                    return false;
                }
                return true;
            },
        };
    });
    return { entries, problems };
}

/** The headings (## and deeper) of UPGRADING-6.0.md, without the hashes. */
export function headingsOf(markdown) {
    return new Set([...markdown.matchAll(/^#{2,6}\s+(.+?)\s*$/gm)].map((m) => m[1].replaceAll('`', '')));
}

function walkChanges(a, b, path, out) {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) {
        for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walkChanges(a[key], b[key], `${path}.${key}`, out);
    } else {
        out.push({ path, from: a, to: b });
    }
}

/** The cookies of the header snapshot and the login in the form that a run has them in. */
function canonicalSecurity({ loginCookies, headers, ...rest }) {
    const pages = Object.entries(headers).map(([page, { cookies, ...values }]) => [
        page,
        { ...values, ...(cookies ? { cookies: cookies.map((c) => canonicalCookie(c)) } : {}) },
    ]);
    return { ...rest, loginCookies: loginCookies.map((c) => canonicalCookie(c)), headers: Object.fromEntries(pages) };
}

/**
 * Compares a run with its recording.
 *   recorded, actual: exchanges; keyOf: their identity
 *   recordedMatrix, actualMatrix: role x route outcomes; recordedSecurity, security: the checks
 *   expectations: the answers 6.0 has to give, by the identity of the request
 *   registry: from loadRegistry; selfCheck: a replay of the reference against itself, in which
 *   no registry entry is expected to match
 */
export function evaluate({ recorded, actual, keyOf, recordedMatrix, actualMatrix, recordedSecurity, security, registry, expectations = new Map(), selfCheck = false }) {
    const expectedByKey = new Map(recorded.map((e) => [keyOf(e), e]));
    const failures = [];
    const intended = [];
    const privilegeGains = [];
    const lostAccess = [];
    const unexpected = [];
    const open = new Map(expectations);
    let compared = 0;
    let bodyLines = 0;
    for (const exchange of actual) {
        const key = keyOf(exchange);
        // Rule 6: the expected answer decides, and nothing else
        if (expectations.has(key)) {
            const expected = expectations.get(key);
            const answer = `${exchange.response.status} ${outcome(exchange.response)}`;
            if (answer !== expected) unexpected.push({ key, expected, answer });
            open.delete(key);
            continue;
        }
        const before = expectedByKey.get(key);
        if (!before) {
            failures.push({ exchange, differences: [{ field: 'fixture', from: null, to: 'not recorded (re-record after changing routes.json)' }] });
            continue;
        }
        compared++;
        expectedByKey.delete(key);
        // The masks and sorting rules apply to the recording too, so a rule added later needs no re-record
        const expectedResponse = renormalise(before.response, before.path);
        const from = outcome(expectedResponse);
        const to = outcome(exchange.response);
        const unexplained = [];
        for (const difference of compare(expectedResponse, exchange.response)) {
            bodyLines += difference.detail?.length ?? 0;
            const entry = registry.entries.find((r) => r.matches(exchange, difference));
            // A body that changed for more than one registered reason: each changed line needs an
            // entry, and every entry that explains a line counts as used
            const byLine = !entry && difference.detail ? difference.detail.map((line) => registry.entries.find((r) => r.matches(exchange, difference, line))) : [];
            if (entry) {
                entry.used++;
                intended.push({ exchange, difference, entry });
            } else if (byLine.length > 0 && byLine.every(Boolean)) {
                for (const lineEntry of new Set(byLine)) {
                    lineEntry.used++;
                    intended.push({ exchange, difference, entry: lineEntry });
                }
            } else {
                // The lines without an entry, for the report
                const without = byLine.length > 0 ? difference.detail.filter((_, index) => !byLine[index]) : difference.detail;
                unexplained.push(without ? { ...difference, unexplained: without } : difference);
            }
        }
        // Rule 1: no registry entry excuses a request that is served now and was not before
        if (NOT_SERVED.has(from) && SERVED.has(to)) {
            privilegeGains.push({ exchange, from: `${expectedResponse.status} ${from}`, to: `${exchange.response.status} ${to}` });
        }
        // Rule 2: lost access needs a status entry that names its UPGRADING-6.0.md section
        if (SERVED.has(from) && NOT_SERVED.has(to)) {
            const excused = intended.some((i) => i.exchange === exchange && i.difference.field === 'status' && i.entry.upgrading);
            if (!excused) lostAccess.push({ exchange, from: `${expectedResponse.status} ${from}`, to: `${exchange.response.status} ${to}` });
        }
        if (unexplained.length > 0) failures.push({ exchange, differences: unexplained, recorded: before });
    }

    for (const [key, expected] of open) unexpected.push({ key, expected, answer: '(not requested)' });

    // The security matrix: every cell keeps its outcome unless its status or location change is
    // registered (a redirect's outcome depends on where it points)
    const matrixChanges = [];
    for (const [route, cells] of Object.entries(recordedMatrix)) {
        for (const [role, cell] of Object.entries(cells)) {
            const now = actualMatrix[route]?.[role] ?? '(not requested)';
            if (now === cell) continue;
            const [method, ...path] = route.split(' ');
            const registered = intended.some(
                (i) =>
                    i.exchange.set === 'crawl' &&
                    i.exchange.role === role &&
                    i.exchange.method === method &&
                    i.exchange.path === path.join(' ') &&
                    ['status', 'location'].includes(i.difference.field),
            );
            const gain = NOT_SERVED.has(cell.split(' ').slice(1).join(' ')) && SERVED.has(now.split(' ').slice(1).join(' '));
            matrixChanges.push({ route, role, from: cell, to: now, registered: registered && !gain, gain });
        }
    }

    // Logins and the header snapshot
    const securityChanges = [];
    const recordedChecks = canonicalSecurity(recordedSecurity);
    for (const part of ['logins', 'loginCookies', 'headers']) walkChanges(recordedChecks[part], security[part], part, securityChanges);
    const securityFailures = securityChanges.filter((change) => {
        const entry = registry.entries.find(
            (r) => r.security && globToRegExp(r.security).test(change.path) && (!('to' in r) || JSON.stringify(r.to) === JSON.stringify(change.to)),
        );
        if (!entry) return true;
        entry.used++;
        return false;
    });

    // Rule 4: entries that matched nothing, unless they say where they apply
    const stale = selfCheck ? [] : registry.entries.filter((r) => r.used === 0 && !r.where);
    const unusedElsewhere = selfCheck ? [] : registry.entries.filter((r) => r.used === 0 && r.where);

    const failed =
        failures.length > 0 ||
        privilegeGains.length > 0 ||
        lostAccess.length > 0 ||
        unexpected.length > 0 ||
        matrixChanges.some((c) => !c.registered) ||
        securityFailures.length > 0 ||
        stale.length > 0 ||
        registry.problems.length > 0;
    return {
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
        missing: [...expectedByKey.values()],
        problems: registry.problems,
    };
}
