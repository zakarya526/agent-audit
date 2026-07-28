/** CLI/workspace/reporter tests: exit codes, A4 wording, suppressions, JSON contract. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { loadConfig } from "../src/config.js";
import { EXIT_DRIFT, EXIT_OK, EXIT_VERIFICATION_INCOMPLETE } from "../src/report/exit.js";

const roots: string[] = [];
function makeRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-audit-cli-"));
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

const DRIFTING = {
  "CLAUDE.md": "Build with `pnpm run build`.\n",
  "package.json": JSON.stringify({ name: "x", scripts: {} }),
  "pnpm-lock.yaml": "",
};

describe("exit codes (A1 contract)", () => {
  it("exits 0 on a clean pass", async () => {
    const repo = makeRepo({
      "CLAUDE.md": "Build with `pnpm run build`.\n",
      "package.json": JSON.stringify({ name: "x", scripts: { build: "tsc" } }),
      "pnpm-lock.yaml": "",
    });
    const { exitCode } = await runCli([repo]);
    expect(exitCode).toBe(EXIT_OK);
  });

  it("exits 1 when a high-tier claim fails", async () => {
    const repo = makeRepo(DRIFTING);
    const { exitCode, stdout } = await runCli([repo]);
    expect(exitCode).toBe(EXIT_DRIFT);
    expect(stdout).toContain("DRIFT");
    expect(stdout).toContain("pnpm run build");
  });

  it("exits 0 on no_instructions — and never claims all is good (A4)", async () => {
    const repo = makeRepo({ "package.json": JSON.stringify({ name: "x" }) });
    const { exitCode, stdout } = await runCli([repo]);
    expect(exitCode).toBe(EXIT_OK);
    expect(stdout).toContain("no agent instruction files found");
    expect(stdout.toLowerCase()).not.toContain("all good");
    expect(stdout.toLowerCase()).not.toContain("no high-confidence drift");
  });

  it("keeps exit 2 reserved for requested-verification failures", () => {
    expect(EXIT_VERIFICATION_INCOMPLETE).toBe(2); // unused in 0.1, mapping stays
  });

  it("does not let tier-2 failures flip the exit code", async () => {
    // Path claim to a missing file is tier-2 (medium): informational only.
    const repo = makeRepo({
      "CLAUDE.md": "The config lives in `src/missing/config.ts`.\n",
      "package.json": JSON.stringify({ name: "x" }),
    });
    const { exitCode } = await runCli([repo]);
    expect(exitCode).toBe(EXIT_OK);
  });
});

describe("tier-2 visibility", () => {
  const files = {
    "CLAUDE.md": "See `src/nope.ts` for the entry point.\n",
    "package.json": JSON.stringify({ name: "x" }),
  };
  it("hides tier-2 claims by default and labels them when included", async () => {
    const repo = makeRepo(files);
    const byDefault = await runCli([repo]);
    expect(byDefault.stdout).not.toContain("src/nope.ts");
    expect(byDefault.stdout).toContain("--include-paths");
    const included = await runCli([repo, "--include-paths"]);
    expect(included.stdout).toContain("src/nope.ts");
    expect(included.stdout).toContain("lower confidence");
  });
});

describe("suppressions", () => {
  it("silences a single claim via inline comment without disabling the tool", async () => {
    const repo = makeRepo({
      "CLAUDE.md": [
        "<!-- agent-audit-ignore -->",
        "Build with `pnpm run gone`.",
        "",
        "Then run `pnpm run alsogone`.",
      ].join("\n"),
      "package.json": JSON.stringify({ name: "x", scripts: {} }),
      "pnpm-lock.yaml": "",
    });
    const { exitCode, stdout } = await runCli([repo]);
    expect(stdout).not.toContain("pnpm run gone"); // suppressed
    expect(stdout).toContain("pnpm run alsogone"); // still caught
    expect(stdout).toContain("suppressed");
    expect(exitCode).toBe(EXIT_DRIFT);
  });

  it("silences claims via config file rules", async () => {
    const repo = makeRepo({
      ...DRIFTING,
      "agent-audit.config.json": JSON.stringify({
        suppress: [{ value: "pnpm run build", type: "shell-command" }],
      }),
    });
    const { exitCode, stdout } = await runCli([repo]);
    expect(exitCode).toBe(EXIT_OK);
    expect(stdout).toContain("suppressed");
  });

  it("rejects unknown config keys loudly", () => {
    const repo = makeRepo({
      "agent-audit.config.json": JSON.stringify({ supress: [] }), // typo
    });
    expect(() => loadConfig(repo)).toThrow(/unknown config key/);
  });
});

describe("JSON contract", () => {
  it("is versioned and machine-stable", async () => {
    const repo = makeRepo(DRIFTING);
    const { stdout, exitCode } = await runCli([repo, "--json"]);
    const parsed = JSON.parse(stdout);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.mode).toBe("static");
    expect(parsed.status).toBe("drift");
    expect(parsed.exitCode).toBe(exitCode);
    expect(parsed.summary.tier1Findings).toBeGreaterThan(0);
    const claim = parsed.packages[0].claims.find(
      (c: { value: string }) => c.value === "pnpm run build",
    );
    expect(claim).toMatchObject({ type: "shell-command", tier: 1, verdict: "failed" });
  });
});

describe("monorepo scopes", () => {
  it("audits instruction files in workspace packages", async () => {
    const repo = makeRepo({
      "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      "package-lock.json": "{}",
      "packages/app/package.json": JSON.stringify({ name: "@x/app", scripts: {} }),
      "packages/app/CLAUDE.md": "Build with `npm run build`.\n",
    });
    const { exitCode, stdout } = await runCli([repo]);
    expect(stdout).toContain("packages/app/CLAUDE.md");
    expect(exitCode).toBe(EXIT_DRIFT);
  });
});
