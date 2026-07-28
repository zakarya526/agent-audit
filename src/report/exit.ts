/**
 * Exit-code contract (amendment A1):
 *   0 — clean pass, or no_instructions (nothing to audit is not an error)
 *   1 — high-tier drift found
 *   2 — RESERVED: verification the user explicitly REQUESTED could not
 *       complete. Unused in 0.1 (there is no --verify yet). It must NEVER
 *       mean "the tool wanted Docker and it was absent" — a default static
 *       run on a machine with no Docker exits 0 or 1, nothing else.
 */
import type { RunStatus } from "../claims/types.js";

export const EXIT_OK = 0;
export const EXIT_DRIFT = 1;
export const EXIT_VERIFICATION_INCOMPLETE = 2;

export function exitCodeFor(status: RunStatus): number {
  switch (status) {
    case "ok":
    case "no_instructions":
      return EXIT_OK;
    case "drift":
      return EXIT_DRIFT;
  }
}
