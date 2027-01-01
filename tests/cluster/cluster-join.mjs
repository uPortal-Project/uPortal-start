// Checks that node B joined node A's JGroups cluster when it started (tests/cluster/cluster.sh).
//
//   node tests/cluster/cluster-join.mjs a=<log>[,<log>...] b=<log>[,<log>...] [--since <ms>] [--bound <s>]
//
// The logs are each node's log of JGroups (logs/jgroups/portal.jgroups.log). The harness logs GMS
// at TRACE, so every view a node installs is there:
// "installing view [vm-1|2] (2) [vm-1, vm-2]". Node B joined when both nodes installed the same
// view of two members. A JOIN that times out makes node B form a cluster of its own, and the two
// nodes are then split until MERGE3 merges them: node A counts node B as a member, node B drops
// node A's messages, cache invalidations included, as coming from a non-member.
//
// The time is counted from node B's first JGroups line (its channel starting) after --since (ms
// since the epoch, in the logs' clock). Prints the outcome and exits 0 when the nodes shared a
// view of two members within --bound seconds (default 30), 1 when they did not or when node B had
// formed a cluster of its own before, and 2 when that
// can't be told yet: no shared view so far, and node B's log ends within the bound.
//
//   node tests/cluster/cluster-join.mjs --lone a=<log>[,<log>...] [--since <ms>]
//
// A node started alone: prints how long it took from its channel starting to forming a cluster of
// its own, and how many JOINs it sent to coordinators that never answered (rows that crashed
// members left in UP_JGROUPS_SERVER). Exits 0, or 2 when the node has not formed its cluster yet.

import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";

// TRACE [thread] o.j.protocols.pbcast.GMS 2026-10-11 12:19:32,838 - vm-1: installing view ...
const LINE =
  /^[A-Z]+ +\[.*?\] \S+ (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}),(\d{3}) - (.*)$/;
const VIEW = /installing view (?:MergeView::)?\[([^\]|]+\|\d+)\] \((\d+)\)/;

function parseTime(m) {
  // The logs carry local time without a zone; only differences matter, so read it as UTC
  return Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7]);
}

function linesOf(files, since) {
  const out = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "latin1");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      const m = LINE.exec(line);
      if (!m) continue;
      const at = parseTime(m);
      if (at >= since) out.push({ at, text: m[8] });
    }
  }
  return out.sort((x, y) => x.at - y.at);
}

const args = process.argv.slice(2);
const files = {};
let since = 0;
let bound = 30;
let lone = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--since") since = Number(args[++i]);
  else if (args[i] === "--lone") lone = true;
  else if (args[i] === "--bound") bound = Number(args[++i]);
  else {
    const m = /^([ab])=(.+)$/.exec(args[i]);
    if (!m) {
      console.error(`Cannot read ${args[i]}`);
      process.exit(2);
    }
    files[m[1]] = m[2].split(",");
  }
}
const iso = (ms) => new Date(ms).toISOString().slice(11, 23);
const formedOwn = (line) =>
  /becoming singleton|created cluster \(first member\)/.test(line.text);
const joinTimeouts = (lines) =>
  lines.filter((l) => /JOIN\(.*\) sent to .* timed out/.test(l.text)).length;

if (lone && files.a) {
  const lines = linesOf(files.a, since);
  const formed = lines.find(formedOwn);
  if (!formed) {
    console.log("UNDECIDED: the node has not formed a cluster of its own yet");
    process.exit(2);
  }
  console.log(
    `LONE: formed a cluster of its own ${formed.at - lines[0].at} ms after its channel started, after ${joinTimeouts(lines)} JOIN timeout(s)`,
  );
  process.exit(0);
}
if (!files.a || !files.b) {
  console.error(
    "Usage: cluster-join.mjs a=<log>[,<log>] b=<log>[,<log>] [--since <ms>] [--bound <s>]",
  );
  process.exit(2);
}

const a = linesOf(files.a, since);
const b = linesOf(files.b, since);
if (b.length === 0) {
  console.log("UNDECIDED: node B logged no JGroups line yet");
  process.exit(2);
}
const started = b[0].at;
const deadline = started + bound * 1000;

// Replay both nodes' views in time order, and find when they first shared a view of two members
const events = [
  ...a.map((l) => ({ ...l, node: "a" })),
  ...b.map((l) => ({ ...l, node: "b" })),
]
  .map((l) => ({ ...l, view: VIEW.exec(l.text) }))
  .filter((l) => l.view)
  .sort((x, y) => x.at - y.at);
const current = { a: null, b: null };
let joined = null;
for (const e of events) {
  current[e.node] = { id: e.view[1], members: Number(e.view[2]) };
  if (
    e.at >= started &&
    current.a &&
    current.b &&
    current.a.id === current.b.id &&
    current.a.members === 2
  ) {
    joined = { at: e.at, id: current.a.id };
    break;
  }
}

const singleton = b.find(formedOwn);
const timeouts = joinTimeouts(b);
const how = singleton
  ? `; node B gave up after ${timeouts} JOIN timeout(s) and formed its own cluster at ${iso(singleton.at)}`
  : "";

if (joined && singleton && singleton.at <= joined.at) {
  console.log(
    `FAIL: the nodes shared view [${joined.id}] of two members only after a merge, ${joined.at - started} ms after node B's channel started${how}`,
  );
  process.exit(1);
}
if (joined && joined.at <= deadline) {
  console.log(
    `PASS: both nodes installed view [${joined.id}] of two members ${joined.at - started} ms after node B's channel started${how}`,
  );
  process.exit(0);
}
if (joined) {
  console.log(
    `FAIL: the nodes first shared a view of two members, [${joined.id}], ${joined.at - started} ms after node B's channel started (bound ${bound} s)${how}`,
  );
  process.exit(1);
}
const last = Math.max(b[b.length - 1].at, a.length ? a[a.length - 1].at : 0);
if (last > deadline) {
  console.log(
    `FAIL: no view of two members shared by both nodes ${bound} s after node B's channel started (node A: ${current.a ? `[${current.a.id}] (${current.a.members})` : "none"}, node B: ${current.b ? `[${current.b.id}] (${current.b.members})` : "none"})${how}`,
  );
  process.exit(1);
}
console.log(
  `UNDECIDED: no shared view of two members yet, ${last - started} ms after node B's channel started${how}`,
);
process.exit(2);
