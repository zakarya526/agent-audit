/** Instruction-file discovery. Empty result → `no_instructions` (amendment A4). */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT_NAMES = new Set(["claude.md", "agents.md", "copilot-instructions.md"]);

export function discoverInstructionFiles(repoDir: string): string[] {
  const found: string[] = [];
  for (const entry of safeReaddir(repoDir)) {
    if (ROOT_NAMES.has(entry.toLowerCase())) found.push(entry);
  }
  const ghFile = join(".github", "copilot-instructions.md");
  if (isFile(join(repoDir, ghFile))) found.push(ghFile);
  const rulesDir = join(repoDir, ".cursor", "rules");
  for (const entry of safeReaddir(rulesDir)) {
    if (entry.endsWith(".mdc") || entry.endsWith(".md")) {
      found.push(join(".cursor", "rules", entry));
    }
  }
  return found.sort();
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
