// Corpus selection — deterministic rule, run once on 2026-07-28.
// Inputs: search-*.tsv (recorded gh code-search results), repo-meta.tsv (GraphQL metadata).
// Rule (documented for reproducibility, NOT hand-picked):
//   1. Candidate files = code-search hits; keep instruction files at conventional
//      locations only (root CLAUDE.md/AGENTS.md; copilot-instructions.md at root
//      or .github/; .cursor/rules/*.mdc).
//   2. Drop repos whose license is NONE or NOASSERTION (unknown redistribution terms).
//   3. Assign repos to formats with quotas CLAUDE.md=8, AGENTS.md=6, cursor=3,
//      copilot=3 (total 20). Within each format, order by stargazerCount DESC,
//      tiebreak nameWithOwner ASC. A repo already selected for an earlier format
//      is skipped (formats processed in quota order above).
//   4. Non-Node supplement: if fewer than 3 selected repos have primaryLanguage
//      outside {TypeScript, JavaScript}, replace the lowest-starred Node-language
//      repos in the CLAUDE.md quota with the highest-starred unselected non-Node
//      candidates (any format), until 3 non-Node repos are present.
//   4b. Mostly-Node supplement: if fewer than 12 selected repos have
//      primaryLanguage in {TypeScript, JavaScript}, replace the lowest-starred
//      non-Node repos (never dropping below 3 non-Node, never emptying a format)
//      with the highest-starred unselected Node/TS candidates from any format.
//   5. Size mix is verified after download; if no file <20 or >200 lines, the
//      supplement (documented in manifest) swaps in the highest-starred candidate
//      possessing the missing size class.
import fs from "node:fs";

const dir = "scripts/corpus-build";
const meta = new Map();
for (const line of fs.readFileSync(`${dir}/repo-meta.tsv`, "utf8").trim().split("\n")) {
  const [name, stars, license, lang, branch] = line.split("\t");
  meta.set(name, { name, stars: +stars, license, lang, branch });
}

const formats = [
  {
    key: "claude-md",
    file: "search-CLAUDE.md.tsv",
    quota: 8,
    keep: (p) => p.toLowerCase() === "claude.md",
  },
  {
    key: "agents-md",
    file: "search-AGENTS.md.tsv",
    quota: 6,
    keep: (p) => p.toLowerCase() === "agents.md",
  },
  {
    key: "cursor-rules",
    file: "search-cursor-rules.tsv",
    quota: 3,
    keep: (p) => /^\.cursor\/rules\/[^/]+\.mdc$/.test(p),
  },
  {
    key: "copilot-instructions",
    file: "search-copilot-instructions.md.tsv",
    quota: 3,
    keep: (p) => p === ".github/copilot-instructions.md" || p === "copilot-instructions.md",
  },
];

const REDIST_OK = (l) => l !== "NONE" && l !== "NOASSERTION";
const isNode = (lang) => lang === "TypeScript" || lang === "JavaScript";

// format -> repo -> [paths]
const byFormat = new Map();
for (const f of formats) {
  const m = new Map();
  for (const line of fs.readFileSync(`${dir}/${f.file}`, "utf8").trim().split("\n")) {
    const [repo, path] = line.split("\t");
    if (!repo || !path || !f.keep(path)) continue;
    if (!meta.has(repo) || !REDIST_OK(meta.get(repo).license)) continue;
    if (!m.has(repo)) m.set(repo, []);
    if (!m.get(repo).includes(path)) m.get(repo).push(path);
  }
  byFormat.set(f.key, m);
}

const selected = new Map(); // repo -> {format, paths}
const cmp = (a, b) => meta.get(b).stars - meta.get(a).stars || a.localeCompare(b);
for (const f of formats) {
  const candidates = [...byFormat.get(f.key).keys()].filter((r) => !selected.has(r)).sort(cmp);
  for (const r of candidates.slice(0, f.quota))
    selected.set(r, { format: f.key, paths: byFormat.get(f.key).get(r) });
}

// Non-Node supplement (rule 4)
const nonNodeCount = () => [...selected.keys()].filter((r) => !isNode(meta.get(r).lang)).length;
if (nonNodeCount() < 3) {
  const pool = [];
  for (const f of formats)
    for (const [r, paths] of byFormat.get(f.key))
      if (!selected.has(r) && !isNode(meta.get(r).lang)) pool.push({ r, format: f.key, paths });
  pool.sort((a, b) => cmp(a.r, b.r));
  const claudeNode = [...selected.entries()]
    .filter(([r, v]) => v.format === "claude-md" && isNode(meta.get(r).lang))
    .sort(([a], [b]) => cmp(b, a)); // lowest-starred first
  while (nonNodeCount() < 3 && pool.length && claudeNode.length) {
    const [drop] = claudeNode.shift();
    selected.delete(drop);
    const add = pool.shift();
    selected.set(add.r, { format: add.format, paths: add.paths });
    console.log(`supplement: dropped ${drop}, added ${add.r} (${meta.get(add.r).lang})`);
  }
}

// Mostly-Node supplement (rule 4b)
const nodeCount = () => [...selected.keys()].filter((r) => isNode(meta.get(r).lang)).length;
if (nodeCount() < 12) {
  const pool = [];
  for (const f of formats)
    for (const [r, paths] of byFormat.get(f.key))
      if (!selected.has(r) && isNode(meta.get(r).lang)) pool.push({ r, format: f.key, paths });
  pool.sort((a, b) => cmp(a.r, b.r));
  const formatCount = (fk) => [...selected.values()].filter((v) => v.format === fk).length;
  const droppable = () =>
    [...selected.entries()]
      .filter(([r, v]) => !isNode(meta.get(r).lang) && formatCount(v.format) > 1)
      .sort(([a], [b]) => cmp(b, a)); // lowest-starred first
  while (nodeCount() < 12 && pool.length && nonNodeCount() > 3) {
    const d = droppable();
    if (!d.length) break;
    const [drop] = d[0];
    selected.delete(drop);
    const add = pool.shift();
    selected.set(add.r, { format: add.format, paths: add.paths });
    console.log(
      `supplement-4b: dropped ${drop} (${meta.get(drop).lang}), added ${add.r} (${meta.get(add.r).lang})`,
    );
  }
}

const rows = [...selected.entries()].map(([r, v]) => ({
  repo: r,
  format: v.format,
  paths: v.paths,
  stars: meta.get(r).stars,
  license: meta.get(r).license,
  language: meta.get(r).lang,
  branch: meta.get(r).branch,
}));
rows.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));
fs.writeFileSync(`${dir}/selection.json`, JSON.stringify(rows, null, 2));
console.log(
  `${rows.length} repos selected; non-Node: ${rows.filter((x) => !isNode(x.language)).length}`,
);
for (const x of rows)
  console.log(
    `${x.stars}\t${x.language}\t${x.license}\t${x.format}\t${x.repo}\t${x.paths.join(",")}`,
  );
