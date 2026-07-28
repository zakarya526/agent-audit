/**
 * Versioned JSON reporter. schemaVersion is part of the 0.1 contract:
 * consumers pin on it, and any breaking change to this shape bumps it.
 *
 * The JSON output always contains BOTH tiers (tier 1 = high confidence,
 * drives status/exit; tier 2 = informational path/medium claims, never
 * affects the verdict). The --include-paths flag only affects text output.
 */
import type { WorkspaceResult } from "../claims/workspace.js";
import { exitCodeFor } from "./exit.js";

export const SCHEMA_VERSION = 1;

export interface JsonClaim {
  type: string;
  value: string;
  file: string;
  line: number;
  tier: 1 | 2;
  verdict: string;
  evidence: string;
}

export interface JsonReport {
  schemaVersion: typeof SCHEMA_VERSION;
  tool: { name: string; version: string };
  mode: "static";
  status: "ok" | "drift" | "no_instructions";
  exitCode: number;
  summary: {
    packages: number;
    files: number;
    claims: number;
    tier1Findings: number;
    tier2Findings: number;
    suppressed: number;
  };
  packages: {
    name: string;
    dir: string;
    files: string[];
    claims: JsonClaim[];
  }[];
}

export function jsonReport(result: WorkspaceResult, toolVersion: string): JsonReport {
  const packages = result.packages.map((p) => ({
    name: p.name,
    dir: p.dir,
    files: p.result.files,
    claims: p.result.claims.map(
      (c): JsonClaim => ({
        type: c.type,
        value: c.value,
        file: c.file,
        line: c.line,
        tier: c.confidence === "high" ? 1 : 2,
        verdict: c.verdict,
        evidence: c.evidence,
      }),
    ),
  }));
  const all = packages.flatMap((p) => p.claims);
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: { name: "agent-audit", version: toolVersion },
    mode: "static",
    status: result.status,
    exitCode: exitCodeFor(result.status),
    summary: {
      packages: packages.length,
      files: packages.reduce((n, p) => n + p.files.length, 0),
      claims: all.length,
      tier1Findings: all.filter((c) => c.tier === 1 && c.verdict === "failed").length,
      tier2Findings: all.filter((c) => c.tier === 2 && c.verdict === "failed").length,
      suppressed: result.suppressed,
    },
    packages,
  };
}
