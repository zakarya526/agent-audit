# agent-audit

Audit whether a repository is workable by AI coding agents. `agent-audit`
extracts falsifiable claims from agent instruction files — `CLAUDE.md`,
`AGENTS.md`, `.cursor/rules/*`, `.github/copilot-instructions.md` — and
verifies each one against the actual state of the repo: do the documented
commands exist, do the referenced paths exist, is the stated package manager
the real one, do the named env vars appear anywhere?

Instruction files rot. Agents follow them anyway. This tool finds the rot.

```
$ npx agent-audit

agent-audit: checked 34 claims from 2 instruction file(s)

DRIFT — 2 high-confidence claim(s) failed:
  CLAUDE.md:12  [shell-command] pnpm run typecheck
      failed: no script "typecheck" in package.json
  CLAUDE.md:31  [file-path] src/config/defaults.ts
      failed: does not exist
```

## Status: 0.1 — informational, static-only

**This tool is informational. Do not use it as a CI gate yet.** The measured
precision (below) is promising but the sample behind it is small, and tier-2
findings are explicitly lower-confidence.

- **Static analysis only.** It never executes project code, never needs
  Docker, and has no host-execution mode. (Executable verification of
  build/test commands is future, opt-in work.)
- **Two tiers.** Tier-1 (high-confidence) claims — commands in tagged code
  fences, runner commands in inline code, explicit env-var assignments,
  runtime versions, package-manager assertions — drive the verdict and exit
  code. Tier-2 (mostly path claims) is hidden by default, shown with
  `--include-paths`, and never affects the exit code: its measured precision
  is materially lower.

### Measured accuracy (honest numbers)

From the Phase 0 kill-test (`docs/phase-0-precision-report.md`), measured
once against 8 held-out public repos never used during development:

- High-confidence (tier-1) precision: **100% (25/25)** — but note n=25: the
  95% Wilson lower bound is **86.7%**, so this does not certify ≥95%
  precision. It shows zero high-confidence false positives on unseen repos.
- Recall of all true claims: **67.2%** at measurement time. Two mechanical
  extractor gaps found in that measurement (slash-containing command heads,
  CJK-adjacent paths) have since been fixed, validated against the
  development corpus and unit fixtures only — the held-out set is spent and
  the fixes' recall effect has **not** been re-measured on unseen repos.
- Tier-2 (path) claims ran 21–26% precision as a form during measurement,
  which is why they are informational and off by default.

## Usage

```bash
npx agent-audit             # audit the current directory
agent-audit path/to/repo    # audit a specific repo
agent-audit --json          # versioned machine-readable output (schemaVersion: 1)
agent-audit --include-paths # also show tier-2 path claims
agent-audit --config custom.config.json
```

Exit codes:

| Code | Meaning |
|---|---|
| 0 | Clean pass, **or** no instruction files found (reported distinctly, never as "all good") |
| 1 | High-confidence drift found |
| 2 | Reserved: verification you explicitly requested could not complete. Unused in 0.1 — and it will never mean "Docker was missing" on a default run |

Monorepos: workspace packages (pnpm/npm/yarn via `@manypkg/get-packages`) are
each scanned for their own instruction files.

## Silencing a false positive

Silence one finding without disabling the tool.

Inline — the comment suppresses claims on its own line and the next line:

```markdown
<!-- agent-audit-ignore -->
Run `legacy-tool sync` (works only on the release runner).
```

Config — `agent-audit.config.json` at the repo root:

```json
{
  "suppress": [
    { "value": "legacy-tool sync", "type": "shell-command", "reason": "release-runner only" }
  ]
}
```

`value` is required; `type` and `file` narrow the match; unknown keys are
rejected loudly.

## JSON output

`--json` emits a versioned report (`schemaVersion: 1`): tool metadata, mode,
status (`ok` | `drift` | `no_instructions`), exit code, per-package claim
lists with tier/verdict/evidence, and summary counts. Both tiers are always
present in JSON; filter on `tier` yourself. Breaking shape changes bump
`schemaVersion`.

## Library use

All logic lives in the library; the CLI is a thin wrapper.

```ts
import { auditWorkspace, auditRepo, extractFromMarkdown } from "agent-audit";

const result = await auditWorkspace("/path/to/repo");
```

## Development

```bash
pnpm install
pnpm run build     # tsc → dist/
pnpm test          # vitest: unit + labeled-corpus precision regression + perf budget
pnpm run lint      # biome
```

The labeled corpus under `test/corpus/` + `test/labels/` is a permanent
precision-regression fixture: extractor changes that emit unlabeled
candidates, drop high-tier precision below 95%, or drop recall below the
measured floor fail CI. Read `docs/labeling-rubric.md` (frozen) before
touching labels.

Requires Node >= 22.12.

## License

MIT
