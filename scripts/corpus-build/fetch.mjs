// Vendor selected instruction files at pinned commit SHAs + license texts.
// Usage: GITHUB_TOKEN=... node scripts/corpus-build/fetch.mjs
import fs from "node:fs";
import path from "node:path";

const TOKEN = process.env.GITHUB_TOKEN;
if (!TOKEN) throw new Error("GITHUB_TOKEN required");
const H = { Authorization: `Bearer ${TOKEN}`, "User-Agent": "agent-audit-corpus" };

const sel = JSON.parse(fs.readFileSync("scripts/corpus-build/selection.json", "utf8"));

// 1. Pin HEAD commit SHA per repo (single GraphQL query).
const q = sel
  .map((s, i) => {
    const [o, n] = s.repo.split("/");
    return `r${i}: repository(owner:${JSON.stringify(o)}, name:${JSON.stringify(n)}) { defaultBranchRef { target { oid } } }`;
  })
  .join("\n");
const gres = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { ...H, "Content-Type": "application/json" },
  body: JSON.stringify({ query: `query {\n${q}\n}` }),
}).then((r) => r.json());
sel.forEach((s, i) => {
  s.commit = gres.data[`r${i}`].defaultBranchRef.target.oid;
});

// 2. Download each instruction file at the pinned SHA.
fs.mkdirSync("test/corpus/files", { recursive: true });
fs.mkdirSync("test/corpus/licenses", { recursive: true });
const manifest = [];
for (const s of sel) {
  const localFiles = [];
  for (const p of s.paths) {
    const url = `https://raw.githubusercontent.com/${s.repo}/${s.commit}/${p}`;
    const res = await fetch(url, { headers: H });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    const body = await res.text();
    const local = `${s.repo.replace("/", "__")}__${p.replaceAll("/", "__")}`;
    fs.writeFileSync(path.join("test/corpus/files", local), body);
    localFiles.push({
      sourcePath: p,
      local,
      lines: body.split("\n").length,
      bytes: Buffer.byteLength(body),
    });
  }
  // 3. License text (GitHub license API at HEAD).
  const lic = await fetch(`https://api.github.com/repos/${s.repo}/license`, { headers: H }).then(
    (r) => (r.ok ? r.json() : null),
  );
  if (lic?.content) {
    fs.writeFileSync(
      path.join("test/corpus/licenses", `${s.repo.replace("/", "__")}.txt`),
      Buffer.from(lic.content, "base64"),
    );
  }
  manifest.push({
    repo: s.repo,
    url: `https://github.com/${s.repo}`,
    commit: s.commit,
    format: s.format,
    stars: s.stars,
    license: s.license,
    language: s.language,
    files: localFiles,
  });
  console.log(
    `${s.repo} @ ${s.commit.slice(0, 8)} ${localFiles.map((f) => `${f.sourcePath}(${f.lines}L)`).join(" ")}`,
  );
}
fs.writeFileSync(
  "test/corpus/manifest.json",
  JSON.stringify(
    { fetchedAt: "2026-07-28", selectionRule: "scripts/corpus-build/select.mjs", repos: manifest },
    null,
    2,
  ),
);
console.log("manifest written");
