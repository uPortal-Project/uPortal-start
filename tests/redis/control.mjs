// Lets the specs in this folder look into Redis, stop it and start it again:
//
//   node tests/redis/control.mjs <container> [control port]
//
// The control port (default 6400) takes these requests:
//
//   POST /command  runs a Redis command, given as a JSON array, and answers {"lines": [...]}
//   POST /stop     stops the server. It writes its data to disk first, as Redis does by default
//   POST /start    starts it again with that data
//
// A spec reads the address from REDIS_CONTROL_URL. Stop it with Ctrl-C. REDIS_CLI_ARGS has more
// arguments for redis-cli, such as those for a server with TLS.

/* global console, process, setTimeout */

import { execFile } from "node:child_process";
import http from "node:http";
import { promisify } from "node:util";

const container = process.argv[2];
if (!container) {
  console.error("usage: node control.mjs <container> [control port]");
  process.exit(2);
}
const controlPort = Number(process.argv[3] ?? "6400");
const cliArguments = (process.env.REDIS_CLI_ARGS ?? "")
  .split(" ")
  .filter((argument) => argument !== "");
const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Valkey's image has redis-cli too. */
async function command(words) {
  const { stdout } = await run("docker", [
    ...["exec", container, "redis-cli", "-e", "--raw"],
    ...cliArguments,
    ...words,
  ]);
  return stdout.split("\n").filter((line) => line !== "");
}

async function start() {
  await run("docker", ["start", container]);
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await command(["PING"]);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`${container} doesn't answer`);
}

async function body(request) {
  let text = "";
  for await (const part of request) text += part;
  return JSON.parse(text);
}

async function answer(request) {
  switch (`${request.method} ${request.url}`) {
    case "POST /command": {
      return { lines: await command(await body(request)) };
    }
    case "POST /stop": {
      await run("docker", ["stop", container]);
      return {};
    }
    case "POST /start": {
      await start();
      return {};
    }
    default: {
      throw new Error(`unknown request ${request.method} ${request.url}`);
    }
  }
}

http
  .createServer((request, response) => {
    answer(request).then(
      (result) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(result));
      },
      (error) => {
        console.error(error);
        response.writeHead(500).end(String(error));
      },
    );
  })
  .listen(controlPort, "127.0.0.1", () => {
    console.log(`control of ${container} on port ${controlPort}`);
  });
