import { matchesAny } from "./glob.js";

const TEST_GLOBS = [
  "**/__tests__/**",
  "**/test/**",
  "**/tests/**",
  "**/spec/**",
  "**/e2e/**",
  "*.test.*",
  "*.spec.*",
  "*_test.go",
  "test_*.py",
  "*_test.py",
  "*Test.java",
  "*Tests.java",
  "*Test.kt",
  "*Tests.kt",
  "*Tests.swift",
  "*Test.swift",
  "*_spec.rb",
  "*_test.rb",
  "*Test.php",
  "*Tests.cs",
];

const CODE_EXT =
  /\.(?:[cm]?[jt]sx?|py|go|rb|java|kt|kts|swift|rs|php|cs|scala|dart|c|cc|cpp|h|hpp|m|mm|vue|svelte|ex|exs)$/i;

/** Files that decide how code is built, linted, tested or checked in CI. */
export const GUARD_CONFIG_GLOBS = [
  ".github/workflows/**",
  ".gitlab-ci.yml",
  ".circleci/**",
  "azure-pipelines.yml",
  "Jenkinsfile",
  "tsconfig*.json",
  ".eslintrc*",
  "eslint.config.*",
  "biome.json",
  "biome.jsonc",
  ".prettierrc*",
  "jest.config.*",
  "vitest.config.*",
  "vitest.workspace.*",
  "playwright.config.*",
  "karma.conf.*",
  ".mocharc*",
  "pytest.ini",
  "tox.ini",
  "setup.cfg",
  ".coveragerc",
  "codecov.yml",
  ".codecov.yml",
  ".golangci.*",
  ".swiftlint.yml",
  "detekt.yml",
  ".rubocop.yml",
  "phpunit.xml*",
  ".pre-commit-config.yaml",
  ".husky/**",
  "lefthook.yml",
];

export const DEFAULT_IGNORE = [
  "node_modules/**",
  "**/node_modules/**",
  "dist/**",
  "build/**",
  "vendor/**",
  "**/*.min.js",
  "**/*.map",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "Cargo.lock",
  "poetry.lock",
  "go.sum",
  "Gemfile.lock",
  "composer.lock",
];

export function isTestFile(path: string): boolean {
  return matchesAny(path, TEST_GLOBS);
}

export function isCodeFile(path: string): boolean {
  return CODE_EXT.test(path);
}

export function isTypeScript(path: string): boolean {
  return /\.[cm]?tsx?$/i.test(path);
}

export function isPython(path: string): boolean {
  return /\.py$/i.test(path);
}
