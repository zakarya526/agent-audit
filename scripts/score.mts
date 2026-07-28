/**
 * Join blind labels to tool output and score precision/recall.
 * Usage: tsx scripts/score.mts dev|holdout
 *
 * Precision(high)   = high-conf candidates labeled claim / high-conf candidates
 * Precision(reported) = reported (high+medium) labeled claim / reported
 * Recall            = reported labeled claim / (all labeled claim + missed rows)
 */
import { readFileSync } from "node:fs";

const split = process.argv[2];
if (split !== "dev" && split !== "holdout") throw new Error("usage: score.mts dev|holdout");

interface Full { id: string; file: string; line: number; type: string; value: string; sourceText: string; form: string; confidence: string; reported: boolean; }
interface Label { id: string; label: "claim" | "not-claim"; note?: string; }

const full: Full[] = readFileSync(`test/labels/candidates-${split}-full.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const labels = new Map<string, Label>(
  readFileSync(`test/labels/labels-${split}.jsonl`, "utf8").trim().split("\n").map((l) => {
    const o = JSON.parse(l) as Label;
    return [o.id, o];
  }),
);
let missed: { type: string }[] = [];
try {
  missed = readFileSync(`test/labels/missed-${split}.jsonl`, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
} catch {}

const joined = full.map((c) => ({ ...c, label: labels.get(c.id)?.label }));
const missing = joined.filter((c) => !c.label);
if (missing.length) {
  console.error(`UNLABELED: ${missing.length}`);
  for (const m of missing) console.error(`  ${m.id} ${m.file} ${m.value}`);
  process.exit(1);
}

function pct(n: number, d: number): string {
  return d === 0 ? "  n/a" : `${((100 * n) / d).toFixed(1)}%`;
}

function bucket(rows: typeof joined, name: string) {
  const tp = rows.filter((r) => r.label === "claim").length;
  return { name, n: rows.length, tp, fp: rows.length - tp, precision: pct(tp, rows.length) };
}

const high = joined.filter((c) => c.confidence === "high");
const reported = joined.filter((c) => c.reported);
const trueClaims = joined.filter((c) => c.label === "claim").length + missed.length;
const reportedTP = reported.filter((c) => c.label === "claim").length;

console.log(`== ${split.toUpperCase()} ==`);
console.log(`candidates ${joined.length}, labeled claims among candidates ${joined.filter((c) => c.label === "claim").length}, missed ${missed.length}, gold total ${trueClaims}`);
console.log(`\nPRECISION high:      ${pct(high.filter((c) => c.label === "claim").length, high.length)}  (${high.filter((c) => c.label === "claim").length}/${high.length})`);
console.log(`PRECISION reported:  ${pct(reportedTP, reported.length)}  (${reportedTP}/${reported.length})`);
console.log(`RECALL (reported/gold): ${pct(reportedTP, trueClaims)}  (${reportedTP}/${trueClaims})`);

console.log("\n-- per form (all candidates) --");
for (const f of ["fenced-tagged", "fenced-dollar", "fenced-untagged", "inline-code", "path-token", "prose"]) {
  const rows = joined.filter((c) => c.form === f);
  const hi = rows.filter((c) => c.confidence === "high");
  const b = bucket(rows, f);
  console.log(`${f.padEnd(15)} n=${String(b.n).padStart(3)} P(all)=${b.precision.padStart(6)}  high: n=${String(hi.length).padStart(3)} P=${pct(hi.filter((c) => c.label === "claim").length, hi.length).padStart(6)}`);
}

console.log("\n-- per claim type (all candidates) --");
for (const t of ["shell-command", "file-path", "directory", "package-manager", "runtime-version", "env-var"]) {
  const rows = joined.filter((c) => c.type === t);
  const hi = rows.filter((c) => c.confidence === "high");
  const missedT = missed.filter((m) => m.type === t).length;
  const tp = rows.filter((r) => r.label === "claim" && r.reported).length;
  const goldT = rows.filter((r) => r.label === "claim").length + missedT;
  console.log(
    `${t.padEnd(16)} n=${String(rows.length).padStart(3)} P(all)=${bucket(rows, t).precision.padStart(6)} P(high)=${pct(hi.filter((c) => c.label === "claim").length, hi.length).padStart(6)} R=${pct(tp, goldT).padStart(6)} (missed ${missedT})`,
  );
}

console.log("\n-- high-confidence false positives --");
for (const c of high.filter((c) => c.label === "not-claim")) {
  console.log(`  [${c.type}/${c.form}] ${c.file}:${c.line}  ${JSON.stringify(c.value)}  <- ${JSON.stringify(c.sourceText.slice(0, 90))} :: ${labels.get(c.id)?.note ?? ""}`);
}
