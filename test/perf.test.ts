/**
 * A5 static performance budget: p50 under 3s for the full static path
 * (discover → extract → check) on a 200-package pnpm workspace. This is the
 * CI timing fixture that fails on regression. npx-first tools live or die on
 * second-run latency.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { auditRepo } from "../src/claims/check.js";

function makeWorkspace(packages: number): string {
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
  const claude: string[] = [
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
  for (let i = 0; i < packages; i++) {
    const p = join(dir, "packages", `pkg-${i}`);
    mkdirSync(join(p, "src"), { recursive: true });
    writeFileSync(
      join(p, "package.json"),
      JSON.stringify({ name: `@mono/pkg-${i}`, scripts: { build: "tsc", test: "vitest run" } }),
    );
    writeFileSync(
      join(p, "src", "index.ts"),
      `export const n = ${i};\nconst t = process.env.PKG_${i}_TOKEN;\n`,
    );
    if (i % 10 === 0)
      claude.push(`- \`packages/pkg-${i}/src/index.ts\` exports the pkg-${i} entry`);
  }
  writeFileSync(join(dir, "CLAUDE.md"), claude.join("\n"));
  return dir;
}

describe("A5 static performance budget", () => {
  const dir = makeWorkspace(200);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("p50 of full static audit stays under 3s on a 200-package pnpm workspace", () => {
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const result = auditRepo(dir);
      runs.push(performance.now() - t0);
      expect(result.status).not.toBe("no_instructions");
      expect(result.claims.length).toBeGreaterThan(5);
    }
    runs.sort((a, b) => a - b);
    const p50 = runs[Math.floor(runs.length / 2)] ?? Number.POSITIVE_INFINITY;
    // eslint-disable-next-line no-console
    console.log(
      `A5 p50: ${p50.toFixed(1)}ms over ${runs.length} runs (all: ${runs.map((r) => r.toFixed(0)).join(", ")}ms)`,
    );
    expect(p50).toBeLessThan(3000);
  });
});
