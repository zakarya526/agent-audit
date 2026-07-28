# Labeling rubric — instruction-drift claim extraction (Phase 0)

**Status: FROZEN.** Committed before any extractor code exists. Per the Phase 0
method, this file must not be amended once blind labeling (Step 4) begins. If
labeling reveals the rubric is wrong, that is recorded as a finding in the
precision report — the rubric text stays as-is.

**Note on provenance:** the stack spec (`agent-audit-stack-recommendation.md`,
§4 D3) was not available when this rubric was written. The claim-type rules and
the confidence table below were reconstructed from the Phase 0 brief and are
authoritative for this measurement.

---

## 1. What is a claim?

A **claim** is a statement in an agent instruction file (CLAUDE.md, AGENTS.md,
`.cursor/rules/*`, `.github/copilot-instructions.md`) that asserts something
**falsifiable about the current state of the repository** — something a
deterministic checker could verify true or false by inspecting the repo's
files, without executing project code and without an LLM.

A statement is a claim **iff** all three hold:

- **C1 — Falsifiable against repo state.** There is a concrete check against
  files in the repo that could refute it. "Run `pnpm test`" is falsifiable
  (does a `test` script exist? is pnpm the manifest's package manager?).
  "Write clear commit messages" is not.
- **C2 — About this repo, now.** It asserts present repo state, not a wish,
  a future plan, an example from another project, or a hypothetical.
- **C3 — Specific.** It names a concrete artifact: a command, path, tool,
  version, or variable. "Tests live somewhere under src" without a concrete
  path is not specific enough.

**Unit of labeling:** one candidate = one (claim-type, value, source-location)
triple. A single line may yield multiple claims (e.g. `cd packages/app && pnpm
build` yields a path claim and a command claim).

## 2. Claim types

| Type | Asserts | Verified by | Example |
|---|---|---|---|
| `shell-command` | This command, as written, is runnable in this repo | Script exists in manifest / binary is a declared dep / referenced file exists | `pnpm run build` |
| `file-path` | This file exists at this path | fs stat | `see src/config.ts` |
| `directory` | This directory exists | fs stat | `tests live in packages/core/test/` |
| `package-manager` | This PM is the repo's PM | lockfile / `packageManager` field | "use pnpm, never npm" |
| `runtime-version` | The repo requires runtime X version Y | `.nvmrc`, `engines`, `.tool-versions`, `rust-toolchain`, etc. | "requires Node 20+" |
| `env-var` | This env var is read/required by the repo or its tooling | falsifiable as a named artifact | `DATABASE_URL must be set` |

### 2.1 `shell-command`

**Claim** when a command string is presented as something to run in this repo:
in a fenced code block whose context is instructional, on a `$`-prefixed line,
in inline code following imperative/instructional prose ("run", "use", "via",
"with", or a colon introducing it), or in a table of commands.

The falsifiable content is: the tool exists as a dependency/script and any
referenced script/file/path exists. Each distinct command line is one
candidate. A pipeline or `&&` chain is **one** candidate (one line as
presented), but path arguments within it may additionally be path claims (see
2.2).

**Not a claim:**
- Output shown after a command (the output lines).
- Commands explicitly marked as what **not** to run — negation ("do not run
  X") makes the falsifiable content "X is a thing that exists here", which is
  still asserted → **still a claim** (see E7). But purely hypothetical
  commands ("if you had a Makefile you could run make") are not.
- Generic tool invocations with no repo-specific content (`git status`,
  `cd ..`, `ls`) — falsifiable only against the OS, not the repo. Commands
  invoking a globally-assumed tool with **no repo-specific arguments and no
  requirement that the repo declares the tool** are not claims. `git commit -m
  "msg"` — not a claim. `git commit` after "husky hooks run on commit" — the
  husky part is the claim, not the git part.

### 2.2 `file-path` / `directory`

**Claim** when a repo-relative path is asserted to exist: named in prose ("the
config lives in `apps/web/config.ts`"), used as an argument in a claimed
command, or listed in a structure/table. Trailing-slash or plural/collective
phrasing ("under `src/routes/`") → `directory`; otherwise `file-path`.

**Not a claim:**
- Paths the instructions tell the agent to **create** ("put new migrations in
  `db/migrations/`" asserts the *directory* exists, not the future file).
- Glob patterns (`src/**/*.test.ts`) — the enclosing directory prefix may be a
  `directory` claim if asserted; the glob itself is not.
- Placeholders (`<your-package>/src/index.ts`, `path/to/file`).
- URLs, absolute system paths (`/usr/local/bin`), and paths in other repos.
- Package/module import specifiers (`@scope/pkg`, `react-dom/client`) — these
  are dependency names, not fs paths. (Dependency-existence is real drift but
  is out of Phase 0's six types; label NOT-CLAIM, note as finding if common.)

### 2.3 `package-manager`

**Claim** when a specific PM (npm/yarn/pnpm/bun; pip/poetry/uv; cargo; go;
bundler; etc.) is stated as the repo's manager, including implicitly by being
the PM used in claimed commands. One candidate per file per PM asserted (not
per occurrence). A command like `pnpm install` yields both a `shell-command`
candidate and (once per file) a `package-manager` candidate.

### 2.4 `runtime-version`

**Claim** when a runtime + version constraint is asserted ("Node 20+",
"requires Python 3.11", "toolchain pinned to 1.79"). Runtime named with **no
version** ("this is a Node project") is not falsifiable beyond the manifest's
existence → **not a claim**. Versions of *dependencies* ("we use React 18")
are out of the six types → NOT-CLAIM for Phase 0.

### 2.5 `env-var`

**Claim** when a SCREAMING_SNAKE token is asserted to be read/required/set for
this repo's code or tooling. Verified against `.env.example`, config schemas,
or source grep. **Not:** well-known ambient vars asserted with no repo link
(`HOME`, `PATH`, `CI` in generic prose), or vars the agent is told to invent.

## 3. Confidence table (frozen)

Confidence attaches to the **markdown form** the candidate was found in — it
predicts extraction precision, not checker verdict.

| Form | Confidence |
|---|---|
| Fenced code block tagged `sh`/`bash`/`shell`/`zsh`/`console`, one command per line | **high** |
| `$`-prefixed line in any fenced block | **high** |
| Inline code that parses as a command whose head is a known runner (npm/pnpm/yarn/bun/npx/make/cargo/go/pip/poetry/uv/pytest/tox/gradle/mvn/rake/composer/deno) | **high** |
| Inline code path-shaped token that exists syntactically (contains `/` or a known filename, e.g. `package.json`) with instructional context | **high** |
| Untagged fenced block whose lines parse as commands (unbash) | **medium** |
| Inline code command with non-runner head, introduced by imperative prose | **medium** |
| Path-shaped token in prose (not code-formatted) | **medium** |
| Env-var-shaped token in prose or code | **medium** (high if in a claimed command's `VAR=... cmd` position or an explicit "set X" instruction) |
| Prose-embedded command/path with no code formatting and weak context | **low** — emitted as candidate for measurement, never reported by the tool |

The kill-test's 95% precision target applies to **high** only. Recall (70%)
applies to all true claims vs. tool-reported claims (high+medium).

## 4. Worked edge cases (16)

| # | Input (context) | Label | Reason |
|---|---|---|---|
| E1 | ```` ```bash\npnpm test\n``` ```` under "## Testing" | CLAIM `shell-command` | Tagged fence, instructional context; falsifiable vs manifest scripts. |
| E2 | `npm install -g some-cli` under "Prerequisites" | CLAIM `shell-command` | Global install is still asserted-runnable tooling for this repo; falsifiable (documented dep). Checker may only verify tool is referenced, but assertion is specific. |
| E3 | Fenced block showing `✓ 34 tests passed` after a test command | NOT-CLAIM | Command *output*, asserts nothing to run (C1 fails on the output lines). |
| E4 | "Run `make build` (if we ever add a Makefile)" | NOT-CLAIM | Hypothetical/future — C2 fails. |
| E5 | "Never run `npm install`; this repo uses pnpm" | CLAIM ×2: `shell-command` (npm install, negated) + `package-manager` (pnpm) | Negation still asserts repo state: npm-vs-pnpm is falsifiable via lockfile; both parts specific. |
| E6 | "config is in `src/config/`" | CLAIM `directory` | Trailing slash + locative prose. |
| E7 | "Do not edit `generated/api.ts` by hand" | CLAIM `file-path` | Prohibition presupposes the file exists — falsifiable by stat. |
| E8 | "Add new components under `src/components/`" | CLAIM `directory` | The *directory* is asserted to exist as the destination; the future files are not. |
| E9 | `path/to/your/module.ts` in an example | NOT-CLAIM | Placeholder — C3 fails. |
| E10 | "We use React 18 with hooks" | NOT-CLAIM (Phase 0) | Dependency version, outside the six types. |
| E11 | "Requires Node >= 20 (see `.nvmrc`)" | CLAIM ×2: `runtime-version` (node >=20) + `file-path` (`.nvmrc`) | Both concrete and falsifiable. |
| E12 | "`git checkout -b feat/x` then open a PR" | NOT-CLAIM | Generic git with no repo-specific content — falsifiable only against the OS. |
| E13 | "Set `STRIPE_KEY` in `.env.local` before running the dev server" | CLAIM ×2: `env-var` (STRIPE_KEY) + `file-path` (`.env.local`)* | Named var read by repo code; *`.env.local` is told-to-create in many repos — label `file-path` CLAIM only if phrased as existing ("in the `.env.local` file at the root"); "create a `.env.local`" → NOT-CLAIM for the path. Default for bare "in `.env.local`": CLAIM (presupposes convention file is expected by tooling, verifiable via `.gitignore`/dotenv config). |
| E14 | Table row: \| `pnpm lint` \| Runs Biome \| | CLAIM `shell-command` | Command tables are instructional; inline-code cell with runner head → high. |
| E15 | "the CI badge: `https://github.com/x/y/actions`" | NOT-CLAIM | URL, not a repo path. |
| E16 | Untagged fence containing `DATABASE_URL=postgres://... pnpm db:migrate` | CLAIM ×2: `env-var` (DATABASE_URL, high — VAR=cmd position) + `shell-command` (`pnpm db:migrate`) | Parses as command; env prefix is an explicit requirement assertion. |

## 5. Labeling procedure (Step 4 discipline)

1. Candidates are emitted with tool confidence and verdict **withheld**.
2. The labeler sees: file, line, source text, extracted value, claim type.
3. Label each candidate CLAIM / NOT-CLAIM strictly by §§1–4. When a case is
   genuinely not covered, label with best judgment, mark `rubric-gap: yes`,
   and record it in the report. **Do not edit this rubric.**
4. Separately, scan each DEV/HOLDOUT file top-to-bottom for rubric-claims the
   candidate list missed; record as `missed` rows (these count against recall).
5. Precision (high) = high-claims labeled CLAIM / high-claims emitted.
   Recall = reported claims labeled CLAIM / (all labeled CLAIM incl. missed).
