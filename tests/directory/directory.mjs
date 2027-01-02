// A directory for a test portal that a spec can take away and bring back.
//
//   node tests/directory/directory.mjs <unboundid-ldapsdk.jar>
//
// Runs UnboundID's in-memory LDAP server with people.ldif on port 1389, and a proxy to it on
// port 1390, which the portal uses. A POST to port 1391 changes what the proxy does:
//
//   /pass     passes everything on (at the start)
//   /refuse   closes every connection and refuses new ones
//   /hang     accepts connections and never answers
//
// A POST to /person/<uid> with JSON, such as {"employeeType": ["chemist"]}, sets attributes of a person.
// An empty list removes the attribute.
//
// GET /data gives the files of data/, in the order in which the portal has to import them, as a list
// of name and XML. It needs Java 21 (JAVA_HOME). Stop it with Ctrl-C.

/* global Buffer, console, process */

import { execFile, spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";

const SERVER_PORT = 1389;
const PROXY_PORT = 1390;
const CONTROL_PORT = 1391;
const HOST = "127.0.0.1";

const jar = process.argv[2];
if (!jar) {
  console.error(
    "usage: node tests/directory/directory.mjs <unboundid-ldapsdk.jar>",
  );
  process.exit(2);
}
const java = process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, "bin", "java")
  : "java";
const server = spawn(
  java,
  [
    ...[
      "-Xmx64m",
      "-cp",
      jar,
      "com.unboundid.ldap.listener.InMemoryDirectoryServerTool",
    ],
    ...["--port", String(SERVER_PORT), "--baseDN", "dc=example,dc=edu"],
    ...["--ldifFile", path.join(import.meta.dirname, "people.ldif")],
    ...[
      "--additionalBindDN",
      "cn=portal",
      "--additionalBindPassword",
      "portal",
    ],
  ],
  { stdio: ["ignore", "inherit", "inherit"] },
);
server.on("exit", (code) => process.exit(code ?? 1));

let mode = "pass";
const pairs = new Set();

const proxy = net.createServer((client) => {
  const upstream = net.connect(SERVER_PORT, HOST);
  const pair = { client, upstream };
  pairs.add(pair);
  const end = () => {
    pairs.delete(pair);
    client.destroy();
    upstream.destroy();
  };
  for (const socket of [client, upstream]) {
    socket.on("error", end);
    socket.on("close", end);
  }
  client.pipe(upstream);
  upstream.pipe(client);
  if (mode === "hang") {
    client.pause();
    upstream.pause();
  }
});

const modes = {
  async pass() {
    for (const { client, upstream } of pairs) {
      client.resume();
      upstream.resume();
    }
    if (!proxy.listening) await listen(proxy, PROXY_PORT);
  },
  async refuse() {
    if (proxy.listening) proxy.close();
    for (const { client } of pairs) client.destroy();
  },
  async hang() {
    if (!proxy.listening) await listen(proxy, PROXY_PORT);
    for (const { client, upstream } of pairs) {
      client.pause();
      upstream.pause();
    }
  },
};

function listen(target, port) {
  return new Promise((resolve, reject) => {
    target.once("error", reject);
    target.listen(port, HOST, resolve);
  });
}

const DATA_TYPES = [
  "pags-group",
  "user",
  "fragment-definition",
  "fragment-layout",
];

async function data() {
  const files = [];
  for (const type of DATA_TYPES) {
    const directory = path.join(import.meta.dirname, "data", type);
    for (const name of await readdir(directory)) {
      const xml = await readFile(path.join(directory, name), "utf8");
      files.push({ name, xml });
    }
  }
  return files;
}

/** Changes the person with the LDAP server's own tool. */
async function changePerson(uid, attributes) {
  const base64 = (value) => Buffer.from(value).toString("base64");
  const changes = Object.entries(attributes).map(([name, values]) =>
    [
      `replace: ${name}`,
      ...values.map((value) => `${name}:: ${base64(value)}`),
      "-",
    ].join("\n"),
  );
  const ldapmodify = promisify(execFile)(java, [
    ...["-cp", jar, "com.unboundid.ldap.sdk.unboundidds.tools.LDAPModify"],
    ...["--hostname", HOST, "--port", String(SERVER_PORT)],
    ...["--bindDN", "cn=portal", "--bindPassword", "portal"],
  ]);
  ldapmodify.child.stdin.end(
    [
      `dn: uid=${uid},ou=people,dc=example,dc=edu`,
      "changetype: modify",
      ...changes,
      "",
    ].join("\n"),
  );
  await ldapmodify;
}

const control = http.createServer(async (request, response) => {
  const wanted = request.url.slice(1);
  if (request.method === "GET" && wanted === "data") {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(await data()));
  } else if (request.method === "POST" && wanted.startsWith("person/")) {
    try {
      const attributes = JSON.parse(await text(request));
      await changePerson(wanted.slice("person/".length), attributes);
      response.writeHead(204).end();
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  } else if (request.method === "POST" && Object.hasOwn(modes, wanted)) {
    mode = wanted;
    await modes[wanted]();
    response.writeHead(204).end();
  } else {
    response.writeHead(404).end();
  }
});

await listen(proxy, PROXY_PORT);
await listen(control, CONTROL_PORT);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.kill());
