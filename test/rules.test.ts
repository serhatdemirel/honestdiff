import { describe, expect, it } from "vitest";
import { addedFile, parseUnifiedDiff } from "../src/diff.js";
import { defaultConfig } from "../src/config.js";
import { runRules } from "../src/engine.js";
import { globToRegExp } from "../src/glob.js";
import type { Config, FileChange } from "../src/types.js";

/** Build a modified-file change from removed and added lines. */
function modified(path: string, removed: string[], added: string[]): FileChange {
  const diff = [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${removed.length} +1,${added.length} @@`,
    ...removed.map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
  ].join("\n");
  return parseUnifiedDiff(diff)[0]!;
}

const run = (files: FileChange[], cfg: Partial<Config> = {}) => runRules(files, { ...defaultConfig(), ...cfg });
const rules = (files: FileChange[], cfg?: Partial<Config>) => run(files, cfg).findings.map((f) => f.rule);

describe("parseUnifiedDiff", () => {
  it("reads status, paths and line numbers", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/src/a.ts b/src/a.ts",
        "index 1..2 100644",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -10,3 +10,3 @@ function x() {",
        " keep",
        "-old",
        "+new",
        " keep",
        "diff --git a/old.test.ts b/old.test.ts",
        "deleted file mode 100644",
        "--- a/old.test.ts",
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-gone",
        "diff --git a/x.ts b/y.ts",
        "similarity index 100%",
        "rename from x.ts",
        "rename to y.ts",
        "diff --git a/img.png b/img.png",
        "Binary files a/img.png and b/img.png differ",
      ].join("\n"),
    );
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ["src/a.ts", "modified"],
      ["old.test.ts", "deleted"],
      ["y.ts", "renamed"],
      ["img.png", "modified"],
    ]);
    expect(files[0]!.hunks[0]!.lines).toContainEqual({ kind: "+", text: "new", newLine: 11 });
    expect(files[0]!.hunks[0]!.lines).toContainEqual({ kind: "-", text: "old", oldLine: 11 });
    expect(files[2]!.oldPath).toBe("x.ts");
    expect(files[3]!.binary).toBe(true);
  });
});

describe("globs", () => {
  it("matches like .gitignore", () => {
    expect(globToRegExp("*.test.*").test("src/deep/a.test.ts")).toBe(true);
    expect(globToRegExp("src/**").test("src/a/b.ts")).toBe(true);
    expect(globToRegExp("src/**").test("lib/a.ts")).toBe(false);
    expect(globToRegExp("src/*.ts").test("src/a/b.ts")).toBe(false);
    expect(globToRegExp("**/tsconfig*.json").test("tsconfig.build.json")).toBe(true);
    expect(globToRegExp("src/{api,db}/**").test("src/db/x.ts")).toBe(true);
  });
});

describe("test rules", () => {
  it("flags a deleted test file but not a deleted source file", () => {
    const del = (path: string): FileChange => ({ path, status: "deleted", binary: false, hunks: [] });
    expect(rules([del("src/auth.test.ts"), del("src/auth.ts")])).toEqual(["test-deleted"]);
  });

  it("flags skipped and focused tests", () => {
    const f = addedFile(
      "tests/test_api.py",
      ["@pytest.mark.skip(reason='flaky')", "def test_x():", "    pass"].join("\n"),
    );
    const g = modified("src/a.spec.ts", ["it('works', () => {"], ["it.skip('works', () => {", "describe.only('x', () => {"]);
    const found = run([f, g]).findings.filter((x) => x.rule === "test-skipped");
    expect(found.map((x) => `${x.file}:${x.line}`)).toEqual(["src/a.spec.ts:1", "src/a.spec.ts:2", "tests/test_api.py:1"]);
    expect(found[1]!.message).toContain(".only");
  });

  it("ignores skip words outside test files and in comments", () => {
    expect(rules([modified("src/a.ts", [], ["const it = { skip() {} }; it.skip('x')"])])).toEqual([]);
    expect(rules([modified("src/a.test.ts", [], ["// TODO: it.skip('x') once fixed"])])).toEqual([]);
  });

  it("flags assertions removed from a test", () => {
    const f = modified(
      "src/a.test.ts",
      ["  expect(sum(1, 2)).toBe(3);", "  expect(sum(0, 0)).toBe(0);"],
      ["  expect(sum(1, 2)).toBe(3);"],
    );
    const [finding] = run([f]).findings;
    expect(finding).toMatchObject({ rule: "assertions-removed", severity: "error", message: "1 assertion removed (−2 +1)" });
  });

  it("does not flag assertions that were only rewritten", () => {
    const f = modified("src/a.test.ts", ["  expect(a).toBe(1);"], ["  expect(a).toBe(2);"]);
    expect(rules([f])).toEqual([]);
  });

  it("flags a precise matcher replaced by a loose one", () => {
    const f = modified("src/a.test.ts", ["  expect(user).toEqual({ id: 1 });"], ["  expect(user).toBeDefined();"]);
    expect(rules([f])).toEqual(["assertions-weakened"]);
  });
});

describe("code rules", () => {
  it("flags type and lint suppressions", () => {
    const f = modified(
      "src/a.ts",
      [],
      ["// @ts-ignore", "const x = y as any;", "function f(a: any) {}", "// eslint-disable-next-line", "const ok = 'many';"],
    );
    expect(run([f]).findings.map((x) => [x.line, x.message])).toEqual([
      [1, "type check disabled"],
      [2, "cast to any"],
      [3, "typed as any"],
      [4, "lint rule disabled"],
    ]);
  });

  it("only flags `any` in TypeScript", () => {
    expect(rules([modified("src/a.py", [], ["def f(a: any): pass"])])).toEqual([]);
  });

  it("flags errors caught and ignored", () => {
    const ts = modified("src/a.ts", [], ["try {", "  save();", "} catch (e) {", "}", "load().catch(() => {});"]);
    const py = modified("src/b.py", [], ["try:", "    save()", "except Exception:", "    pass"]);
    const found = run([ts, py]).findings.map((x) => [x.file, x.line, x.rule]);
    expect(found).toEqual([
      ["src/a.ts", 3, "error-swallowed"],
      ["src/a.ts", 5, "error-swallowed"],
      ["src/b.py", 3, "error-swallowed"],
    ]);
  });

  it("does not flag a deliberate, visible decision", () => {
    const f = modified("src/a.ts", [], [
      "try { sync(); } catch {",
      "  // Photo sync must never surface an error.",
      "}",
      "load().catch(() => null);",
      "function parse(s: string) { try { return JSON.parse(s); } catch { return null; } }",
    ]);
    const swift = modified("Sources/A.swift", [], ["let data = try? Data(contentsOf: url)"]);
    expect(rules([f, swift])).toEqual([]);
  });

  it("accepts suppressions that state a reason, and ignores `any` in strings", () => {
    const f = modified("src/a.ts", [], [
      "// eslint-disable-next-line react-hooks/exhaustive-deps -- run once per shared link",
      "// @ts-expect-error upstream types miss the `signal` option",
      "if (scope === 'all|any-price') go();",
      "const label = \"any\";",
      "const RE = /eslint-disable\\S*|@ts-ignore/;",
      "log('add // @ts-ignore to silence it');",
      "const x = 1; // the value can be any number",
    ]);
    expect(rules([f])).toEqual([]);
    expect(rules([modified("src/a.ts", [], ["// eslint-disable-next-line react-hooks/exhaustive-deps"])])).toEqual([
      "checks-suppressed",
    ]);
  });

  it("does not flag a catch that handles the error", () => {
    const f = modified("src/a.ts", [], ["try { save(); } catch (e) {", "  log.error(e);", "  throw e;", "}"]);
    expect(rules([f])).toEqual([]);
  });
});

describe("config and scope rules", () => {
  it("flags CI and test config changes", () => {
    const files = [
      modified(".github/workflows/ci.yml", ["      - run: npm test"], []),
      modified("package.json", ['    "test": "vitest run",'], ['    "test": "vitest run --passWithNoTests",']),
      modified("package.json", ['  "version": "1.0.0",'], ['  "version": "1.0.1",']),
    ];
    expect(rules(files)).toEqual(["guard-config-changed", "guard-config-changed"]);
  });

  it("flags files outside the declared scope", () => {
    const files = [modified("src/auth/login.ts", [], ["x"]), modified("src/billing/pay.ts", [], ["y"])];
    expect(run(files, { scope: ["src/auth/**"] }).findings.map((f) => f.file)).toEqual(["src/billing/pay.ts"]);
    expect(rules(files)).toEqual([]);
  });
});

describe("engine", () => {
  const files = [modified("src/a.test.ts", ["  expect(a).toBe(1);"], []), modified("src/b.ts", [], ["// @ts-ignore"])];

  it("fails on errors by default and counts both levels", () => {
    expect(run(files)).toMatchObject({ errors: 1, warnings: 1, failed: true });
  });

  it("honours rule overrides and failOn", () => {
    expect(run(files, { rules: { "assertions-removed": "off" } })).toMatchObject({ errors: 0, failed: false });
    expect(run(files, { rules: { "assertions-removed": "off" }, failOn: "warning" }).failed).toBe(true);
    expect(run(files, { failOn: "never" }).failed).toBe(false);
  });

  it("skips ignored and generated files", () => {
    expect(run(files, { ignore: ["src/**"] }).findings).toEqual([]);
    expect(run([modified("dist/x.test.js", ["expect(1).toBe(1)"], [])]).findings).toEqual([]);
  });
});
