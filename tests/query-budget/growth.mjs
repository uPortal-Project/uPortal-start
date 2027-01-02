// Which key requests cost more on a site with more data (docs/query-budgets.md, "Growth").
//
//   node tests/query-budget/growth.mjs data <directory> <portlets> <people> <groups>
//   node tests/query-budget/growth.mjs measure <sql log> <result.json>
//   node tests/query-budget/growth.mjs compare <small.json> <large.json> <more portlets> <more people> <more groups>
//
// growth.sh runs these for two sizes. Statement counts and bytes don't depend on the machine, so
// this compares those and no times.

import console from "node:console";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { countStatements, login, Session } from "./statements.mjs";

const GROUP = "Growth Test People";
// More preferences than a portlet usually has, so that a few hundred portlets need as much room in
// the caches of the preferences as a large site
const PREFERENCES = 8;
const CATEGORIES = ["Library", "News", "Research", "Services"];

// What a request may cost more, for each portlet, person or group: statements of the first call
// after a start, and bytes of the answer. Warm calls may cost only a few statements more in all.
// The registry reads the categories of each portlet on its own, and the list of who has permissions
// on a group reads the permissions of each of them, which is known.
// An answer that lists the data has to grow by atLeast bytes for each. If it doesn't, the data
// isn't in the portal and the other numbers mean nothing. An answer that lists no more than one
// page has to have the text in lists.
const REQUESTS = [
  { name: "student-login", user: "student", login: true, per: "portlets" },
  {
    name: "student-portlet-registry",
    user: "student",
    path: "api/v4-3/dlm/portletRegistry.json",
    per: "portlets",
    statements: 1.1,
    bytes: 700,
    atLeast: 100,
  },
  {
    name: "student-search",
    user: "student",
    path: "api/v5-0/portal/search?q=growth",
    per: "portlets",
    bytes: 50,
    lists: "growth-",
  },
  { name: "admin-login", user: "admin", login: true, per: "portlets" },
  {
    name: "admin-portlet-manager",
    user: "admin",
    path: "p/portlet-admin/max/render.uP",
    per: "portlets",
    bytes: 50,
    lists: "/admin/portlet-admin/portlet/edit?id=",
  },
  {
    name: "admin-large-group",
    user: "admin",
    path: ({ id }) => `api/entities/group/${id}.json`,
    per: "people",
    bytes: 400,
    atLeast: 100,
  },
  {
    name: "admin-group-permissions",
    user: "admin",
    path: ({ id }) => `api/assignments/group/${id}.json?includeInherited=true`,
    per: "groups",
    bytes: 350,
    atLeast: 100,
  },
  {
    name: "admin-group-permission-holders",
    user: "admin",
    path: ({ principalString }) =>
      `api/assignments/target/${principalString}.json?includeInherited=true`,
    per: "groups",
    statements: 1.1,
    bytes: 350,
    atLeast: 100,
  },
];

const XSI = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
const IO = "https://source.jasig.org/schemas/uportal/io";

const portlet = (n) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<portlet-definition xmlns="${IO}/portlet-definition" xmlns:up="https://source.jasig.org/schemas/uportal" ${XSI} version="4.0" xsi:schemaLocation="${IO}/portlet-definition ${IO}/portlet-definition/portlet-definition-4.0.xsd">
    <title>Growth ${n}</title>
    <name>Growth ${n}</name>
    <fname>growth-${n}</fname>
    <desc>Portlet ${n} of the growth test</desc>
    <type>CMS</type>
    <timeout>10000</timeout>
    <portlet-descriptor>
        <up:webAppName>/SimpleContentPortlet</up:webAppName>
        <up:portletName>cms</up:portletName>
    </portlet-descriptor>
    <category>${CATEGORIES[n % CATEGORIES.length]}</category>
    <group>Everyone</group>
    <permissions>
        <permission system="UP_PORTLET_SUBSCRIBE" activity="BROWSE">
            <group>Everyone</group>
        </permission>
    </permissions>
${Array.from(
  { length: PREFERENCES },
  (_, i) =>
    `    <portlet-preference><name>preference${i}</name><readOnly>false</readOnly><value>value ${i}</value></portlet-preference>\n`,
).join("")}</portlet-definition>
`;

const user = (n) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<user xmlns="${IO}/user" ${XSI} version="4.0" xsi:schemaLocation="${IO}/user ${IO}/user/user-4.0.xsd" username="growth-${n}">
    <default-user>defaultTemplateUser</default-user>
    <attribute><name>givenName</name><value>Person</value></attribute>
    <attribute><name>sn</name><value>Number ${n}</value></attribute>
</user>
`;

const group = (name, members) => `<?xml version="1.0" encoding="UTF-8"?>
<group script="classpath://org/jasig/portal/io/import-group_membership_v3-2.crn">
  <name>${name}</name>
  <entity-type>org.apereo.portal.security.IPerson</entity-type>
  <creator>system</creator>
  <description>A group of the growth test</description>
  <children>
${members.map((name) => `    <literal>${name}</literal>\n`).join("")}  </children>
</group>
`;

// The principal may see each of the targets
const permissions = (
  principal,
  targets,
) => `<?xml version="1.0" encoding="UTF-8"?>
<permission-set script="classpath://org/jasig/portal/io/import-permission_set_v3-1.crn">
  <owner>UP_GROUPS</owner>
  <principal-type>org.apereo.portal.groups.IEntityGroup</principal-type>
  <principal><group>${principal}</group></principal>
  <activity>VIEW_GROUP</activity>
${targets.map((name) => `  <target permission-type="GRANT"><group>${name}</group></target>\n`).join("")}</permission-set>
`;

function writeData(directory, portlets, people, groups) {
  const numbers = (count) => Array.from({ length: count }, (_, i) => i + 1);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  for (const n of numbers(portlets))
    writeFileSync(
      join(directory, `growth-${n}.portlet-definition.xml`),
      portlet(n),
    );
  for (const n of numbers(people))
    writeFileSync(join(directory, `growth-${n}.user.xml`), user(n));
  writeFileSync(
    join(directory, "growth.group-membership.xml"),
    group(
      GROUP,
      numbers(people).map((n) => `growth-${n}`),
    ),
  );
  for (const n of numbers(groups))
    writeFileSync(
      join(directory, `growth-${n}.group-membership.xml`),
      group(`Growth Group ${n}`, []),
    );
  // The group of the people may see each of the other groups, and each of those may see it
  writeFileSync(
    join(directory, "growth.permission-set.xml"),
    permissions(
      GROUP,
      numbers(groups).map((n) => `Growth Group ${n}`),
    ),
  );
  for (const n of numbers(groups))
    writeFileSync(
      join(directory, `growth-${n}.permission-set.xml`),
      permissions(`Growth Group ${n}`, [GROUP]),
    );
}

async function findGroup(session) {
  const { body } = await session.get(
    `api/entities.json?q=${encodeURIComponent(GROUP)}&entityType%5B%5D=group`,
  );
  const found = JSON.parse(body).jsonEntityBeanList[0];
  if (!found) throw new Error(`No group ${GROUP}`);
  return found;
}

async function measure(logFile) {
  // Warm up what every request needs, as query-budget.mjs does
  await new Session().get("f/welcome/normal/render.uP");
  const sessions = new Map();
  const results = {};
  for (const request of REQUESTS) {
    if (!request.login && !sessions.has(request.user)) {
      sessions.set(request.user, new Session());
      await login(sessions.get(request.user), request.user);
    }
    const path =
      typeof request.path === "function"
        ? request.path(await findGroup(sessions.get(request.user)))
        : request.path;
    const calls = [];
    for (let i = 0; i < 3; i++) {
      calls.push(
        await countStatements(logFile, async () => {
          if (!request.login) return sessions.get(request.user).get(path);
          await login(new Session(), request.user);
          return { status: 200, bytes: 0 };
        }),
      );
      if (calls[i].status !== 200)
        throw new Error(`${request.name}: HTTP ${calls[i].status}`);
      if (request.lists && !calls[i].body.includes(request.lists))
        throw new Error(`${request.name}: no ${request.lists} in the answer`);
    }
    results[request.name] = {
      first: calls[0].count,
      warm: calls[2].count,
      bytes: calls[2].bytes,
    };
  }
  return results;
}

function compare(small, large, more) {
  // As in query-budget.mjs
  for (const results of [small, large]) {
    if (Object.values(results).every((r) => r.first === 0 && r.warm === 0)) {
      console.log(
        "FAILED: no request counted a statement; p6spy did not log uPortal's SQL",
      );
      process.exit(1);
    }
  }
  const failures = [];
  for (const { name, per, statements = 0, bytes = 0, atLeast } of REQUESTS) {
    const [a, b] = [small[name], large[name]];
    const added = more[per];
    // A few statements more or less come from what expired meanwhile
    const allowed = {
      first: Math.ceil(statements * added) + 10,
      warm: 5,
      bytes: bytes * added + 2000,
    };
    const over = Object.keys(allowed).filter(
      (kind) => b[kind] - a[kind] > allowed[kind],
    );
    console.log(
      `${name.padEnd(30)} first ${a.first} -> ${b.first}, warm ${a.warm} -> ${b.warm}, ` +
        `${a.bytes} -> ${b.bytes} bytes  ${over.length > 0 ? "GROWS" : "ok"}`,
    );
    if (atLeast && b.bytes - a.bytes < atLeast * added)
      failures.push(
        `${name}: ${b.bytes - a.bytes} bytes more with ${added} more ${per}, at least ${atLeast * added} expected. Was the data imported?`,
      );
    for (const kind of over) {
      const slope = ((b[kind] - a[kind]) / added).toFixed(1);
      const unit = kind === "bytes" ? "bytes" : `statements (${kind})`;
      failures.push(
        `${name}: ${b[kind] - a[kind]} ${unit} more with ${added} more ${per}, ${slope} for each (at most ${allowed[kind]} more)`,
      );
    }
  }
  if (failures.length > 0) {
    console.log(`FAILED:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`OK: ${REQUESTS.length} requests don't grow with the data`);
}

const [command, ...args] = process.argv.slice(2);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
if (command === "data") {
  writeData(args[0], ...args.slice(1).map(Number));
} else if (command === "measure") {
  writeFileSync(
    args[1],
    `${JSON.stringify(await measure(args[0]), null, 2)}\n`,
  );
} else if (command === "compare") {
  const [portlets, people, groups] = args.slice(2).map(Number);
  const more = { portlets, people, groups };
  compare(json(args[0]), json(args[1]), more);
} else {
  console.error(`Unknown command: ${command}`);
  process.exit(2);
}
