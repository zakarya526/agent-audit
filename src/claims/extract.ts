/**
 * Phase 0 minimal claim extractor.
 *
 * Pipeline: unified/remark-parse (+ remark-frontmatter) → own trivial mdast
 * walk → unbash for shell syntax → typed claim rules (rules.ts, mirroring the
 * frozen rubric docs/labeling-rubric.md).
 *
 * The candidate generator is deliberately OVER-BROAD: rule-rejected material
 * is still emitted as `low` confidence / `reported: false` so blind labeling
 * can measure recall against a candidate universe wider than what the tool
 * would report.
 *
 * Confidence policy after DEV tuning (Step 5 — rules only; the labeling
 * rubric was NOT changed): path claims are never `high`. High is reserved
 * for: tagged-fence command lines, `$`-prefixed lines, runner-head inline
 * commands, VAR=… assignments/explicit set instructions, runtime versions,
 * and explicit package-manager prose. This diverges from the frozen rubric's
 * §3 table (which allowed high inline paths) — recorded as a Phase 0 finding.
 */
import { createHash } from "node:crypto";
import type { Code, InlineCode, Link, Node, Parent, Text } from "mdast";
import remarkFrontmatter from "remark-frontmatter";
import remarkParse from "remark-parse";
import { parse as parseBash } from "unbash";
import { unified } from "unified";
import {
  BASENAME_EXT_RE,
  BRANCH_PREFIXES,
  ENV_DENYLIST,
  GENERIC_HEADS,
  isCommandPlaceholder,
  isPlaceholder,
  isUrlish,
  KNOWN_FILENAMES,
  NON_SHELL_LANGS,
  OUTPUT_SEGMENTS,
  PM_HEADS,
  PM_PROSE_RE,
  RUNNER_HEADS,
  RUNTIME_RE,
  SHELL_LANGS,
  SLASH_WORD_DENYLIST,
} from "./rules.js";
import type { Candidate, ClaimType, Confidence, MarkdownForm } from "./types.js";

const processor = unified().use(remarkParse).use(remarkFrontmatter, ["yaml", "toml"]);

const CONF_RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

export interface ExtractOptions {
  /** Repo directory basename; a tree-block root label equal to it maps to "". */
  repoName?: string;
}

interface Ctx {
  file: string;
  out: Map<string, Candidate>;
  pmSeen: Set<string>;
  inHeading: boolean;
  lastHeading: string;
  lastProse: string;
  repoName: string;
}

export function extractFromMarkdown(
  file: string,
  source: string,
  opts: ExtractOptions = {},
): Candidate[] {
  const tree = processor.parse(source);
  const ctx: Ctx = {
    file,
    out: new Map(),
    pmSeen: new Set(),
    inHeading: false,
    lastHeading: "",
    lastProse: "",
    repoName: opts.repoName ?? "",
  };
  walk(tree as Parent, ctx);
  return [...ctx.out.values()].sort((a, b) => a.line - b.line || a.value.localeCompare(b.value));
}

function push(
  ctx: Ctx,
  type: ClaimType,
  value: string,
  line: number,
  sourceText: string,
  form: MarkdownForm,
  confidence: Confidence,
): void {
  if (!value) return;
  if (type === "shell-command" ? isCommandPlaceholder(value) : isPlaceholder(value)) return;
  const key = `${type}\0${value}`;
  const existing = ctx.out.get(key);
  if (existing) {
    if (CONF_RANK[confidence] > CONF_RANK[existing.confidence]) {
      existing.confidence = confidence;
      existing.form = form;
      existing.reported = confidence !== "low";
    }
    return;
  }
  const id = createHash("sha1").update(`${ctx.file}\0${type}\0${value}`).digest("hex").slice(0, 12);
  ctx.out.set(key, {
    id,
    file: ctx.file,
    line,
    type,
    value,
    sourceText: sourceText.trim().slice(0, 300),
    form,
    confidence,
    reported: confidence !== "low",
  });
}

function walk(node: Node, ctx: Ctx): void {
  switch (node.type) {
    case "yaml":
    case "toml":
    case "html":
    case "image":
      return;
    case "code":
      handleFence(node as Code, ctx);
      return;
    case "inlineCode":
      handleInlineCode(node as InlineCode, ctx, "", "");
      return;
    case "text":
      handleProse(node as Text, ctx);
      return;
    case "link": {
      const l = node as Link;
      let url = l.url ?? "";
      if (url.startsWith("mdc:")) url = url.slice(4); // .mdc file-reference links
      if (url && !isUrlish(url) && !url.startsWith("#") && pathShaped(url)) {
        pushPath(ctx, url, l.position?.start.line ?? 0, l.url, "path-token", "");
      }
      break;
    }
    default:
      break;
  }
  const parent = node as Parent;
  if (!Array.isArray(parent.children)) return;
  if (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") {
    const wasHeading = ctx.inHeading;
    ctx.inHeading = node.type === "heading";
    const flat = textOf(parent);
    if (node.type === "heading") ctx.lastHeading = flat;
    else ctx.lastProse = flat;
    handleInlineRun(parent, ctx);
    ctx.inHeading = wasHeading;
    return;
  }
  for (const child of parent.children) walk(child, ctx);
}

function handleInlineRun(parent: Parent, ctx: Ctx): void {
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (!child) continue;
    if (child.type === "inlineCode") {
      const before = textOf(children[i - 1]).slice(-120);
      const after = textOf(children[i + 1]).slice(0, 60);
      handleInlineCode(child as InlineCode, ctx, before, after);
    } else {
      walk(child, ctx);
    }
  }
}

function textOf(node: Node | undefined): string {
  if (!node) return "";
  if (node.type === "text") return (node as Text).value;
  const p = node as Parent;
  if (Array.isArray(p.children)) return p.children.map(textOf).join("");
  return "";
}

// ---------------------------------------------------------------------------
// Fenced code blocks
// ---------------------------------------------------------------------------

const TREE_CHAR_RE = /[├└│]/u;

function handleFence(node: Code, ctx: Ctx): void {
  const lang = (node.lang ?? "").toLowerCase();
  const startLine = (node.position?.start.line ?? 0) + 1;
  const lines = node.value.split("\n");

  if (lang === "env" || lang === "dotenv") {
    lines.forEach((raw, i) => {
      const m = raw.trim().match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/);
      if (m?.[1] && !ENV_DENYLIST.has(m[1])) {
        push(ctx, "env-var", m[1], startLine + i, raw, "fenced-tagged", "high");
      }
    });
    return;
  }

  // ASCII directory trees (DEV tuning: ocmonitor, docusaurus, warper corpora).
  if (lines.filter((l) => TREE_CHAR_RE.test(l)).length >= 2) {
    handleTreeBlock(ctx, lines, startLine);
    return;
  }

  if (NON_SHELL_LANGS.has(lang)) return;
  const tagged = SHELL_LANGS.has(lang) && lang !== "";
  lines.forEach((raw, i) => {
    handleCommandLine(ctx, raw, startLine + i, tagged);
  });
}

/**
 * Parse a `├──`-style tree into path claims. Root label handling: a leading
 * non-tree line names the base; "root" or the repo's own name maps to "".
 * Typing: an entry with children or a trailing slash or no extension is a
 * directory; only extension-bearing leaves are files (DEV tuning).
 */
function handleTreeBlock(ctx: Ctx, lines: string[], startLine: number): void {
  interface Entry {
    col: number;
    path: string;
    line: number;
    raw: string;
    slash: boolean;
    children: boolean;
  }
  const entries: Entry[] = [];
  const stack: { col: number; path: string }[] = [{ col: -1, path: "" }];
  let sawRootLabel = false;
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const m = raw.match(/^([\s│]*)(?:[├└]─+\s*)(.+)$/u);
    if (m) {
      const col = (m[1] ?? "").length;
      let name = (m[2] ?? "").split("#")[0]?.trim() ?? "";
      if (!/^[\w.@/-]+\/?$/.test(name)) return; // annotations/diagram lines
      while (stack.length > 1 && (stack[stack.length - 1]?.col ?? -1) >= col) stack.pop();
      const parent = stack[stack.length - 1]?.path ?? "";
      const slash = name.endsWith("/");
      if (slash) name = name.slice(0, -1);
      const full = parent ? `${parent}/${name}` : name;
      const prev = entries[entries.length - 1];
      if (prev && col > prev.col && full.startsWith(`${prev.path}/`)) prev.children = true;
      // mark all ancestors on the stack as having children
      for (const e of entries) if (full.startsWith(`${e.path}/`)) e.children = true;
      entries.push({ col, path: full, line: startLine + i, raw, slash, children: false });
      stack.push({ col, path: full });
      return;
    }
    if (TREE_CHAR_RE.test(raw)) return;
    let name = raw.split("#")[0]?.trim() ?? "";
    if (!/^[\w.@/-]+\/?$/.test(name)) return;
    const slash = name.endsWith("/");
    if (slash) name = name.slice(0, -1);
    if (!sawRootLabel && entries.length === 0) {
      sawRootLabel = true;
      const base = name === "root" || name === ctx.repoName ? "" : name;
      stack.length = 1;
      if (base) {
        entries.push({
          col: -2,
          path: base,
          line: startLine + i,
          raw,
          slash: true,
          children: true,
        });
        stack.push({ col: -1, path: base });
      }
      return;
    }
    entries.push({ col: 0, path: name, line: startLine + i, raw, slash, children: false });
  });
  for (const e of entries) {
    const last = e.path.split("/").pop() ?? "";
    const isDir = e.children || e.slash || !BASENAME_EXT_RE.test(last);
    push(
      ctx,
      isDir ? "directory" : "file-path",
      e.path,
      e.line,
      e.raw,
      "fenced-untagged",
      "medium",
    );
  }
}

interface BashCommand {
  head: string;
  args: string[];
  assignments: string[];
}

function flattenBash(node: unknown, out: BashCommand[]): void {
  if (!node || typeof node !== "object") return;
  const n = node as Record<string, unknown>;
  if (n.type === "Command") {
    const name = (n.name as { value?: string } | undefined)?.value ?? "";
    const suffix = Array.isArray(n.suffix) ? (n.suffix as { value?: string }[]) : [];
    const prefix = Array.isArray(n.prefix) ? (n.prefix as Record<string, unknown>[]) : [];
    out.push({
      head: name,
      args: suffix.map((s) => s.value ?? "").filter(Boolean),
      assignments: prefix
        .filter((p) => p.type === "Assignment")
        .map((p) => (p.name as string) ?? "")
        .filter(Boolean),
    });
    return;
  }
  for (const v of Object.values(n)) {
    if (Array.isArray(v)) for (const x of v) flattenBash(x, out);
    else if (v && typeof v === "object") flattenBash(v, out);
  }
}

const VALID_HEAD_RE = /^(?:\.?\.?\/)?[A-Za-z][\w.+-]*$/;

/**
 * Phase 1 bug-1 fix: allow repo-relative script heads (`build/sbt`,
 * `bin/rails`, `./scripts/deploy.sh`) without letting prose word chains
 * ("Add/remove/re-describe") parse as commands. Guards: `./`-prefixed heads
 * may have up to 4 segments; bare slashed heads must be exactly two
 * lowercase-starting segments; slash-word denylist entries never qualify.
 */
function validHead(head: string): boolean {
  if (VALID_HEAD_RE.test(head)) return true;
  if (!head.includes("/")) return false;
  if (SLASH_WORD_DENYLIST.has(head.toLowerCase())) return false;
  const rel = head.startsWith("./");
  const segs = (rel ? head.slice(2) : head).split("/");
  if (segs.length === 0 || segs.some((s) => !/^[A-Za-z_][\w.+-]*$/.test(s))) return false;
  if (rel) return segs.length <= 4;
  return segs.length === 2 && /^[a-z]/.test(segs[0] ?? "") && /^[a-z]/.test(segs[1] ?? "");
}

const OUTPUT_LINE_RE = /^[✓✔✗✘✖›→⚠│├└>|]|^\d+\s+(?:passing|failing|passed|failed|tests?)/u;
/** DEV tuning: consumer-facing install framing ("Users install … with:"). */
const CONSUMER_CTX_RE = /\busers?\b[^.!?]{0,60}\binstall|\binstallation\s*:/i;

function handleCommandLine(ctx: Ctx, raw: string, line: number, tagged: boolean): void {
  let text = raw.trim();
  if (!text || text.startsWith("#")) return;
  const dollar = /^\$\s+/.test(text);
  if (dollar) text = text.replace(/^\$\s+/, "");
  text = text.replace(/\s+#\s.*$/, "");
  const outputish = OUTPUT_LINE_RE.test(text);

  let commands: BashCommand[] = [];
  if (!outputish) {
    try {
      const flat: BashCommand[] = [];
      flattenBash(parseBash(text), flat);
      commands = flat;
    } catch {
      commands = [];
    }
  }

  const form: MarkdownForm = dollar
    ? "fenced-dollar"
    : tagged
      ? "fenced-tagged"
      : "fenced-untagged";
  const first = commands[0];

  if (first && !first.head && first.assignments.length > 0 && commands.length === 1) {
    for (const a of first.assignments) {
      if (/^[A-Z][A-Z0-9_]*$/.test(a) && !ENV_DENYLIST.has(a)) {
        push(ctx, "env-var", a, line, raw, form, "high");
      }
    }
    return;
  }

  const headsOk = commands.length > 0 && commands.every((c) => !c.head || validHead(c.head));
  const nonGeneric = commands.filter((c) => c.head && !GENERIC_HEADS.has(baseName(c.head)));
  const genericWithRepoArg = commands.some(
    (c) =>
      c.head &&
      GENERIC_HEADS.has(baseName(c.head)) &&
      c.args.some((a) => !a.startsWith("-") && !isUrlish(a) && (pathShaped(a) || a.endsWith("/"))),
  );
  const venvOnly = commands.every(
    (c) => /^python3?$/.test(baseName(c.head)) && c.args[0] === "-m" && c.args[1] === "venv",
  );
  const consumerInstall = CONSUMER_CTX_RE.test(ctx.lastProse);

  let confidence: Confidence;
  if (outputish || commands.length === 0 || !headsOk) {
    confidence = "low";
  } else if (consumerInstall || venvOnly) {
    confidence = "low"; // not about this repo's state (rubric C1/C2)
  } else if (nonGeneric.length === 0) {
    confidence = genericWithRepoArg ? "medium" : "low"; // rubric 2.1: repo-specific args rescue a generic head
  } else if (dollar || tagged) {
    confidence = "high";
  } else {
    const head = baseName(nonGeneric[0]?.head ?? "");
    confidence =
      RUNNER_HEADS.has(head) || (first?.head.startsWith("./") ?? false) ? "medium" : "low";
  }

  if (text.length <= 200 && (commands.length > 0 || outputish)) {
    push(ctx, "shell-command", text, line, raw, form, confidence);
  }

  for (const c of commands) {
    for (const a of c.assignments) {
      if (/^[A-Z][A-Z0-9_]*$/.test(a) && !ENV_DENYLIST.has(a)) {
        push(ctx, "env-var", a, line, raw, form, confidence === "low" ? "low" : "high");
      }
    }
    if ((c.head === "export" || c.head === "set") && c.args[0]) {
      const name = c.args[0].split("=")[0] ?? "";
      if (/^[A-Z][A-Z0-9_]*$/.test(name) && !ENV_DENYLIST.has(name)) {
        push(ctx, "env-var", name, line, raw, form, "high");
      }
    }
    const pm = PM_HEADS[baseName(c.head)];
    if (pm && !ctx.pmSeen.has(pm) && confidence !== "low") {
      ctx.pmSeen.add(pm);
      push(ctx, "package-manager", pm, line, raw, form, "medium");
    }
    for (const arg of c.args) {
      if (arg.startsWith("-")) continue;
      if (
        !isUrlish(arg) &&
        (pathShaped(arg) || (arg.endsWith("/") && arg.length > 1 && /^\S+$/.test(arg)))
      ) {
        pushPath(ctx, arg, line, raw, "path-token", "", confidence === "low" ? "low" : undefined);
      }
    }
  }
}

function baseName(head: string): string {
  const ix = head.lastIndexOf("/");
  return ix >= 0 ? head.slice(ix + 1) : head;
}

// ---------------------------------------------------------------------------
// Inline code
// ---------------------------------------------------------------------------

const IMPERATIVE_CTX_RE =
  /(?:\b(?:run|runs|running|execute|executes|use|uses|using|via|with|invoke|then|command)\b[^.!?]{0,40}|:)\s*$/i;
const ENV_CTX_RE =
  /\b(?:set|export|env(?:ironment)?|variable|required|require|define|configure|secret)\b/i;
const DIR_CTX_RE = /\b(?:director(?:y|ies)|folder|under|inside|within)\b/i;

function handleInlineCode(node: InlineCode, ctx: Ctx, before: string, after: string): void {
  let value = node.value.trim();
  const line = node.position?.start.line ?? 0;
  if (!value || value.length > 200 || value.includes("\n")) return;
  const context = `${before} ${after}`;
  if (value.startsWith("@/")) value = value.slice(2); // cursor @-file syntax

  const rt = value.match(RUNTIME_RE);
  if (rt) {
    pushRuntime(ctx, rt, line, value, "inline-code");
    return;
  }

  // Explicit set: `VAR=value` (rubric E13).
  const setM = value.match(/^([A-Z][A-Z0-9_]*)=\S*$/);
  if (setM?.[1] && !ENV_DENYLIST.has(setM[1])) {
    push(ctx, "env-var", setM[1], line, value, "inline-code", "high");
    return;
  }

  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) && !ENV_DENYLIST.has(value)) {
    push(
      ctx,
      "env-var",
      value,
      line,
      value,
      "inline-code",
      ENV_CTX_RE.test(context) ? "high" : "medium",
    );
    return;
  }
  // Single-word SCREAMING token, only inside env-flavoured sections (DEV tuning).
  if (
    /^[A-Z][A-Z0-9]{2,}$/.test(value) &&
    !ENV_DENYLIST.has(value) &&
    /\benv/i.test(`${ctx.lastHeading} ${context}`)
  ) {
    push(ctx, "env-var", value, line, value, "inline-code", "medium");
    return;
  }

  if (pathShaped(value) || (/^\S+\/$/.test(value) && value.length > 1 && !isUrlish(value))) {
    pushPath(ctx, value, line, value, "inline-code", context);
    return;
  }
  // Single-segment directory with folder-context: "the `demo` directory".
  if (/^[\w.@-]+$/.test(value) && DIR_CTX_RE.test(context)) {
    push(ctx, "directory", value, line, value, "inline-code", "medium");
    return;
  }

  if (/\s/.test(value)) {
    let commands: BashCommand[] = [];
    try {
      flattenBash(parseBash(value), commands);
    } catch {
      commands = [];
    }
    const first = commands[0];
    if (!first?.head || !validHead(first.head)) return;
    const nonGeneric = commands.filter((c) => c.head && !GENERIC_HEADS.has(baseName(c.head)));
    const genericWithRepoArg = commands.some(
      (c) =>
        c.head &&
        GENERIC_HEADS.has(baseName(c.head)) &&
        c.args.some(
          (a) => !a.startsWith("-") && !isUrlish(a) && (pathShaped(a) || a.endsWith("/")),
        ),
    );
    const consumerInstall = CONSUMER_CTX_RE.test(before);
    // DEV tuning: `cargo build/test` alternation shorthand and ALL-CAPS
    // placeholder args (`… COMMAND`) are not runnable as written.
    const shorthandArg = commands.some((c) =>
      c.args.some((a) => (/^[a-z]+\/[a-z]+$/.test(a) && !a.endsWith("/")) || /^[A-Z]{3,}$/.test(a)),
    );
    let confidence: Confidence;
    if (consumerInstall) confidence = "low";
    else if (nonGeneric.length === 0) confidence = genericWithRepoArg ? "medium" : "low";
    else if (RUNNER_HEADS.has(baseName(first.head))) confidence = shorthandArg ? "medium" : "high";
    else if (IMPERATIVE_CTX_RE.test(before)) confidence = "medium";
    else confidence = "low";
    push(ctx, "shell-command", value, line, value, "inline-code", confidence);
    const pm = first ? PM_HEADS[baseName(first.head)] : undefined;
    if (pm && !ctx.pmSeen.has(pm) && confidence !== "low") {
      ctx.pmSeen.add(pm);
      push(ctx, "package-manager", pm, line, value, "inline-code", "medium");
    }
    for (const c of commands) {
      for (const arg of c.args) {
        if (!arg.startsWith("-") && pathShaped(arg)) {
          pushPath(
            ctx,
            arg,
            line,
            value,
            "inline-code",
            "",
            confidence === "low" ? "low" : undefined,
          );
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Prose (text nodes)
// ---------------------------------------------------------------------------

const PROSE_CMD_RE =
  /\b(?:run|running|execute)\s+((?:npm|pnpm|yarn|bun|npx|make|cargo|go|pip|pip3|poetry|uv|pytest|tox|gradle|mvn|rake|composer|deno)\s+[\w:./ -]{1,60})/i;

/**
 * Phase 1 bug-2 fix: CJK characters (and CJK/fullwidth punctuation) are token
 * boundaries. Chinese instruction files embed paths directly against prose
 * with no whitespace (`参考apps/background/statistics.js中的实现`). Ranges:
 * CJK unified + extensions, kana, hangul, CJK symbols/punct, fullwidth forms.
 */
const TOKEN_BOUNDARY_RE = /[\s⺀-鿿぀-ヿ가-힯豈-﫿︰-﹏＀-￯　-〿]+/u;

function handleProse(node: Text, ctx: Ctx): void {
  const line = node.position?.start.line ?? 0;
  const text = node.value;

  const pm = text.match(PM_PROSE_RE);
  const pmName = pm?.[1] ?? pm?.[2];
  if (pmName) {
    const norm = pmName.toLowerCase() === "bundler" ? "bundler" : pmName.toLowerCase();
    if (!ctx.pmSeen.has(norm)) {
      ctx.pmSeen.add(norm);
      push(ctx, "package-manager", norm, line, text, "prose", "high");
    }
  }

  const rt = text.match(RUNTIME_RE);
  if (rt) pushRuntime(ctx, rt, line, text, "prose");

  const cmd = text.match(PROSE_CMD_RE);
  if (cmd?.[1]) push(ctx, "shell-command", cmd[1].trim(), line, text, "prose", "low");

  for (const rawToken of text.split(TOKEN_BOUNDARY_RE)) {
    const token = rawToken.replace(/^[("'`[]+|[)"'`\],.;:!?]+$/g, "");
    if (!token || token.length < 3) continue;
    if (SLASH_WORD_DENYLIST.has(token.toLowerCase())) continue;
    if (KNOWN_FILENAMES.has(token)) {
      pushPath(ctx, token, line, text, "path-token", text);
      continue;
    }
    if (!token.includes("/")) continue;
    if (pathShaped(token) && /[a-zA-Z]/.test(token) && !/^\d+\/\d+$/.test(token)) {
      pushPath(ctx, token, line, text, "path-token", text);
    }
  }

  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g)) {
    const name = m[1] ?? "";
    if (!ENV_DENYLIST.has(name)) {
      push(ctx, "env-var", name, line, text, "prose", ENV_CTX_RE.test(text) ? "medium" : "low");
    }
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function pathShaped(token: string): boolean {
  if (!token || token.length > 120) return false;
  if (isUrlish(token) || isPlaceholder(token)) return false;
  if (token.startsWith("/")) return false;
  if (/^@[\w.-]+\/[\w.-]+$/.test(token)) return false;
  if (KNOWN_FILENAMES.has(token)) return true;
  if (!token.includes("/")) {
    // Bare basename with a code/config extension (DEV tuning: lerna.json, config.py).
    return (
      /^[\w.-]+$/.test(token) &&
      BASENAME_EXT_RE.test(token) &&
      token.includes(".") &&
      !token.startsWith("-")
    );
  }
  return /^\.?\.?\/?[\w.@-]+(?:\/[\w.@-]+)+\/?$/.test(token);
}

/**
 * Confidence for path claims. Never "high" after DEV tuning: the DEV split
 * put branch names, GitHub Action refs, repo slugs, output dirs, and
 * nested-base paths in this form; 95% is unreachable for it with these rules.
 */
function pathConfidence(value: string, raw: string, context: string): Confidence {
  const segments = value.split("/");
  const last = segments[segments.length - 1] ?? "";
  const hasExt = BASENAME_EXT_RE.test(last);
  const trailingSlash = raw.trimEnd().endsWith("/");
  if (segments.some((s) => OUTPUT_SEGMENTS.has(s.toLowerCase()))) return "low"; // build/CI output (C2)
  if (
    segments.length === 2 &&
    !hasExt &&
    !trailingSlash &&
    BRANCH_PREFIXES.has((segments[0] ?? "").toLowerCase())
  ) {
    return "low"; // git branch pattern
  }
  if (segments.length === 2 && !hasExt && !trailingSlash && /-action$/.test(last)) return "low"; // GH Action ref
  if (/branch|分支/i.test(context)) return "low";
  return "medium";
}

function pushPath(
  ctx: Ctx,
  raw: string,
  line: number,
  sourceText: string,
  form: MarkdownForm,
  context: string,
  forced?: Confidence,
): void {
  if (raw.startsWith("~") || isUrlish(raw)) return;
  let value = raw.replace(/^@\//, "").replace(/^\.\//, "");
  const trailingSlash = value.endsWith("/");
  if (trailingSlash) value = value.slice(0, -1);
  if (!value || value.startsWith("/")) return;
  const last = value.split("/").pop() ?? "";
  const hasExt = BASENAME_EXT_RE.test(last) || KNOWN_FILENAMES.has(last);
  // A file extension always wins over directory context words (DEV tuning:
  // ".github/workflows/ci.yml … within the ci/ directory" mistyped as directory).
  const isDir = !hasExt && (trailingSlash || DIR_CTX_RE.test(context));
  const confidence = forced ?? pathConfidence(value, raw, context);
  push(ctx, isDir ? "directory" : "file-path", value, line, sourceText, form, confidence);
}

function pushRuntime(
  ctx: Ctx,
  m: RegExpMatchArray,
  line: number,
  sourceText: string,
  form: MarkdownForm,
): void {
  const name = (m[1] ?? "")
    .toLowerCase()
    .replace(".js", "")
    .replace("golang", "go")
    .replace("jvm", "java");
  const op = m[2] ?? (m[4] ? ">=" : "=");
  const version = m[3] ?? "";
  if (!version) return;
  push(
    ctx,
    "runtime-version",
    `${name}${op === "=" ? "@" : op}${version}`,
    line,
    sourceText,
    form,
    "high",
  );
}
