// DEV/HOLDOUT split — deterministic, recorded before extractor work (Step 2).
// Rule: within each format, sort repos by sha256("repo@commit") ascending;
// the first round(0.4 * n) go to HOLDOUT, the rest to DEV. If the total
// HOLDOUT count is not 8, move repos one at a time from the largest DEV
// format group (ties broken alphabetically by format key), next-by-hash
// first, until HOLDOUT has exactly 8.

import crypto from "node:crypto";
import fs from "node:fs";

const m = JSON.parse(fs.readFileSync("test/corpus/manifest.json", "utf8"));
const h = (s) => crypto.createHash("sha256").update(s).digest("hex");
const byFormat = new Map();
for (const r of m.repos) {
  if (!byFormat.has(r.format)) byFormat.set(r.format, []);
  byFormat.get(r.format).push(r);
}
const holdout = new Set();
for (const [, repos] of byFormat) {
  repos.sort((a, b) => h(`${a.repo}@${a.commit}`).localeCompare(h(`${b.repo}@${b.commit}`)));
  const k = Math.round(0.4 * repos.length);
  for (const r of repos.slice(0, k)) holdout.add(r.repo);
}
while (holdout.size !== 8) {
  const groups = [...byFormat.entries()]
    .map(([f, repos]) => ({ f, dev: repos.filter((r) => !holdout.has(r.repo)) }))
    .sort((a, b) => b.dev.length - a.dev.length || a.f.localeCompare(b.f));
  if (holdout.size < 8)
    holdout.add(groups[0].dev[0].repo); // dev is hash-sorted; next-by-hash first
  else break;
}
const split = {
  rule: "sha256(repo@commit) asc within format; first round(0.4n) HOLDOUT; rebalance largest DEV group to reach 8",
  recordedAt: "2026-07-28",
  dev: m.repos.filter((r) => !holdout.has(r.repo)).map((r) => r.repo),
  holdout: m.repos.filter((r) => holdout.has(r.repo)).map((r) => r.repo),
};
fs.writeFileSync("test/corpus/split.json", JSON.stringify(split, null, 2));
console.log(`DEV ${split.dev.length}:`);
for (const r of split.dev) console.log(`  ${r}`);
console.log(`HOLDOUT ${split.holdout.length}:`);
for (const r of split.holdout) console.log(`  ${r}`);
