/** Checker unit tests on synthetic fixture repos, incl. A4 no_instructions. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditRepo, checkClaim } from "../src/claims/check.js";
import type { Candidate } from "../src/claims/types.js";

const roots: string[] = [];
function makeRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-audit-fixture-"));
  roots.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  return dir;
}
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

function cand(type: Candidate["type"], value: string): Candidate {
  return {
    id: "test",
    file: "CLAUDE.md",
    line: 1,
    type,
    value,
    sourceText: value,
    form: "inline-code",
    confidence: "medium",
    reported: true,
  };
}

describe("auditRepo status (A4)", () => {
  it("returns no_instructions — never a clean pass — for a repo with zero instruction files", () => {
    const repo = makeRepo({ "package.json": "{}" });
    const result = auditRepo(repo);
    expect(result.status).toBe("no_instructions");
    expect(result.files).toEqual([]);
  });

  it("returns drift when a claimed script does not exist", () => {
    const repo = makeRepo({
      "CLAUDE.md": "Run `pnpm run build` and see `src/config.ts`.\n",
      "package.json": JSON.stringify({ scripts: {} }),
      "pnpm-lock.yaml": "",
    });
    const result = auditRepo(repo);
    expect(result.status).toBe("drift");
  });

  it("returns ok when claims resolve", () => {
    const repo = makeRepo({
      "CLAUDE.md": "Build with `pnpm run build`.\n",
      "package.json": JSON.stringify({ scripts: { build: "tsc" } }),
      "pnpm-lock.yaml": "",
    });
    expect(auditRepo(repo).status).toBe("ok");
  });
});

describe("checkClaim", () => {
  const repo = makeRepo({
    "package.json": JSON.stringify({
      scripts: { build: "tsc", test: "vitest run" },
      devDependencies: { vitest: "3.0.0" },
      engines: { node: ">=20" },
    }),
    "pnpm-lock.yaml": "",
    ".nvmrc": "22\n",
    ".env.example": "DATABASE_URL=postgres://localhost\n",
    "src/index.ts": "export const x = process.env.API_TOKEN;\n",
    Makefile: "lint:\n\techo lint\n",
  });

  it("verifies file paths and directories via stat", () => {
    expect(checkClaim(repo, cand("file-path", "src/index.ts")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("directory", "src")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("file-path", "src/missing.ts")).verdict).toBe("failed");
    expect(checkClaim(repo, cand("directory", "src/index.ts")).verdict).toBe("failed");
  });

  it("verifies package manager from lockfiles", () => {
    expect(checkClaim(repo, cand("package-manager", "pnpm")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("package-manager", "yarn")).verdict).toBe("failed");
  });

  it("verifies runtime versions coarsely from pins", () => {
    expect(checkClaim(repo, cand("runtime-version", "node>=20")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("runtime-version", "node>=23")).verdict).toBe("failed");
  });

  it("verifies env vars from .env.example and shallow grep", () => {
    expect(checkClaim(repo, cand("env-var", "DATABASE_URL")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("env-var", "API_TOKEN")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("env-var", "NOPE_VAR")).verdict).toBe("unknown");
  });

  it("verifies commands against manifest scripts and Makefile targets", () => {
    expect(checkClaim(repo, cand("shell-command", "pnpm run build")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("shell-command", "pnpm run nope")).verdict).toBe("failed");
    expect(checkClaim(repo, cand("shell-command", "make lint")).verdict).toBe("verified");
    expect(checkClaim(repo, cand("shell-command", "make deploy")).verdict).toBe("failed");
    expect(checkClaim(repo, cand("shell-command", "npx vitest")).verdict).toBe("verified");
  });
});
