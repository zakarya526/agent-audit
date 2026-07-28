/**
 * Monorepo-aware audit: enumerate workspace packages via @manypkg/get-packages
 * and audit each package scope (plus the repo root) for instruction files.
 * Non-JS repos and plain single-package repos degrade to a root-only scope.
 */
import { relative } from "node:path";
import { getPackages } from "@manypkg/get-packages";
import { type AuditOptions, auditRepo } from "./check.js";
import type { RunResult, RunStatus } from "./types.js";

export interface PackageAudit {
  /** Package name from its manifest, or "." for the repo root. */
  name: string;
  /** Directory relative to the workspace root ("." for root). */
  dir: string;
  result: RunResult;
}

export interface WorkspaceResult {
  status: RunStatus;
  packages: PackageAudit[];
  suppressed: number;
}

export async function auditWorkspace(
  rootDir: string,
  opts: AuditOptions = {},
): Promise<WorkspaceResult> {
  const scopes: { name: string; dir: string; abs: string }[] = [
    { name: ".", dir: ".", abs: rootDir },
  ];
  try {
    const { packages } = await getPackages(rootDir);
    for (const pkg of packages) {
      const rel = relative(rootDir, pkg.dir) || ".";
      if (rel === ".") continue; // root already scoped
      scopes.push({ name: pkg.packageJson.name ?? rel, dir: rel, abs: pkg.dir });
    }
  } catch {
    // No package.json / unsupported layout (e.g. non-JS repo): root scope only.
  }

  const audited: PackageAudit[] = [];
  for (const scope of scopes) {
    const result = auditRepo(scope.abs, opts);
    // Packages with no instruction files are omitted from the report; the
    // workspace-level no_instructions status covers the "none anywhere" case.
    if (result.status !== "no_instructions" || scope.dir === ".") {
      audited.push({ name: scope.name, dir: scope.dir, result });
    }
  }

  const withFiles = audited.filter((p) => p.result.status !== "no_instructions");
  let status: RunStatus;
  if (withFiles.length === 0) {
    status = "no_instructions"; // A4: distinct from a clean pass
  } else {
    status = withFiles.some((p) => p.result.status === "drift") ? "drift" : "ok";
  }
  const packages = status === "no_instructions" ? [] : withFiles;
  return {
    status,
    packages,
    suppressed: audited.reduce((n, p) => n + p.result.suppressed, 0),
  };
}
