/**
 * Deterministic vocabulary/rules backing the extractor. These mirror the
 * FROZEN rubric (docs/labeling-rubric.md §§2–3). Tuning happens here (Step 5,
 * DEV split only) — the rubric itself never changes.
 */

/** Rubric §3: runner heads that make an inline-code command high-confidence. */
export const RUNNER_HEADS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "make",
  "cargo",
  "go",
  "pip",
  "pip3",
  "poetry",
  "uv",
  "pytest",
  "tox",
  "gradle",
  "mvn",
  "rake",
  "composer",
  "deno",
]);

/** Heads that assert a package manager when used in a claimed command (rubric §2.3). */
export const PM_HEADS: Record<string, string> = {
  npm: "npm",
  pnpm: "pnpm",
  yarn: "yarn",
  bun: "bun",
  pip: "pip",
  pip3: "pip",
  poetry: "poetry",
  uv: "uv",
  composer: "composer",
  bundle: "bundler",
};

/**
 * Generic heads: falsifiable only against the OS, not the repo (rubric §2.1,
 * E12). A command line whose every command is generic is not reported.
 * Path arguments inside them still yield path candidates.
 */
export const GENERIC_HEADS = new Set([
  "git",
  "cd",
  "ls",
  "echo",
  "pwd",
  "exit",
  "source",
  "cat",
  "cp",
  "mv",
  "mkdir",
  "touch",
  "rm",
  "chmod",
  "export",
  "set",
  "brew",
  "apt",
  "apt-get",
  "curl",
  "wget",
  "sudo",
  "open",
  "code",
  "which",
  "man",
  "grep",
  "find",
]);

/** Fence languages treated as shell context. */
export const SHELL_LANGS = new Set(["sh", "bash", "shell", "zsh", "console", "terminal", ""]);

/** Fence languages that are definitely NOT shell (skip for command candidates). */
export const NON_SHELL_LANGS = new Set([
  "js",
  "javascript",
  "ts",
  "typescript",
  "tsx",
  "jsx",
  "json",
  "jsonc",
  "yaml",
  "yml",
  "toml",
  "python",
  "py",
  "go",
  "rust",
  "rs",
  "java",
  "kotlin",
  "swift",
  "ruby",
  "rb",
  "php",
  "c",
  "cpp",
  "csharp",
  "cs",
  "fsharp",
  "fs",
  "scala",
  "html",
  "css",
  "scss",
  "md",
  "markdown",
  "diff",
  "text",
  "txt",
  "sql",
  "graphql",
  "xml",
  "ini",
  "properties",
  "dockerfile",
  "makefile",
  "mermaid",
  "env",
  "gitignore",
  "http",
  "output",
  "plaintext",
]);

/** Well-known filenames that are path-shaped even without a slash. */
export const KNOWN_FILENAMES = new Set([
  "package.json",
  "tsconfig.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Makefile",
  "makefile",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yaml",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "requirements.txt",
  "setup.py",
  "Gemfile",
  "Gemfile.lock",
  "Rakefile",
  "composer.json",
  "composer.lock",
  "build.gradle",
  "settings.gradle",
  "pom.xml",
  ".nvmrc",
  ".node-version",
  ".python-version",
  ".tool-versions",
  ".env.example",
  ".env.sample",
  ".env.local",
  ".env",
  ".gitignore",
  ".editorconfig",
  "biome.json",
  "biome.jsonc",
  ".eslintrc",
  ".eslintrc.js",
  ".eslintrc.json",
  ".prettierrc",
  "vitest.config.ts",
  "jest.config.js",
  "vite.config.ts",
  "next.config.js",
  "CLAUDE.md",
  "AGENTS.md",
  "README.md",
  "CONTRIBUTING.md",
]);

/** Env-var-shaped tokens that are ambient/acronyms, never repo claims (rubric §2.5). */
export const ENV_DENYLIST = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TERM",
  "PWD",
  "EDITOR",
  "LANG",
  "CI",
  "TZ",
  "API",
  "URL",
  "URI",
  "HTTP",
  "HTTPS",
  "JSON",
  "YAML",
  "TOML",
  "HTML",
  "CSS",
  "XML",
  "README",
  "TODO",
  "NOTE",
  "WARNING",
  "IMPORTANT",
  "FIXME",
  "OK",
  "CLI",
  "SDK",
  "IDE",
  "OS",
  "UI",
  "UX",
  "DB",
  "SQL",
  "AST",
  "LLM",
  "AI",
  "MCP",
  "JWT",
  "CORS",
  "CRUD",
  "REST",
  "GRPC",
  "RPC",
  "TCP",
  "UDP",
  "IP",
  "DNS",
  "TLS",
  "SSL",
  "SSH",
  "GPU",
  "CPU",
  "RAM",
  "ENV",
  "ID",
  "UUID",
  "GUID",
  "PR",
  "CI/CD",
  "E2E",
  "SPA",
  "SSR",
  "CSR",
  "SEO",
  "DOM",
  "JSX",
  "TSX",
  "NPM",
  "ORM",
  "CDN",
  "AWS",
  "GCP",
  "DO",
  "NOT",
  "MUST",
  "NEVER",
  "ALWAYS",
  "ONLY",
  "ALL",
  "NEW",
  "USE",
  "AND",
  "OR",
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
  "MIT",
  "BSD",
  "GPL",
]);

/** Placeholder detection (rubric E9): candidate values containing these are dropped. */
export function isPlaceholder(token: string): boolean {
  return (
    /[<>{}*]/.test(token) ||
    /(?:^|\/)(?:path|dir)\/to(?:\/|$)/i.test(token) ||
    /\byour[-_]/i.test(token) ||
    /\bfoo\b|\bbar\b|\bbaz\b/i.test(token) ||
    /^file\.\w+$/i.test(token) ||
    token.includes("$") ||
    token.includes("...")
  );
}

/**
 * Looser placeholder rule for COMMAND values (DEV tuning): globs (`*.go`) and
 * `<bump>`-style arg placeholders are legal in real, runnable instructions —
 * only kill clearly-templated commands.
 */
export function isCommandPlaceholder(line: string): boolean {
  return /\{[a-z_]+\}|\bX\.Y\.Z\b|(?:^|\s)(?:path|dir)\/to\//i.test(line);
}

/**
 * Branch-name prefixes (DEV tuning: alibaba/hooks git.mdc): a two-segment,
 * extension-less, slash-less token starting with one of these is a git branch
 * pattern, not a path.
 */
export const BRANCH_PREFIXES = new Set([
  "feat",
  "fix",
  "docs",
  "refactor",
  "style",
  "perf",
  "chore",
  "deps",
  "feature",
  "bugfix",
  "hotfix",
  "release",
  "ci",
  "build",
  "test",
]);

/**
 * Path segments that mark build/CI output, not repo state (rubric C2; DEV
 * tuning: imageflow ci.mdc `artifacts/…`, `target/…`, Lurnby `app/static/dist`).
 */
export const OUTPUT_SEGMENTS = new Set([
  "target",
  "artifacts",
  "dist",
  "out",
  "node_modules",
  "coverage",
  "tmp",
  "temp",
  "venv",
  ".venv",
  "__pycache__",
  ".cache",
  ".next",
  "build-output",
]);

/** File extensions that make a bare basename path-shaped (DEV tuning). */
export const BASENAME_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonc|yaml|yml|toml|md|mdx|py|go|rs|rb|php|java|kt|kts|swift|cs|fs|fsproj|csproj|sln|css|scss|sh|bash|zsh|ps1|cmd|bat|sql|graphql|proto|h|hpp|c|cpp|txt|cfg|ini|lock|xml|gradle|env)$/i;

/** Prose tokens with a slash that are not paths ("and/or", "TCP/IP", "I/O"). */
export const SLASH_WORD_DENYLIST = new Set([
  "and/or",
  "i/o",
  "tcp/ip",
  "a/b",
  "24/7",
  "w/o",
  "either/or",
  "he/him",
  "she/her",
  "they/them",
  "yes/no",
  "on/off",
  "true/false",
  "input/output",
  "read/write",
  "ci/cd",
  "pass/fail",
  "client/server",
  "key/value",
  "request/response",
  "utc/gmt",
]);

export function isUrlish(token: string): boolean {
  return (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(token) || token.startsWith("www.") || token.includes("://")
  );
}

/** Runtime-version claim pattern (rubric §2.4). */
export const RUNTIME_RE =
  /\b(node(?:\.js)?|python|ruby|rust|java|jvm|php|deno|bun|go(?:lang)?)\s*(?:version\s*)?(>=|<=|>|<|~|\^)?\s*v?(\d+(?:\.\d+){0,2})\s*(\+|(?:\s*or\s+(?:later|higher|newer|above))|(?:\s*and\s+(?:later|higher|newer|above)))?/i;

/** Explicit package-manager assertion in prose (rubric §2.3). */
export const PM_PROSE_RE =
  /\b(?:use|uses|using|requires|managed\s+(?:with|by)|install\s+with|via)\s+(npm|pnpm|yarn|bun|poetry|uv|pip|composer|bundler)\b|\bpackage\s+manager\s*(?:is|:)\s*(npm|pnpm|yarn|bun|poetry|uv|pip|composer|bundler)\b/i;
