/**
 * Permanent precision regression fixture (Phase 0 deliverable 5).
 *
 * Recomputes extraction metrics from the vendored corpus + committed blind
 * labels on every run. Fails when:
 *  - the extractor emits a candidate that has no label (forces re-labeling
 *    against docs/labeling-rubric.md before any rule change lands), or
 *  - high-confidence precision drops below the 95% product gate, or
 *  - recall drops below the Phase 0 measured floor (regression ratchet).
 *
 * Phase 0 measured (2026-07-28): DEV P(high)=100% R=82.1%; HOLDOUT (measured
 * once) P(high)=100% (25/25) R=67.2%. The recall floors below are set just
 * under the measured values — they stop rot, they are not targets.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractFromMarkdown } from "../src/claims/extract.js";

interface LabelRow {
  id: string;
  label: "claim" | "not-claim";
}
interface MissedRow {
  file: string;
  type: string;
  value: string;
}
interface ManifestFile {
  sourcePath: string;
  local: string;
}
interface ManifestRepo {
  repo: string;
  files: ManifestFile[];
}

const corpusDir = join(__dirname, "corpus");
const labelsDir = join(__dirname, "labels");
const manifest = JSON.parse(readFileSync(join(corpusDir, "manifest.json"), "utf8"));
const split = JSON.parse(readFileSync(join(corpusDir, "split.json"), "utf8"));

function metrics(splitName: "dev" | "holdout") {
  const labels = new Map<string, LabelRow>(
    readFileSync(join(labelsDir, `labels-${splitName}.jsonl`), "utf8")
      .trim()
      .split("\n")
      .map((l) => {
        const o = JSON.parse(l) as LabelRow;
        return [o.id, o];
      }),
  );
  const missed: MissedRow[] = readFileSync(join(labelsDir, `missed-${splitName}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const repos: string[] = split[splitName];
  const unlabeled: string[] = [];
  let high = 0;
  let highTP = 0;
  let reported = 0;
  let reportedTP = 0;
  let claimCount = 0;
  for (const repoEntry of (manifest.repos as ManifestRepo[]).filter((r) =>
    repos.includes(r.repo),
  )) {
    for (const f of repoEntry.files) {
      const source = readFileSync(join(corpusDir, "files", f.local), "utf8");
      const fileId = `${repoEntry.repo}:${f.sourcePath}`;
      for (const c of extractFromMarkdown(fileId, source, {
        repoName: repoEntry.repo.split("/")[1],
      })) {
        const label = labels.get(c.id);
        if (!label) {
          unlabeled.push(`${c.id} ${fileId} [${c.type}] ${c.value}`);
          continue;
        }
        const isClaim = label.label === "claim";
        if (isClaim) claimCount++;
        if (c.confidence === "high") {
          high++;
          if (isClaim) highTP++;
        }
        if (c.reported) {
          reported++;
          if (isClaim) reportedTP++;
        }
      }
    }
  }
  const gold = claimCount + missed.length;
  return { unlabeled, high, highTP, reported, reportedTP, gold };
}

describe("precision regression (labeled corpus)", () => {
  for (const splitName of ["dev", "holdout"] as const) {
    describe(splitName, () => {
      const m = metrics(splitName);

      it("has a rubric label for every emitted candidate", () => {
        expect(m.unlabeled, "new candidates need blind labels per docs/labeling-rubric.md").toEqual(
          [],
        );
      });

      it("keeps high-confidence precision at or above the 95% gate", () => {
        expect(m.high).toBeGreaterThan(0);
        expect(m.highTP / m.high).toBeGreaterThanOrEqual(0.95);
      });

      it("does not regress recall below the Phase 0 floor", () => {
        const floor = splitName === "dev" ? 0.8 : 0.65;
        expect(m.reportedTP / m.gold).toBeGreaterThanOrEqual(floor);
      });
    });
  }
});
