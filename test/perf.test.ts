/**
 * A5 static performance budget: p50 under 3s for the full static path
 * (workspace discovery → per-package instruction discovery → extract →
 * check) on a 200-package pnpm workspace. This is the CI timing fixture that
 * fails on regression. npx-first tools live or die on second-run latency.
 *
 * Phase 1 note: the Phase 0 version of this fixture reported ~4ms because no
 * fixture package contained an instruction file AND discovery never looked
 * inside packages — it timed an empty code path. 40 of the 200 packages now
 * carry realistic 40–70 line CLAUDE.md files (fenced commands, inline paths,
 * prose paths, env vars, runtime versions) and the measured path is the
 * monorepo-aware auditWorkspace.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditWorkspace } from "../src/claims/workspace.js";

function packageClaude(i: number): string {
  // 40–70 lines, mixed markdown forms, verdict mix (some claims true, some drift).
  return [
    `# @mono/pkg-${i}`,
    "",
    `Package pkg-${i} of the monorepo. Managed with pnpm. Requires Node 20+.`,
    "",
    "## Commands",
    "",
    "```bash",
    "pnpm install",
    "pnpm run build",
    "pnpm run test",
    "pnpm run lint",
    `pnpm run bench-${i}`,
    "```",
    "",
    "Run `pnpm run build` before `pnpm run test` — the tests consume the build",
    "output. CI uses `./scripts/ci.sh` for the full pipeline.",
    "",
    "## Layout",
    "",
    `- \`src/index.ts\` — entry point exporting the pkg-${i} API`,
    "- `src/lib/util.ts` — shared helpers",
    "- `src/lib/missing.ts` — (moved last quarter, docs may lag)",
    "- Tests live under `test/`, one file per module.",
    "- Static assets in the assets/ directory at the package root.",
    "",
    "## Environment",
    "",
    `Set \`PKG_${i}_TOKEN\` before running integration tests. The dev server`,
    `also reads \`PKG_${i}_ENDPOINT\` when present.`,
    "",
    "```env",
    `PKG_${i}_TOKEN=changeme`,
    `PKG_${i}_ENDPOINT=http://localhost:4000`,
    "```",
    "",
    "## Notes",
    "",
    "- The config format is documented in config/schema.json.",
    "- Do not edit `src/generated/api.ts` by hand.",
    "- Coverage reports land in coverage/ (gitignored).",
    "- Use conventional commit prefixes (feat/fix/docs) for history.",
    "",
    "## Publishing",
    "",
    "Users install the published package with:",
    "",
    "```bash",
    `npm install @mono/pkg-${i}`,
    "```",
    "",
    "Internal releases go through `pnpm run release` from the workspace root.",
  ].join("\n");
}

function makeWorkspace(packages: number, withClaude: number): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-audit-perf-"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "monorepo",
      scripts: { build: "turbo build", test: "turbo test", lint: "biome check ." },
    }),
  );
  writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  writeFileSync(join(dir, ".nvmrc"), "22\n");
  writeFileSync(join(dir, ".env.example"), "DATABASE_URL=x\nREDIS_URL=y\n");
  const rootClaude: string[] = [
    "# CLAUDE.md",
    "Monorepo managed with pnpm. Requires Node 20+.",
    "```bash",
    "pnpm install",
    "pnpm run build",
    "pnpm run test",
    "pnpm run lint",
    "```",
    "Set `DATABASE_URL` before running integration tests.",
  ];
  const every = Math.floor(packages / withClaude);
  for (let i = 0; i < packages; i++) {
    const p = join(dir, "packages", `pkg-${i}`);
    mkdirSync(join(p, "src", "lib"), { recursive: true });
    writeFileSync(
      join(p, "package.json"),
      JSON.stringify({
        name: `@mono/pkg-${i}`,
        scripts: { build: "tsc", test: "vitest run", lint: "biome check ." },
      }),
    );
    writeFileSync(
      join(p, "src", "index.ts"),
      `export const n = ${i};\nconst t = process.env.PKG_${i}_TOKEN;\n`,
    );
    writeFileSync(join(p, "src", "lib", "util.ts"), `export const u = ${i};\n`);
    if (i % every === 0) {
      writeFileSync(join(p, "CLAUDE.md"), packageClaude(i));
      rootClaude.push(`- \`packages/pkg-${i}/src/index.ts\` exports the pkg-${i} entry`);
    }
  }
  writeFileSync(join(dir, "CLAUDE.md"), rootClaude.join("\n"));
  return dir;
}

describe("A5 static performance budget", () => {
  const dir = makeWorkspace(200, 40);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("p50 of full static workspace audit stays under 3s (200 pkgs, 40 with instruction files)", async () => {
    const runs: number[] = [];
    let claims = 0;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const result = await auditWorkspace(dir);
      runs.push(performance.now() - t0);
      expect(result.status).not.toBe("no_instructions");
      claims = result.packages.reduce((n, p) => n + p.result.claims.length, 0);
      expect(result.packages.length).toBeGreaterThanOrEqual(41); // root + 40 packages
    }
    expect(claims).toBeGreaterThan(400); // a real workload, not an empty glob
    runs.sort((a, b) => a - b);
    const p50 = runs[Math.floor(runs.length / 2)] ?? Number.POSITIVE_INFINITY;
    console.log(
      `A5 p50: ${p50.toFixed(0)}ms over ${runs.length} runs (${claims} claims; all runs: ${runs.map((r) => r.toFixed(0)).join(", ")}ms)`,
    );
    expect(p50).toBeLessThan(3000);
  });
});
