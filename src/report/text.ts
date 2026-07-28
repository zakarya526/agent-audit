/** Human-readable text reporter (default). */

import type { CheckedClaim } from "../claims/types.js";
import type { WorkspaceResult } from "../claims/workspace.js";

export interface TextOptions {
  /** Show tier-2 (path/medium) claims. Off by default. */
  includePaths?: boolean;
}

function fmtClaim(dir: string, c: CheckedClaim): string {
  const loc = dir === "." ? c.file : `${dir}/${c.file}`;
  return `  ${loc}:${c.line}  [${c.type}] ${c.value}\n      ${c.verdict}: ${c.evidence}`;
}

export function textReport(result: WorkspaceResult, opts: TextOptions = {}): string {
  const lines: string[] = [];

  if (result.status === "no_instructions") {
    // A4: this is a distinct status, never phrased as a clean pass.
    lines.push("agent-audit: no agent instruction files found");
    lines.push(
      "  Looked for CLAUDE.md, AGENTS.md, .github/copilot-instructions.md, .cursor/rules/*",
    );
    return `${lines.join("\n")}\n`;
  }

  const tier1 = result.packages.flatMap((p) =>
    p.result.claims.filter((c) => c.confidence === "high").map((c) => ({ dir: p.dir, c })),
  );
  const tier2 = result.packages.flatMap((p) =>
    p.result.claims.filter((c) => c.confidence !== "high").map((c) => ({ dir: p.dir, c })),
  );
  const tier1Failed = tier1.filter((x) => x.c.verdict === "failed");
  const files = result.packages.reduce((n, p) => n + p.result.files.length, 0);

  lines.push(
    `agent-audit: checked ${tier1.length + tier2.length} claims from ${files} instruction file(s)` +
      (result.suppressed > 0 ? ` (${result.suppressed} suppressed)` : ""),
  );

  if (tier1Failed.length === 0) {
    lines.push(`No high-confidence drift found (${tier1.length} high-confidence claims verified).`);
  } else {
    lines.push("");
    lines.push(`DRIFT — ${tier1Failed.length} high-confidence claim(s) failed:`);
    for (const { dir, c } of tier1Failed) lines.push(fmtClaim(dir, c));
  }

  if (opts.includePaths && tier2.length > 0) {
    lines.push("");
    lines.push(
      `Tier-2 claims (informational — lower confidence, path-heavy, NOT verified for the drift verdict; measured precision for this tier is materially lower):`,
    );
    for (const { dir, c } of tier2) lines.push(fmtClaim(dir, c));
  } else if (!opts.includePaths && tier2.length > 0) {
    lines.push(
      `(${tier2.length} lower-confidence tier-2 claims hidden; use --include-paths to see them)`,
    );
  }

  return `${lines.join("\n")}\n`;
}
