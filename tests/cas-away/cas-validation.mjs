// Stands between a test portal and the address where CAS checks tickets. The browser still signs in
// at CAS itself.
//
//   node tests/cas-away/cas-validation.mjs [CAS server, http://localhost:8090]
//
// It listens on port 8091 and hands each request on to CAS. cas-away.spec.ts changes that on the
// control port:
//
//   POST :8092/pass      asks CAS (the start)
//   POST :8092/hang      accepts the request and never answers
//   POST :8092/error     answers with status 500
//   POST :8092/nonsense  answers with status 200 and a page that isn't CAS's XML
//   POST :8092/refuse    refuses the connection
//   GET  :8092/waiting   how many requests wait for an answer now

/* global console, process */

import http from "node:http";

const CAS = process.argv[2] ?? "http://localhost:8090";
const HOST = "127.0.0.1";
const PORT = 8091;
const CONTROL_PORT = 8092;
const MODES = new Set(["pass", "hang", "error", "nonsense", "refuse"]);

let mode = "pass";
let waiting = 0;

function askCas(req, res) {
  const { method, headers, url } = req;
  const toCas = http.request(CAS + url, { method, headers }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  toCas.on("error", () => res.destroy());
  req.pipe(toCas);
}

const validation = http.createServer((req, res) => {
  if (mode === "pass") {
    askCas(req, res);
  } else if (mode === "hang") {
    waiting++;
    res.on("close", () => waiting--);
  } else {
    res.writeHead(mode === "error" ? 500 : 200, {
      "Content-Type": "text/html",
    });
    res.end("<html><body><h1>Down for maintenance</h1></body></html>");
  }
});

/** Resolves when the port refuses connections, or takes them again. */
function listen(wanted) {
  return new Promise((resolve) => {
    if (wanted === validation.listening) {
      resolve();
    } else if (wanted) {
      validation.listen(PORT, HOST, resolve);
    } else {
      validation.close(resolve);
      validation.closeAllConnections();
    }
  });
}

const control = http.createServer(async (req, res) => {
  const name = req.url.slice(1);
  if (req.method === "GET" && name === "waiting") {
    res.end(String(waiting));
  } else if (req.method === "POST" && MODES.has(name)) {
    mode = name;
    await listen(mode !== "refuse");
    res.writeHead(204).end();
  } else {
    res.writeHead(404).end();
  }
});

await listen(true);
control.listen(CONTROL_PORT, HOST, () =>
  console.log(`ticket checks on ${HOST}:${PORT}, control on ${CONTROL_PORT}`),
);
