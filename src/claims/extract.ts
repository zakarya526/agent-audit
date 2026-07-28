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
 */
import { createHash } from "node:crypto";
import type { Code, Heading, InlineCode, Link, Node, Parent, Text } from "mdast";
import remarkFrontmatter from "remark-frontmatter";
import remarkParse from "remark-parse";
import { parse as parseBash } from "unbash";
import { unified } from "unified";
import {
  ENV_DENYLIST,
  GENERIC_HEADS,
  isPlaceholder,
  isUrlish,
  KNOWN_FILENAMES,
  NON_SHELL_LANGS,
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

interface Ctx {
  file: string;
  out: Map<string, Candidate>;
  pmSeen: Set<string>;
  inHeading: boolean;
}

export function extractFromMarkdown(file: string, source: string): Candidate[] {
  const tree = processor.parse(source);
  const ctx: Ctx = { file, out: new Map(), pmSeen: new Set(), inHeading: false };
  walk(tree as Parent, ctx, source);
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
  if (!value || isPlaceholder(value)) return;
  const key = `${type}\0${value}`;
  const existing = ctx.out.get(key);
  if (existing) {
    // Keep first location; keep the strongest confidence seen.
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

function walk(node: Node, ctx: Ctx, source: string): void {
  switch (node.type) {
    case "yaml":
    case "toml":
    case "html":
    case "image":
      return; // frontmatter and non-content nodes carry no claims (rubric §2.2 globs)
    case "code":
      handleFence(node as Code, ctx);
      return;
    case "inlineCode":
      // handled by paragraph-level pass (needs sibling context); standalone fallback:
      handleInlineCode(node as InlineCode, ctx, "", "");
      return;
    case "text":
      handleProse(node as Text, ctx);
      return;
    case "link": {
      const l = node as Link;
      if (l.url && !isUrlish(l.url) && !l.url.startsWith("#") && pathShaped(l.url)) {
        pushPath(ctx, l.url, l.position?.start.line ?? 0, l.url, "path-token", "medium", "");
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
    handleInlineRun(parent, ctx);
    ctx.inHeading = wasHeading;
    return; // children were handled with sibling context
  }
  for (const child of parent.children) walk(child, ctx, source);
}

/** Paragraph/heading pass: give each inlineCode its neighbouring text as context. */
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
      walk(child, ctx, "");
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

function handleFence(node: Code, ctx: Ctx): void {
  const lang = (node.lang ?? "").toLowerCase();
  const startLine = (node.position?.start.line ?? 0) + 1; // first content line
  if (lang === "env" || lang === "dotenv") {
    node.value.split("\n").forEach((raw, i) => {
      const m = raw.trim().match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/);
      if (m?.[1] && !ENV_DENYLIST.has(m[1])) {
        push(ctx, "env-var", m[1], startLine + i, raw, "fenced-tagged", "high");
      }
    });
    return;
  }
  if (NON_SHELL_LANGS.has(lang)) return; // not shell context (rubric §3)
  const tagged = SHELL_LANGS.has(lang) && lang !== "";
  node.value.split("\n").forEach((raw, i) => {
    handleCommandLine(ctx, raw, startLine + i, tagged);
  });
}

interface BashCommand {
  head: string;
  args: string[];
  assignments: string[];
}

/** Flatten unbash AST (Statement/AndOr/Pipeline/Command) into commands. */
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
const OUTPUT_LINE_RE = /^[✓✔✗✘✖›→⚠│├└>|]|^\d+\s+(?:passing|failing|passed|failed|tests?)/u;

function handleCommandLine(ctx: Ctx, raw: string, line: number, tagged: boolean): void {
  let text = raw.trim();
  if (!text || text.startsWith("#")) return;
  const dollar = /^\$\s+/.test(text);
  if (dollar) text = text.replace(/^\$\s+/, "");
  text = text.replace(/\s+#\s.*$/, ""); // trailing comment is not part of the command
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

  const form: MarkdownForm = dollar ? "fenced-dollar" : tagged ? "fenced-tagged" : "fenced-untagged";
  const first = commands[0];

  // Assignment-only line in a shell fence (KEY=VALUE) → env-var claims.
  if (first && !first.head && first.assignments.length > 0 && commands.length === 1) {
    for (const a of first.assignments) {
      if (/^[A-Z][A-Z0-9_]*$/.test(a) && !ENV_DENYLIST.has(a)) {
        push(ctx, "env-var", a, line, raw, form, "high");
      }
    }
    return;
  }

  const headsOk = commands.length > 0 && commands.every((c) => !c.head || VALID_HEAD_RE.test(c.head));
  const nonGeneric = commands.filter((c) => c.head && !GENERIC_HEADS.has(baseName(c.head)));

  let confidence: Confidence;
  if (outputish || commands.length === 0 || !headsOk) {
    confidence = "low"; // output, prose-in-fence, or unparseable
  } else if (nonGeneric.length === 0) {
    confidence = "low"; // generic-only (rubric §2.1, E12): not a repo claim
  } else if (dollar || tagged) {
    confidence = "high";
  } else {
    // Untagged fence: medium only when it strongly looks like a command.
    const head = baseName(nonGeneric[0]?.head ?? "");
    confidence =
      RUNNER_HEADS.has(head) || (first?.head.startsWith("./") ?? false) ? "medium" : "low";
  }

  if (text.length <= 200 && (commands.length > 0 || outputish)) {
    push(ctx, "shell-command", text, line, raw, form, confidence);
  }

  for (const c of commands) {
    // VAR=… cmd prefix assertions (rubric E16).
    for (const a of c.assignments) {
      if (/^[A-Z][A-Z0-9_]*$/.test(a) && !ENV_DENYLIST.has(a)) {
        push(ctx, "env-var", a, line, raw, form, confidence === "low" ? "low" : "high");
      }
    }
    // export VAR=x / set -x VAR
    if ((c.head === "export" || c.head === "set") && c.args[0]) {
      const name = c.args[0].split("=")[0] ?? "";
      if (/^[A-Z][A-Z0-9_]*$/.test(name) && !ENV_DENYLIST.has(name)) {
        push(ctx, "env-var", name, line, raw, form, "high");
      }
    }
    // Implicit package-manager assertion (once per file per PM, rubric §2.3).
    const pm = PM_HEADS[baseName(c.head)];
    if (pm && !ctx.pmSeen.has(pm) && confidence !== "low") {
      ctx.pmSeen.add(pm);
      push(ctx, "package-manager", pm, line, raw, form, "medium");
    }
    // Path-shaped arguments → path claims carried by the command (rubric §2.2).
    for (const arg of c.args) {
      if (arg.startsWith("-")) continue;
      if (pathShaped(arg)) {
        pushPath(ctx, arg, line, raw, "path-token", confidence === "low" ? "low" : "medium", "");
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

const IMPERATIVE_CTX_RE = /(?:\b(?:run|runs|running|execute|executes|use|uses|using|via|with|invoke|then|command)\b[^.!?]{0,40}|:)\s*$/i;
const ENV_CTX_RE = /\b(?:set|export|env(?:ironment)?|variable|required|require|define|configure)\b/i;
const DIR_CTX_RE = /\b(?:director(?:y|ies)|folder|under|inside|within)\b/i;

function handleInlineCode(node: InlineCode, ctx: Ctx, before: string, after: string): void {
  const value = node.value.trim();
  const line = node.position?.start.line ?? 0;
  if (!value || value.length > 200 || value.includes("\n")) return;
  const context = `${before} ${after}`;

  // Runtime version, e.g. `node >= 20` or prose-adjacent `Node 20+` in code.
  const rt = value.match(RUNTIME_RE);
  if (rt) {
    pushRuntime(ctx, rt, line, value, "inline-code");
    return;
  }

  // Env-var-shaped (underscore required to avoid acronyms; rubric §2.5).
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) && !ENV_DENYLIST.has(value)) {
    push(ctx, "env-var", value, line, value, "inline-code", ENV_CTX_RE.test(context) ? "high" : "medium");
    return;
  }

  // Path-shaped.
  if (pathShaped(value)) {
    const conf: Confidence = ctx.inHeading ? "medium" : "high";
    pushPath(ctx, value, line, value, "inline-code", conf, context);
    return;
  }

  // Command-shaped: needs a head plus at least one arg (or a script-ish head).
  if (/\s/.test(value)) {
    let commands: BashCommand[] = [];
    try {
      flattenBash(parseBash(value), commands);
    } catch {
      commands = [];
    }
    const first = commands[0];
    if (!first || !first.head || !VALID_HEAD_RE.test(first.head)) return;
    const nonGeneric = commands.filter((c) => c.head && !GENERIC_HEADS.has(baseName(c.head)));
    let confidence: Confidence;
    if (nonGeneric.length === 0) confidence = "low";
    else if (RUNNER_HEADS.has(baseName(first.head))) confidence = "high";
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
          pushPath(ctx, arg, line, value, "inline-code", confidence === "low" ? "low" : "medium", "");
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

function handleProse(node: Text, ctx: Ctx): void {
  const line = node.position?.start.line ?? 0;
  const text = node.value;

  // Explicit package-manager assertion (rubric §2.3) → high.
  const pm = text.match(PM_PROSE_RE);
  const pmName = pm?.[1] ?? pm?.[2];
  if (pmName) {
    const norm = pmName.toLowerCase() === "bundler" ? "bundler" : pmName.toLowerCase();
    if (!ctx.pmSeen.has(norm)) {
      ctx.pmSeen.add(norm);
      push(ctx, "package-manager", norm, line, text, "prose", "high");
    }
  }

  // Runtime version in prose ("requires Node 20+").
  const rt = text.match(RUNTIME_RE);
  if (rt) pushRuntime(ctx, rt, line, text, "prose");

  // Prose-embedded command (never reported; rubric §3 last row).
  const cmd = text.match(PROSE_CMD_RE);
  if (cmd?.[1]) push(ctx, "shell-command", cmd[1].trim(), line, text, "prose", "low");

  // Path-shaped tokens in prose → medium (rubric §3).
  for (const rawToken of text.split(/\s+/)) {
    const token = rawToken.replace(/^[("'`[]+|[)"'`\],.;:!?]+$/g, "");
    if (!token || token.length < 3) continue;
    if (SLASH_WORD_DENYLIST.has(token.toLowerCase())) continue;
    if (KNOWN_FILENAMES.has(token)) {
      pushPath(ctx, token, line, text, "path-token", "medium", text);
      continue;
    }
    if (!token.includes("/")) continue;
    if (pathShaped(token) && /[a-zA-Z]/.test(token) && !/^\d+\/\d+$/.test(token)) {
      pushPath(ctx, token, line, text, "path-token", "medium", text);
    }
  }

  // Env-var-shaped tokens in prose → medium (underscore required).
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
  if (token.startsWith("/")) return false; // absolute system path (rubric §2.2)
  if (/^@[\w.-]+\/[\w.-]+$/.test(token)) return false; // scoped package specifier
  if (KNOWN_FILENAMES.has(token)) return true;
  if (!token.includes("/")) return false;
  return /^\.?\.?\/?[\w.@-]+(?:\/[\w.@-]+)+\/?$/.test(token);
}

function pushPath(
  ctx: Ctx,
  raw: string,
  line: number,
  sourceText: string,
  form: MarkdownForm,
  confidence: Confidence,
  context: string,
): void {
  let value = raw.replace(/^\.\//, "");
  const trailingSlash = value.endsWith("/");
  if (trailingSlash) value = value.slice(0, -1);
  if (!value) return;
  const isDir = trailingSlash || DIR_CTX_RE.test(context);
  push(ctx, isDir ? "directory" : "file-path", value, line, sourceText, form, confidence);
}

function pushRuntime(
  ctx: Ctx,
  m: RegExpMatchArray,
  line: number,
  sourceText: string,
  form: MarkdownForm,
): void {
  const name = (m[1] ?? "").toLowerCase().replace(".js", "").replace("golang", "go");
  const op = m[2] ?? (m[4] ? ">=" : "=");
  const version = m[3] ?? "";
  if (!version) return;
  push(ctx, "runtime-version", `${name}${op === "=" ? "@" : op}${version}`, line, sourceText, form, "high");
}
