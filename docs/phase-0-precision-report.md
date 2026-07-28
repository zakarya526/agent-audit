# Phase 0 precision report — instruction-drift claim extraction

Date: 2026-07-28. Extractor commit under test: `40b19ed` (rules frozen before
HOLDOUT was scored; nothing was changed after seeing HOLDOUT numbers).

## Verdict

**Precision gate: PASS. Recall gate: FAIL by 2.8 points. Recommendation:
conditional GO — proceed to the Docker executor spike, with the recall gap
carried as a named Phase 1 work item measured against a fresh holdout.**

- High-confidence precision on HOLDOUT: **100.0% (25/25)** — above the ≥95%
  bar, but the sample is small: the 95% Wilson lower bound on 25/25 is
  **86.7%**, so this measurement cannot actually certify ≥95%. What it does
  show: zero high-confidence false positives in 8 unseen repos.
- Recall on HOLDOUT: **67.2% (80/119)** — below the ≥70% bar.
- Reported (high+medium) precision on HOLDOUT: 76.9% (80/104).

The go/no-go bands in the brief key on precision (≥95 GO / 90–95 CONDITIONAL /
<90 NO-GO); by that letter this is a GO. The assumption under test, however,
also required ≥70% recall, and 67.2% misses it. Both facts are reported; the
call is that the failure modes behind the recall miss are mechanical and
enumerable (below), not evidence that deterministic extraction is unworkable —
which is the thing this phase existed to kill.

Per the method rules the extractor was **not** touched after HOLDOUT was
scored. The recall fixes listed at the end are proposals; adopting them
requires re-measuring against a **new** holdout, because this one is spent.

## Method actually followed

1. Rubric frozen and committed before any extractor code (`docs/labeling-rubric.md`, commit `1607998`).
2. Corpus: 20 public repos, selected by a recorded, reproducible rule
   (GitHub code search per filename → stars-desc → per-format quotas →
   license filter → documented deterministic supplements for "mostly Node/TS"
   and "≥3 non-Node"). Vendored at pinned SHAs with licences
   (`test/corpus/manifest.json`). Split 12 DEV / 8 HOLDOUT by a hash rule,
   recorded before the extractor existed (`test/corpus/split.json`).
3. Minimal extractor (`src/claims/`): remark-parse + remark-frontmatter, own
   mdast walk, `unbash@4.0.4` (exact pin per A6) for shell syntax, typed
   rules; static checker resolving claims against repo state, with
   `no_instructions` as a first-class run status (A4).
4. DEV blind-labeled: 358 candidates emitted with confidence/verdict/form
   withheld, labeled per the frozen rubric, plus a manual scan for missed
   claims. After tuning re-emitted candidates were also blind-labeled (final
   DEV: 412 candidates, 36 residual missed rows, gold = 257).
5. Tuned on DEV only. HOLDOUT never inspected during tuning.
6. HOLDOUT emitted, blind-labeled (142 candidates + 39 missed rows, gold =
   119), scored **once**. Numbers below are that single run.

### Deviations and caveats — read these before trusting the numbers

- **The stack spec document was not available.** `agent-audit-stack-recommendation.md`
  was referenced by the brief but not present on this machine. The §4 D3
  claim rules and confidence table were reconstructed inside the frozen
  rubric. If the real §4 D3 differs, the rubric (not the spec) is what was
  measured.
- **Single labeler, and the labeler is the same agent that wrote the
  extractor.** Blind emission (confidence withheld) and the frozen rubric are
  the only guards. A second independent labeler would materially strengthen
  the precision claim; inter-annotator agreement is unmeasured.
- **Confidence-policy divergence from the rubric's §3 table.** The frozen
  rubric allowed `high` for inline-code paths. DEV showed that is untenable
  (branch names, GitHub Action refs, repo slugs, CI-output dirs); the tuned
  extractor never assigns `high` to path claims. The rubric text was left
  frozen; this divergence is a finding, not an edit.
- **High-confidence tier is narrow.** 25 of 104 reported HOLDOUT claims are
  high. The 95% gate is honored by keeping the tier conservative — that is a
  real product tradeoff (see go/no-go interpretation), not a trick: the
  CONDITIONAL band in the brief anticipated exactly this shape
  ("fenced-blocks-and-$-lines only in v1").
- **`fenced-dollar` form is unmeasured** — zero `$`-prefixed lines in all 20
  repos. Its high-confidence status rests on DEV/HOLDOUT evidence for tagged
  fences only.
- **Dedup:** candidates are deduped per (file, type, value); labels attach to
  the deduped unit. Distinct assertions of the same value in one file are
  measured once (noted where it mattered, e.g. `requirements.txt` in
  ocmonitor).
- Corpus limitation: the only `copilot-instructions.md` repo landed in DEV by
  the hash rule, so HOLDOUT does not cover that filename. The markdown forms
  inside it are covered by other HOLDOUT files.

## Numbers

|  | DEV (tuned on) | HOLDOUT (measured once) |
|---|---|---|
| Candidates emitted | 412 | 142 |
| Gold claims (labeled + missed) | 257 | 119 |
| **Precision, high-confidence** | 100.0% (71/71) | **100.0% (25/25)** |
| Precision, reported (high+med) | 64.9% (211/325) | 76.9% (80/104) |
| **Recall (reported / gold)** | 82.1% (211/257) | **67.2% (80/119)** |

DEV numbers are tuned-on and reported only for context; HOLDOUT is the result.

### Per markdown form (reported candidates; high tier broken out)

| Form | DEV reported P | DEV P(high) | HOLDOUT reported P | HOLDOUT P(high) |
|---|---|---|---|---|
| fenced + tagged | 100.0% (59/59) | 100.0% (55) | 100.0% (11/11) | 100.0% (9) |
| `$`-prefixed | n/a (0) | n/a | n/a (0) | **unmeasured** |
| unlabelled block | 63.9% (36) | n/a (0 high) | n/a (0 reported) | n/a |
| inline code | 69.2% (159) | 100.0% (15) | 83.3% (78) | 100.0% (15) |
| path-shaped token | 25.7% (70) | n/a (0 high) | 21.4% (14) | n/a |
| prose-embedded | 100.0% (1) | 100.0% (1) | 100.0% (1) | 100.0% (1) |

Notes: unlabelled blocks in HOLDOUT produced 30 candidates from one
4-space-indented Chinese-language file (markdown parses the whole file as an
indented code block); all were correctly kept at `low`/unreported, which is
why the reported column is empty rather than catastrophic. Path-shaped prose
tokens are ~75–80% noise in both splits — they carry the slash-word-pair FP
class and should not ship on by default.

### Per claim type (HOLDOUT)

| Type | Candidates | P(all) | P(high) | Recall | Missed (gold) |
|---|---|---|---|---|---|
| shell-command | 58 | 43.1% | 100.0% | 59.5% | 17 |
| file-path | 51 | 52.9% | n/a | 65.9% | 14 |
| directory | 28 | 85.7% | n/a | 75.0% | 8 |
| package-manager | 4 | 100.0% | 100.0% | 100.0% | 0 |
| runtime-version | 0 | n/a | n/a | n/a | 0 |
| env-var | 1 | 0.0% | n/a | n/a | 0 |

(P(all) includes deliberately-emitted low/unreported candidates, so it reads
worse than what the tool ships. env-var n=1 was `SCREAMING_SNAKE_CASE`, a
naming-convention token — a real medium FP.)

### Where the recall went (HOLDOUT, 39 missed gold claims)

1. **`build/sbt`-style slash heads — 15 claims in one repo (graphframes).**
   `VALID_HEAD_RE` rejects any command head containing `/`, so every
   `build/sbt …` command (and the `build/sbt` file itself) vanished. Single
   biggest loss; mechanical fix (allow repo-relative script heads).
2. **CJK-adjacent tokens — 12 claims (FeHelper `fh.mdc`).** Paths embedded in
   Chinese prose with no code formatting (`apps/background/statistics.js中的实现`)
   fail the ASCII-word token regex. Needs Unicode-aware token boundary
   handling.
3. **Based-path basenames — 5 claims** (`GraphFrame.scala` with the base
   stated a line earlier, `comparisons.md`, etc.). Requires sentence-level
   base resolution, which is genuinely hard deterministically; the rubric
   itself has a gap here (see findings).
4. **Prose-embedded commands — 2 claims** (`pnpm bun test` after "Always
   use…"; `pnpm build:core` overcaptured with trailing prose).
5. **Leading-slash repo paths — 2 claims** (`/python/`,
   `/packages/bubble-shared-schemas` — the rubric excludes absolute paths,
   these are repo-root-relative by author intent).

### Ten worst false positives (verbatim, all `medium`; HOLDOUT had zero high FPs)

| # | Emitted claim | Source line (verbatim) |
|---|---|---|
| 1 | env-var `SCREAMING_SNAKE_CASE` | `- \`SCREAMING_SNAKE_CASE\` for constants` — proton-drive-sync AGENTS.md:87 |
| 2 | shell-command `import { foo } from './bar.js'` | `- Example: \`import { foo } from './bar.js'\`` — proton-drive-sync AGENTS.md:49 |
| 3 | shell-command `as const` | `- Use \`as const\` for enum-like objects` — proton-drive-sync AGENTS.md:69 |
| 4 | file-path `app/server/dashboard/deployment` | `- Do not reintroduce app/server/dashboard/deployment code unless explicitly requested.` — layrr CLAUDE.md:43 |
| 5 | directory `Bun/TypeScript` | `Built with Bun/TypeScript, it uses Node's fs.watch…` — proton-drive-sync AGENTS.md:7 |
| 6 | file-path `src/dst` | `…required schema (id column for vertices, src/dst for edges)` — graphframes AGENTS.md:96 |
| 7 | file-path `patch/minor/major` | `…the version the bump will produce — patch/minor/major of the current \`package.json\` version` — react-data-table-component CLAUDE.md:135 |
| 8 | file-path `.tsx` | `…wrapping a \`.tsx\` island in \`apps/docs/src/components/demos/\`` — react-data-table-component CLAUDE.md:40 |
| 9 | file-path `../ThemedDataTable` | `- Import \`DataTable\` from \`../ThemedDataTable\` (not directly from the library)…` — react-data-table-component CLAUDE.md:46 |
| 10 | file-path `index.ts` | `- Use \`index.ts\` barrel files to re-export from directories` — proton-drive-sync AGENTS.md:98 |

Classes: naming-convention tokens read as env vars (1), code examples read as
commands (2–3), slash word chains read as paths (4–7), bare-extension and
relative-import tokens read as paths (8–9), generic filename patterns (10).
All are path/inline noise in the medium tier — none crossed into high.

## Rubric findings (rubric left frozen; these are recorded, not patched)

1. **Ambiguous path bases are the largest unresolved definitional problem.**
   Files routinely name paths relative to a base stated elsewhere (a `cd` in
   the same fence, a "code lives in X" note, a tree root, a parent list
   item). The rubric never says whether `services/report_generator.py` in a
   doc that declares a nested base is a claim at its written value. Labeling
   convention adopted mid-stream (recorded in labels as `rubricGap`): value
   as-written when no base is stated in context, resolved value when one is;
   candidates emitted at the wrong base count as FPs *and* the resolved claim
   counts as missed. This double-charges the tool; a future rubric revision
   should define base resolution explicitly.
2. **The §3 confidence table was wrong about inline paths** (see deviations).
3. **Prohibitions and presuppositions (E7) labeled cleanly** — no observed
   disagreement.
4. **Aspirational documents exist in the wild** (warper's
   copilot-instructions.md is a "build this product" prompt; one DEV file had
   a future-plans paragraph). C2 handles them at labeling time, but no
   deterministic rule can detect them at extraction time; they land entirely
   on the medium tier as noise.
5. Two DEV files' JSON/tree examples showed the rubric needs an explicit
   "example content" clause; C2 was stretched to cover it.

## Go/no-go interpretation

The kill assumption was: *falsifiable claims can be extracted at ≥95%
precision (high-confidence) with ≥70% recall, deterministic rules, no LLM.*

- Precision: **not killed.** 0 high FPs on unseen repos, and the tier's
  composition (tagged-fence commands, runner-head inline commands, VAR=
  assignments, runtime versions, PM prose) has an articulable reason to stay
  clean. The honest statistical statement is "≥86.7% with 95% confidence,
  point estimate 100%" — the corpus needs to roughly triple its high-tier
  claim count before "≥95%" is a certified number rather than a plausible one.
- Recall: **missed at 67.2% vs 70%**, with 27 of 39 misses in two mechanical
  classes (slash-heads, CJK adjacency) that have obvious deterministic fixes.
- The product shape this implies matches the brief's CONDITIONAL branch:
  **high tier on by default; path-token and inline-path claims behind a flag
  or clearly tiered in output** (they run 21–26% precision as a form and are
  the entire FP surface).

**Recommendation: GO to the Docker executor spike** (A3 order), with these
conditions attached to Phase 1:

1. Fix slash-head commands and CJK token boundaries; add prose-command verbs
   (`use`) and bounded capture; allow leading-slash repo paths.
2. Build a second, disjoint holdout (≥10 repos, must include
   copilot-instructions.md and at least one `$`-prefixed-style README-ish
   file) and re-measure both gates. This holdout is spent.
3. Get a second labeler for at least the high tier of the new holdout.
4. Ship path claims as a separate, visibly-lower tier (or opt-in flag) until
   their precision is fixed — a drift checker that cries wolf on
   `Bun/TypeScript` is the "worse than nothing" outcome A3 warns about.

## What I would change next time

- Define base-resolution in the rubric from day one; it drove most labeling
  ambiguity and both the FP and FN sides of the path numbers.
- Impose a per-repo candidate cap in corpus selection: one AI-generated CI
  documentation file (imageflow ci.mdc, 86 candidates) dominated DEV labeling
  effort for one repo's worth of signal.
- Emit `low` candidates with a *reason code* from the start; joining labeler
  notes to rule branches by hand was avoidable work.
- The high-tier-only gate makes 95% achievable by shrinking the tier. A
  future gate should also fix a minimum high-tier share of gold claims
  (e.g. high tier must carry ≥40% of recall) so precision can't be bought
  with abstention.

## Regression fixture

The labeled corpus is wired as a permanent test (`test/precision.test.ts`):
any extractor change that emits an unlabeled candidate, drops P(high) below
95%, or drops recall below the measured floor (DEV 80%, HOLDOUT 65%) fails
CI. The A5 timing fixture (`test/perf.test.ts`) fails CI if the p50 static
audit of a generated 200-package pnpm workspace exceeds 3s (measured p50:
~4ms). Checker behaviour incl. the A4 `no_instructions` status is covered in
`test/checker.test.ts`.
