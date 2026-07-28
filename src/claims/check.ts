/**
 * Claim checker: resolves each extracted claim against real repo state.
 * Static only — never executes project code (amendment A1: static is the
 * default mode; execution is a separate, opt-in concern outside Phase 0).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { discoverInstructionFiles } from "./discover.js";
import { extractFromMarkdown } from "./extract.js";
import type { Candidate, CheckedClaim, ClaimVerdict, RunResult } from "./types.js";

/** A suppression rule from config: all present fields must match the claim. */
export interface Suppression {
  file?: string;
  type?: Candidate["type"];
  value: string;
}

export interface AuditOptions {
  suppress?: Suppression[];
  repoName?: string;
}

/** Inline suppression: an HTML comment silences claims on its own and the next line. */
const INLINE_IGNORE_RE = /<!--\s*agent-audit-ignore\b/;

function suppressedLines(source: string): Set<number> {
  const lines = new Set<number>();
  source.split("\n").forEach((l, i) => {
    if (INLINE_IGNORE_RE.test(l)) {
      lines.add(i + 1);
      lines.add(i + 2);
    }
  });
  return lines;
}

function matchesSuppression(claim: CheckedClaim, rules: Suppression[]): boolean {
  return rules.some(
    (r) =>
      r.value === claim.value &&
      (r.type === undefined || r.type === claim.type) &&
      (r.file === undefined || r.file === claim.file),
  );
}

export function auditRepo(repoDir: string, opts: AuditOptions = {}): RunResult {
  const files = discoverInstructionFiles(repoDir);
  if (files.length === 0) {
    // A4: zero instruction files is NOT a clean pass.
    return { status: "no_instructions", files: [], claims: [], suppressed: 0 };
  }
  const claims: CheckedClaim[] = [];
  let suppressed = 0;
  for (const file of files) {
    const source = readFileSync(join(repoDir, file), "utf8");
    const ignoreLines = suppressedLines(source);
    for (const cand of extractFromMarkdown(file, source, { repoName: opts.repoName })) {
      if (!cand.reported) continue;
      if (ignoreLines.has(cand.line)) {
        suppressed++;
        continue;
      }
      const checked = checkClaim(repoDir, cand);
      if (opts.suppress && matchesSuppression(checked, opts.suppress)) {
        suppressed++;
        continue;
      }
      claims.push(checked);
    }
  }
  // Status keys on the HIGH tier only: tier-2 (medium) claims are
  // informational and never flip the verdict or the exit code.
  const status = claims.some((c) => c.verdict === "failed" && c.confidence === "high")
    ? "drift"
    : "ok";
  return { status, files, claims, suppressed };
}

export function checkClaim(repoDir: string, cand: Candidate): CheckedClaim {
  const [verdict, evidence] = resolve(repoDir, cand);
  return { ...cand, verdict, evidence };
}

function resolve(repoDir: string, cand: Candidate): [ClaimVerdict, string] {
  switch (cand.type) {
    case "file-path":
    case "directory": {
      const p = join(repoDir, cand.value);
      try {
        const st = statSync(p);
        if (cand.type === "directory" && !st.isDirectory())
          return ["failed", "exists but is a file"];
        return ["verified", "exists"];
      } catch {
        return ["failed", "does not exist"];
      }
    }
    case "package-manager": {
      const found = detectPackageManagers(repoDir);
      if (found.size === 0) return ["unknown", "no lockfile or packageManager field"];
      return found.has(cand.value)
        ? ["verified", `evidence: ${[...found].join(", ")}`]
        : ["failed", `repo uses ${[...found].join(", ")}`];
    }
    case "runtime-version":
      return checkRuntime(repoDir, cand.value);
    case "env-var":
      return checkEnvVar(repoDir, cand.value);
    case "shell-command":
      return checkCommand(repoDir, cand.value);
  }
}

function readJson(p: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
}

function detectPackageManagers(repoDir: string): Set<string> {
  const found = new Set<string>();
  const lockfiles: [string, string][] = [
    ["pnpm-lock.yaml", "pnpm"],
    ["package-lock.json", "npm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["poetry.lock", "poetry"],
    ["uv.lock", "uv"],
    ["requirements.txt", "pip"],
    ["composer.lock", "composer"],
    ["Gemfile.lock", "bundler"],
  ];
  for (const [f, pm] of lockfiles) if (existsSync(join(repoDir, f))) found.add(pm);
  const pkg = readJson(join(repoDir, "package.json"));
  const pmField = typeof pkg?.packageManager === "string" ? pkg.packageManager : "";
  const pmName = pmField.split("@")[0];
  if (pmName) found.add(pmName);
  return found;
}

function checkRuntime(repoDir: string, value: string): [ClaimVerdict, string] {
  const m = value.match(/^([a-z]+)(?:@|>=|<=|>|<|~|\^)?v?(\d+)/);
  if (!m) return ["unknown", "unparseable runtime claim"];
  const [, runtime, majorStr] = m;
  const claimedMajor = Number(majorStr);
  const pins: string[] = [];
  if (runtime === "node") {
    for (const f of [".nvmrc", ".node-version"]) {
      try {
        pins.push(readFileSync(join(repoDir, f), "utf8").trim());
      } catch {}
    }
    const pkg = readJson(join(repoDir, "package.json"));
    const engines = (pkg?.engines as Record<string, string> | undefined)?.node;
    if (engines) pins.push(engines);
  } else if (runtime === "python") {
    try {
      pins.push(readFileSync(join(repoDir, ".python-version"), "utf8").trim());
    } catch {}
    try {
      const py = readFileSync(join(repoDir, "pyproject.toml"), "utf8");
      const rp = py.match(/requires-python\s*=\s*"([^"]+)"/);
      if (rp?.[1]) pins.push(rp[1]);
    } catch {}
  } else if (runtime === "go") {
    try {
      const gomod = readFileSync(join(repoDir, "go.mod"), "utf8");
      const g = gomod.match(/^go\s+(\S+)/m);
      if (g?.[1]) pins.push(g[1]);
    } catch {}
  }
  if (pins.length === 0) return ["unknown", `no ${runtime} version pin found`];
  const pinMajors = pins
    .map((p) => Number(p.match(/(\d+)/)?.[1]))
    .filter((n) => Number.isFinite(n));
  if (pinMajors.length === 0) return ["unknown", `unparseable pins: ${pins.join(", ")}`];
  // Coarse major-version compatibility only; full range intersection is post-Phase-0.
  return pinMajors.some((p) => p >= claimedMajor)
    ? ["verified", `pins: ${pins.join(", ")}`]
    : ["failed", `claimed major ${claimedMajor}, pins: ${pins.join(", ")}`];
}

function checkEnvVar(repoDir: string, name: string): [ClaimVerdict, string] {
  for (const f of [".env.example", ".env.sample", ".env.template", ".env.defaults"]) {
    try {
      if (readFileSync(join(repoDir, f), "utf8").includes(name))
        return ["verified", `found in ${f}`];
    } catch {}
  }
  // Bounded source grep: top-level config/src files only, capped.
  const hit = grepShallow(repoDir, name, 400);
  return hit
    ? ["verified", `referenced in ${hit}`]
    : ["unknown", "not found in env files or shallow grep"];
}

const GREP_EXTS = new Set([
  ".ts",
  ".js",
  ".mjs",
  ".cjs",
  ".tsx",
  ".jsx",
  ".py",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".java",
  ".kt",
  ".yml",
  ".yaml",
  ".toml",
  ".json",
]);

function grepShallow(repoDir: string, needle: string, maxFiles: number): string | undefined {
  const queue = [""];
  let seen = 0;
  while (queue.length > 0 && seen < maxFiles) {
    const rel = queue.shift() as string;
    const abs = join(repoDir, rel);
    let entries: string[];
    try {
      entries = readdirSync(abs);
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e === "node_modules" || e.startsWith(".git")) continue;
      const relPath = rel ? join(rel, e) : e;
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(join(repoDir, relPath));
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (relPath.split("/").length <= 3) queue.push(relPath);
      } else if (st.size < 512 * 1024 && GREP_EXTS.has(e.slice(e.lastIndexOf(".")))) {
        seen++;
        try {
          if (readFileSync(join(repoDir, relPath), "utf8").includes(needle)) return relPath;
        } catch {}
        if (seen >= maxFiles) break;
      }
    }
  }
  return undefined;
}

function checkCommand(repoDir: string, line: string): [ClaimVerdict, string] {
  const pkg = readJson(join(repoDir, "package.json"));
  const scripts = (pkg?.scripts as Record<string, string> | undefined) ?? {};
  const deps = {
    ...((pkg?.dependencies as Record<string, string> | undefined) ?? {}),
    ...((pkg?.devDependencies as Record<string, string> | undefined) ?? {}),
  };
  // Evaluate the first plausible segment; full pipeline resolution is post-Phase-0.
  const seg = line.split(/&&|\|\||\|/)[0]?.trim() ?? "";
  const words = seg.split(/\s+/);
  const head = words[0] ?? "";
  const sub = words[1] ?? "";
  const runScript = (name: string | undefined): [ClaimVerdict, string] => {
    if (!name) return ["unknown", "no script name"];
    if (scripts[name]) return ["verified", `package.json script "${name}"`];
    if (["test", "start", "install", "ci"].includes(name)) return ["unknown", `builtin ${name}`];
    return ["failed", `no script "${name}" in package.json`];
  };
  if (["npm", "pnpm", "yarn", "bun"].includes(head)) {
    if (sub === "run" || sub === "run-script") return runScript(words[2]);
    if (
      [
        "install",
        "i",
        "ci",
        "add",
        "remove",
        "create",
        "init",
        "dlx",
        "exec",
        "up",
        "update",
        "publish",
        "link",
        "why",
        "audit",
        "outdated",
      ].includes(sub)
    )
      return ["verified", `${head} builtin`];
    if (head === "yarn" || head === "pnpm" || head === "bun") return runScript(sub); // implicit run
    if (head === "npm" && ["test", "t", "start", "stop", "restart"].includes(sub))
      return runScript(sub === "t" ? "test" : sub);
    return ["unknown", `unrecognized ${head} subcommand`];
  }
  if (head === "npx") {
    const tool = words[1]?.replace(/^-y$|^--yes$/, "") ?? words[2] ?? "";
    return deps[tool]
      ? ["verified", `${tool} in deps`]
      : ["unknown", `${tool} not in manifest deps (npx may fetch)`];
  }
  if (head === "make") {
    try {
      const mk = readFileSync(join(repoDir, "Makefile"), "utf8");
      const target = words[1];
      if (!target) return ["verified", "Makefile exists"];
      return new RegExp(`^${escapeRe(target)}\\s*:`, "m").test(mk)
        ? ["verified", `Makefile target ${target}`]
        : ["failed", `no Makefile target ${target}`];
    } catch {
      return ["failed", "no Makefile"];
    }
  }
  if (head === "cargo")
    return existsSync(join(repoDir, "Cargo.toml"))
      ? ["verified", "Cargo.toml exists"]
      : ["failed", "no Cargo.toml"];
  if (head === "go")
    return existsSync(join(repoDir, "go.mod"))
      ? ["verified", "go.mod exists"]
      : ["failed", "no go.mod"];
  if (["pip", "pip3", "poetry", "uv", "pytest", "tox"].includes(head)) {
    const py = ["pyproject.toml", "setup.py", "requirements.txt"].some((f) =>
      existsSync(join(repoDir, f)),
    );
    return py ? ["verified", "python manifest exists"] : ["failed", "no python manifest"];
  }
  if (head && deps[head]) return ["verified", `${head} in deps`];
  if (head.startsWith("./")) {
    return existsSync(join(repoDir, head))
      ? ["verified", "script file exists"]
      : ["failed", `${head} missing`];
  }
  return ["unknown", `cannot statically resolve head "${head}"`];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
