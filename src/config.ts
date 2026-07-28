/**
 * Config file loading. 0.1 supports a single JSON file at the workspace root
 * (`agent-audit.config.json`) or an explicit `--config` path:
 *
 *   { "suppress": [ { "value": "pnpm run build", "type": "shell-command", "file": "CLAUDE.md" } ] }
 *
 * `value` is required per rule; `type`/`file` narrow the match. Unknown keys
 * are rejected so typos fail loudly instead of silently disabling nothing.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Suppression } from "./claims/check.js";

export interface AgentAuditConfig {
  suppress: Suppression[];
}

const CONFIG_BASENAME = "agent-audit.config.json";
const CLAIM_TYPES = new Set([
  "shell-command",
  "file-path",
  "directory",
  "package-manager",
  "runtime-version",
  "env-var",
]);

export function loadConfig(rootDir: string, explicitPath?: string): AgentAuditConfig {
  const path = explicitPath ?? join(rootDir, CONFIG_BASENAME);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    if (explicitPath) throw new Error(`config file not found: ${explicitPath}`);
    return { suppress: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`invalid JSON in ${path}: ${(e as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path}: config must be a JSON object`);
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== "suppress" && key !== "$schema")
      throw new Error(`${path}: unknown config key "${key}"`);
  }
  const suppress: Suppression[] = [];
  if (obj.suppress !== undefined) {
    if (!Array.isArray(obj.suppress)) throw new Error(`${path}: "suppress" must be an array`);
    for (const [i, rule] of obj.suppress.entries()) {
      if (typeof rule !== "object" || rule === null)
        throw new Error(`${path}: suppress[${i}] must be an object`);
      const r = rule as Record<string, unknown>;
      if (typeof r.value !== "string" || r.value === "")
        throw new Error(`${path}: suppress[${i}].value must be a non-empty string`);
      if (r.type !== undefined && (typeof r.type !== "string" || !CLAIM_TYPES.has(r.type)))
        throw new Error(
          `${path}: suppress[${i}].type must be one of ${[...CLAIM_TYPES].join(", ")}`,
        );
      if (r.file !== undefined && typeof r.file !== "string")
        throw new Error(`${path}: suppress[${i}].file must be a string`);
      for (const key of Object.keys(r)) {
        if (!["value", "type", "file", "reason"].includes(key))
          throw new Error(`${path}: suppress[${i}]: unknown key "${key}"`);
      }
      suppress.push({
        value: r.value,
        type: r.type as Suppression["type"],
        file: r.file as string | undefined,
      });
    }
  }
  return { suppress };
}
