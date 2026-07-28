---
"agent-audit": minor
---

Initial 0.1 release: static instruction-drift audit CLI. Extracts falsifiable
claims from CLAUDE.md / AGENTS.md / .cursor/rules / copilot-instructions.md
and checks them against real repo state. Two-tier reporting (high-confidence
drives exit code; path claims informational), versioned JSON output,
monorepo scopes, inline + config suppressions.
