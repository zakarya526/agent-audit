/**
 * Step 4/6 emission: run the extractor over a split and emit BOTH files:
 *  - review file (candidates-<split>-blind.jsonl): confidence/form/reported WITHHELD
 *  - full file   (candidates-<split>-full.jsonl): everything, used only for
 *    scoring AFTER labels are committed.
 * Usage: tsx scripts/emit-candidates.mts dev|holdout
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractFromMarkdown } from "../src/claims/extract.js";

const split = process.argv[2];
if (split !== "dev" && split !== "holdout") throw new Error("usage: emit-candidates.mts dev|holdout");

const manifest = JSON.parse(readFileSync("test/corpus/manifest.json", "utf8"));
const splits = JSON.parse(readFileSync("test/corpus/split.json", "utf8"));
const repos: string[] = splits[split];

const blind: string[] = [];
const full: string[] = [];
let n = 0;
for (const repoEntry of manifest.repos.filter((r: { repo: string }) => repos.includes(r.repo))) {
  for (const f of repoEntry.files) {
    const source = readFileSync(join("test/corpus/files", f.local), "utf8");
    const fileId = `${repoEntry.repo}:${f.sourcePath}`;
    for (const c of extractFromMarkdown(fileId, source, { repoName: repoEntry.repo.split("/")[1] })) {
      n++;
      blind.push(JSON.stringify({ id: c.id, file: c.file, line: c.line, type: c.type, value: c.value, sourceText: c.sourceText }));
      full.push(JSON.stringify(c));
    }
  }
}
writeFileSync(`test/labels/candidates-${split}-blind.jsonl`, `${blind.join("\n")}\n`);
writeFileSync(`test/labels/candidates-${split}-full.jsonl`, `${full.join("\n")}\n`);
console.log(`${split}: ${n} candidates emitted`);
