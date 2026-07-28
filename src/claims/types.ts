/** Claim types under test in Phase 0 (rubric §2). */
export type ClaimType =
  | "shell-command"
  | "file-path"
  | "directory"
  | "package-manager"
  | "runtime-version"
  | "env-var";

/**
 * Markdown form the candidate was found in (rubric §3). Confidence attaches
 * to form, and the precision report breaks out per form.
 */
export type MarkdownForm =
  | "fenced-tagged" // ```bash etc.
  | "fenced-dollar" // $-prefixed line in any fence
  | "fenced-untagged" // untagged/other-tagged fence, line parses as command
  | "inline-code"
  | "path-token" // path-shaped token (inline code or prose)
  | "prose"; // prose-embedded, no code formatting

export type Confidence = "high" | "medium" | "low";

/** A candidate emitted by the extractor, before/with rule judgment. */
export interface Candidate {
  /** Stable id for joining blind labels back to tool output. */
  id: string;
  file: string;
  /** 1-indexed source line. */
  line: number;
  type: ClaimType;
  /** Normalized claim value (command string, repo-relative path, PM name, …). */
  value: string;
  /** Verbatim source line for the labeler. */
  sourceText: string;
  form: MarkdownForm;
  confidence: Confidence;
  /** True when the tool would report this as a claim (high/medium only). */
  reported: boolean;
}

/** Result of resolving one claim against real repo state. */
export type ClaimVerdict = "verified" | "failed" | "unknown";

export interface CheckedClaim extends Candidate {
  verdict: ClaimVerdict;
  /** Human-readable evidence, e.g. which manifest/script satisfied it. */
  evidence: string;
}

/**
 * Run-level status. `no_instructions` is first-class (amendment A4): a repo
 * with zero instruction files must not report as a clean pass.
 */
export type RunStatus = "ok" | "drift" | "no_instructions";

export interface RunResult {
  status: RunStatus;
  files: string[];
  claims: CheckedClaim[];
  /** Claims silenced by inline agent-audit-ignore comments or config rules. */
  suppressed: number;
}
