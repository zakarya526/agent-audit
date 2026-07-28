/**
 * Targeted extraction fixtures for the Phase 1 recall fixes. These validate
 * the two bug classes the spent HOLDOUT cannot be reused for:
 *  - bug 1: slash-containing command heads (build/sbt, ./scripts/deploy.sh)
 *  - bug 2: CJK-adjacent path tokens
 * plus guards proving prose does not leak into the command path.
 */
import { describe, expect, it } from "vitest";
import { extractFromMarkdown } from "../src/claims/extract.js";

function extract(md: string) {
  return extractFromMarkdown("TEST.md", md);
}

describe("bug 1: slash-containing command heads", () => {
  it("extracts repo-relative script heads from tagged fences at high confidence", () => {
    const md = [
      "```bash",
      "./gradlew build",
      "build/sbt test",
      "bin/rails db:migrate",
      "./scripts/deploy.sh",
      "```",
    ].join("\n");
    const cmds = extract(md).filter((c) => c.type === "shell-command");
    const values = cmds.map((c) => c.value);
    expect(values).toContain("./gradlew build");
    expect(values).toContain("build/sbt test");
    expect(values).toContain("bin/rails db:migrate");
    expect(values).toContain("./scripts/deploy.sh");
    for (const c of cmds) {
      expect(c.confidence).toBe("high"); // tagged fence commands are tier-1
      expect(c.reported).toBe(true);
    }
  });

  it("extracts inline slashed-head commands with instructional context (medium, not high)", () => {
    const md = "Build the project: `build/sbt compile`";
    const cmds = extract(md).filter((c) => c.type === "shell-command");
    expect(cmds.map((c) => c.value)).toContain("build/sbt compile");
    expect(cmds[0]?.confidence).toBe("medium");
  });

  it("does not parse prose word chains as commands", () => {
    const md = [
      "Add/remove/re-describe its entry in the same change.",
      "Use `Add/remove packages` carefully.",
      "This is and/or maybe a sentence with words.",
    ].join("\n\n");
    const cmds = extract(md).filter((c) => c.type === "shell-command");
    expect(cmds).toEqual([]);
  });

  it("rejects slashed heads with 3+ bare segments or capitalized segments", () => {
    const md = ["```bash", "Some/Weird/Chain arg", "Whatever/thing run", "```"].join("\n");
    const reported = extract(md).filter((c) => c.type === "shell-command" && c.reported);
    expect(reported).toEqual([]);
  });
});

describe("bug 2: CJK-adjacent path tokens", () => {
  it("splits paths out of CJK prose", () => {
    const md =
      "数据统计分析的维度，都要参考apps/background/statistics.js中的实现，以及在background.js中调用。";
    const paths = extract(md)
      .filter((c) => c.type === "file-path")
      .map((c) => c.value);
    expect(paths).toContain("apps/background/statistics.js");
  });

  it("treats fullwidth punctuation as a boundary", () => {
    const md = "MongoDB的连接字符串在server/config.js中配置（参考README.md文件）。";
    const paths = extract(md)
      .filter((c) => c.type === "file-path")
      .map((c) => c.value);
    expect(paths).toContain("server/config.js");
    expect(paths).toContain("README.md");
  });

  it("never emits values containing CJK characters", () => {
    const md = "参考apps/background/statistics.js中的实现。目录是apps/下的独立目录。";
    for (const c of extract(md)) {
      expect(c.value).not.toMatch(/[⺀-鿿぀-ヿ가-힯＀-￯]/u);
    }
  });
});
