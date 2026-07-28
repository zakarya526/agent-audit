# Phase 0 corpus — agent instruction files

20 public repositories' agent-instruction files, vendored verbatim for the
Phase 0 precision kill-test and kept as a permanent precision regression
fixture.

- **Selection**: reproducible rule in `scripts/corpus-build/select.mjs`
  (GitHub code search per filename, recorded in `scripts/corpus-build/search-*.tsv`,
  ordered by stars, quota per format, license- and language-constrained
  supplements). Fetched 2026-07-28 at pinned commit SHAs.
- **Manifest**: `manifest.json` — source URL, commit SHA, license, language,
  stars, per-file line counts.
- **Split**: `split.json` — 12 DEV / 8 HOLDOUT, deterministic hash rule,
  recorded before the extractor existed. Known limitation: the single
  `copilot-instructions.md` repo landed in DEV, so HOLDOUT does not cover that
  filename (the *markdown forms* inside it are covered by other files).
- **Licences**: every vendored file comes from a repo with a redistributable
  license (MIT / Apache-2.0 / BSD-3-Clause / GPL-3.0 / AGPL-3.0). Full license
  texts are vendored in `licenses/<owner>__<repo>.txt`. Repos with unknown
  terms (no license, NOASSERTION) were excluded by the selection rule.
  Files are unmodified; source and commit are recorded in the manifest.
  Copyleft-licensed files (GPL/AGPL) are included as unmodified documentation
  excerpts with full license text and attribution; if this corpus is ever
  redistributed in a context where that is unacceptable, drop those repos and
  re-run selection with a stricter filter.

Do not edit files under `files/` — they are measurement fixtures. Re-fetching
must go through the scripts so the manifest stays truthful.
