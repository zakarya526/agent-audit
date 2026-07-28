/**
 * agent-audit 0.1 CLI — a thin wrapper over src/claims. All logic lives in
 * the library; this file only parses flags, wires the reporters, and maps
 * status → exit code. Static mode only (A1): no --verify, no Docker, no host
 * executor (A2) in this release.
 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { Command } from "commander";
import { auditWorkspace } from "./claims/workspace.js";
import { loadConfig } from "./config.js";
import { exitCodeFor } from "./report/exit.js";
import { jsonReport } from "./report/json.js";
import { textReport } from "./report/text.js";

const pkg = createRequire(import.meta.url)("../package.json") as { version: string };

export interface CliOutcome {
  exitCode: number;
  stdout: string;
}

export async function runCli(argv: string[]): Promise<CliOutcome> {
  let outcome: CliOutcome = { exitCode: 0, stdout: "" };

  const program = new Command()
    .name("agent-audit")
    .description(
      "Audit agent instruction files (CLAUDE.md, AGENTS.md, .cursor/rules, copilot-instructions.md) against real repo state. Static analysis only; informational.",
    )
    .version(pkg.version)
    .argument("[dir]", "repository root to audit", ".")
    .option("--json", "machine-readable output (versioned schema)", false)
    .option(
      "--include-paths",
      "also show tier-2 path claims (lower confidence, unverified tier)",
      false,
    )
    .option("--config <path>", "path to agent-audit.config.json")
    .allowExcessArguments(false)
    .exitOverride();

  program.parse(argv, { from: "user" });
  const opts = program.opts<{ json: boolean; includePaths: boolean; config?: string }>();
  const rootDir = resolve(program.args[0] ?? ".");

  const config = loadConfig(rootDir, opts.config);
  const result = await auditWorkspace(rootDir, { suppress: config.suppress });
  const exitCode = exitCodeFor(result.status);

  const stdout = opts.json
    ? `${JSON.stringify(jsonReport(result, pkg.version), null, 2)}\n`
    : textReport(result, { includePaths: opts.includePaths });

  outcome = { exitCode, stdout };
  return outcome;
}

export async function main(): Promise<void> {
  try {
    const { exitCode, stdout } = await runCli(process.argv.slice(2));
    process.stdout.write(stdout);
    process.exitCode = exitCode;
  } catch (e) {
    // Commander throws on --help/--version via exitOverride; pass those through.
    const err = e as { code?: string; exitCode?: number; message?: string };
    if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
      process.exitCode = 0;
      return;
    }
    process.stderr.write(`agent-audit: ${err.message ?? String(e)}\n`);
    process.exitCode = 1;
  }
}
