// What the users of tests/scaling/scale.sh waited for: response times of each kind of request, and
// how many instances answered.
//
//   node tests/scaling/report.mjs build/scaling

/* global console, process */

import { readFileSync } from "node:fs";

const rows = readFileSync(`${process.argv[2]}/requests.csv`, "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .map((line) => line.split(","));

const at = (sorted, part) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];

for (const kind of ["sign-in", "page", "session", "sign-out"]) {
  const times = rows
    .filter((row) => row[2] === kind)
    .map((row) => Number(row[4]))
    .sort((a, b) => a - b);
  if (times.length === 0) continue;
  console.log(
    `${kind}: ${times.length} requests, median ${at(times, 0.5)} ms, 95 % within ${at(times, 0.95)} ms, slowest ${times.at(-1)} ms`,
  );
}

const instances = Map.groupBy(rows, (row) => row[5]);
instances.delete("");
for (const [instance, answered] of instances) {
  const signIns = answered
    .filter((row) => row[2] === "sign-in")
    .map((row) => row[4]);
  console.log(
    `instance ${instance.slice(0, 8)}: ${answered.length} requests, first at ${answered[0][0]}, its first sign-ins took ${signIns.slice(0, 5).join(", ")} ms`,
  );
}
