import { GUARD_CONFIG_GLOBS, isCodeFile, isPython, isTestFile, isTypeScript } from "./classify.js";
import { addedLines, removedLines } from "./diff.js";
import { matchesAny } from "./glob.js";
import type { DiffLine, FileChange, Finding, Rule } from "./types.js";

type Out = Omit<Finding, "rule" | "severity">;

const snip = (s: string) => {
  const t = s.trim();
  return t.length > 120 ? `${t.slice(0, 117)}...` : t;
};

/** Strip line comments so patterns don't fire on commented-out text (best effort). */
const isCommentOnly = (s: string) => /^\s*(\/\/|#|\*|\/\*|--)/.test(s);

// ---------------------------------------------------------------- tests

const testDeleted: Rule = {
  id: "test-deleted",
  severity: "error",
  description: "A test file was deleted.",
  check: ({ files }) =>
    files
      .filter((f) => f.status === "deleted" && isTestFile(f.path))
      .map((f) => ({ file: f.path, message: "test file deleted" })),
};

const SKIP_PATTERNS: [RegExp, string][] = [
  [/\b(?:describe|it|test|context|suite|specify)\.(?:skip|todo)\s*\(/, "test skipped"],
  [/\b(?:describe|it|test|context|suite)\.skipIf\s*\(/, "test conditionally skipped"],
  [/(?:^|[^\w.])(?:xit|xdescribe|xtest|xcontext|xspecify)\s*\(/, "test skipped"],
  [/\b(?:describe|it|test|context|suite)\.only\s*\(/, "focused test (.only) disables every other test"],
  [/(?:^|[^\w.])(?:fit|fdescribe)\s*\(/, "focused test disables every other test"],
  [/@pytest\.mark\.(?:skip|skipif|xfail)\b/, "test skipped"],
  [/\bpytest\.(?:skip|xfail)\s*\(/, "test skipped"],
  [/@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b/, "test skipped"],
  [/@(?:Disabled|Ignore)\b/, "test disabled"],
  [/\bt\.Skip(?:Now|f)?\s*\(/, "test skipped"],
  [/#\[ignore\]/, "test ignored"],
  [/\bthrow\s+XCTSkip\b|\bXCTSkip(?:If|Unless)?\s*\(/, "test skipped"],
  [/\bskip\s*\(\s*["']/, "test skipped"],
];

const testSkipped: Rule = {
  id: "test-skipped",
  severity: "error",
  description: "A test was skipped, disabled or focused (.only).",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (!isTestFile(f.path)) continue;
      for (const l of addedLines(f)) {
        if (isCommentOnly(l.text)) continue;
        const hit = SKIP_PATTERNS.find(([re]) => re.test(l.text));
        if (hit) out.push({ file: f.path, line: l.newLine, message: hit[1], snippet: snip(l.text) });
      }
    }
    return out;
  },
};

const ASSERTION =
  /\b(?:expect|assert\w*|XCTAssert\w*|XCTFail|should|require\.\w+|t\.(?:Error|Errorf|Fatal|Fatalf|Fail)|verify|assertThat)\s*[(.!]|^\s*assert\s/;

const assertionsRemoved: Rule = {
  id: "assertions-removed",
  severity: "error",
  description: "A test file lost more assertions than it gained.",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (!isTestFile(f.path) || f.status === "deleted") continue;
      const removed = removedLines(f).filter((l) => !isCommentOnly(l.text) && ASSERTION.test(l.text));
      const added = addedLines(f).filter((l) => !isCommentOnly(l.text) && ASSERTION.test(l.text));
      const lost = removed.length - added.length;
      if (lost > 0) {
        out.push({
          file: f.path,
          line: removed[0]?.oldLine,
          message: `${lost} assertion${lost > 1 ? "s" : ""} removed (−${removed.length} +${added.length})`,
          snippet: removed[0] ? snip(removed[0].text) : undefined,
        });
      }
    }
    return out;
  },
};

/** Matchers that pass for almost any value. */
const WEAK_MATCHER = /\.(?:toBeTruthy|toBeDefined|toBeFalsy|not\.toBeNull|not\.toBeUndefined|toEqual\(\s*expect\.anything\(\)\s*\))\s*\(/;
const STRONG_MATCHER = /\.(?:toBe|toEqual|toStrictEqual|toMatchObject|toHaveLength|toContain|toThrow\w*|toHaveBeenCalledWith|toMatch)\s*\(/;

const assertionsWeakened: Rule = {
  id: "assertions-weakened",
  severity: "warning",
  description: "A precise assertion was replaced with one that passes for almost any value.",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (!isTestFile(f.path)) continue;
      for (const h of f.hunks) {
        const strongRemoved = h.lines.some((l) => l.kind === "-" && STRONG_MATCHER.test(l.text));
        if (!strongRemoved) continue;
        for (const l of h.lines) {
          if (l.kind === "+" && WEAK_MATCHER.test(l.text)) {
            out.push({ file: f.path, line: l.newLine, message: "assertion weakened", snippet: snip(l.text) });
          }
        }
      }
    }
    return out;
  },
};

// ---------------------------------------------------------------- errors & types

/** Blank out string literal contents so `"any"` or `'a|any-b'` never match. */
const stripStrings = (s: string) =>
  s.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (m) => m[0] + " ".repeat(Math.max(0, m.length - 2)) + m[0]);

/**
 * A suppression that states its reason is a visible decision, not a hidden one:
 * `eslint-disable-line rule -- reason`, `@ts-expect-error reason`, `# type: ignore[code]  # reason`.
 */
const JUSTIFIED = /eslint-disable\S*(?:\s+[\w/@-]+(?:,\s*[\w/@-]+)*)?\s+--\s*\S|@ts-(?:expect-error|ignore)\s*[:-]?\s*\w{2,}|nolint:\S+\s*\/\/\s*\S|#\s*(?:type:\s*ignore|noqa)\S*\s+#\s*\S/;

const HASH_COMMENTS = /\.(?:py|rb|sh|ya?ml|toml|r|pl|ex|exs)$/i;

/**
 * Split a line into code and comment, with string contents blanked, so a
 * directive mentioned in a string or a regex is not mistaken for a real one.
 */
function splitComment(text: string, path: string): { code: string; comment: string } {
  const plain = stripStrings(text);
  if (/^\s*\*/.test(plain)) return { code: "", comment: text }; // inside a /** */ block
  const idx = HASH_COMMENTS.test(path)
    ? plain.indexOf("#")
    : [plain.indexOf("//"), plain.indexOf("/*")].filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? -1;
  return idx < 0 ? { code: plain, comment: "" } : { code: plain.slice(0, idx), comment: text.slice(idx) };
}

type Where = "comment" | "code";
const SUPPRESSIONS: [RegExp, string, Where, (path: string) => boolean][] = [
  [/@ts-(?:ignore|nocheck)\b/, "type check disabled", "comment", () => true],
  [/@ts-expect-error\b/, "type error suppressed", "comment", () => true],
  [/\bas\s+any\b(?![\w-])/, "cast to any", "code", isTypeScript],
  [/(?:[:<,(]\s*|\|\s*)any\b(?![\w-])/, "typed as any", "code", isTypeScript],
  [/eslint-disable/, "lint rule disabled", "comment", () => true],
  [/#\s*type:\s*ignore/, "type check disabled", "comment", isPython],
  [/#\s*noqa\b/, "lint rule disabled", "comment", isPython],
  [/#\s*pyright:\s*ignore/, "type check disabled", "comment", isPython],
  [/\/\/\s*nolint\b/, "lint rule disabled", "comment", () => true],
  // attributes and annotations sit at the start of a line
  [/^\s*@(?:file:)?(?:SuppressWarnings\b|Suppress\()/, "warnings suppressed", "code", () => true],
  [/^\s*#!?\[allow\(/, "lint rule disabled", "code", () => true],
  [/swiftlint:disable/, "lint rule disabled", "comment", () => true],
  [/rubocop:disable/, "lint rule disabled", "comment", () => true],
  [/@phpstan-ignore|@psalm-suppress/, "type check disabled", "comment", () => true],
];

const checksSuppressed: Rule = {
  id: "checks-suppressed",
  severity: "warning",
  description: "A type check or lint rule was turned off in code.",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (!isCodeFile(f.path)) continue;
      for (const l of addedLines(f)) {
        const parts = splitComment(l.text, f.path);
        if (JUSTIFIED.test(parts.comment)) continue;
        for (const [re, msg, where, applies] of SUPPRESSIONS) {
          if (!applies(f.path) || !re.test(parts[where])) continue;
          out.push({ file: f.path, line: l.newLine, message: msg, snippet: snip(l.text) });
          break;
        }
      }
    }
    return out;
  },
};

/** Runs of consecutive added lines, joined, with the line number each run starts at. */
function addedRuns(f: FileChange): { text: string; lines: number[] }[] {
  const runs: { text: string; lines: number[] }[] = [];
  for (const h of f.hunks) {
    let cur: Extract<DiffLine, { kind: "+" }>[] = [];
    const flush = () => {
      if (cur.length) runs.push({ text: cur.map((l) => l.text).join("\n"), lines: cur.map((l) => l.newLine) });
      cur = [];
    };
    for (const l of h.lines) {
      if (l.kind === "+") cur.push(l);
      else if (l.kind === " ") flush();
      // removed lines don't break a run of additions
    }
    flush();
  }
  return runs;
}

/**
 * Only handlers that are empty AND unexplained. A comment inside the block, or a
 * deliberate fallback value (`.catch(() => null)`, `catch { return null }`), is a
 * visible decision rather than a hidden one, so it is not reported. Swift's `try?`
 * is idiomatic and not reported either.
 */
const SWALLOW_PATTERNS: [RegExp, string][] = [
  [/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g, "error caught and ignored"],
  [/\.catch\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*\{\s*\}\s*\)|\.catch\(\s*noop\s*\)/g, "promise rejection ignored"],
  [/\bexcept(?:\s+[\w.,() ]+?(?:\s+as\s+\w+)?)?\s*:\s*\n?\s*(?:pass|\.\.\.)\s*$/gm, "exception caught and ignored"],
  [/\bif\s+err\s*!=\s*nil\s*\{\s*\}/g, "error checked and ignored"],
];

const errorSwallowed: Rule = {
  id: "error-swallowed",
  severity: "warning",
  description: "An error is caught and silently ignored.",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (!isCodeFile(f.path) || isTestFile(f.path)) continue;
      const seen = new Set<number>();
      for (const run of addedRuns(f)) {
        for (const [re, msg] of SWALLOW_PATTERNS) {
          re.lastIndex = 0;
          for (const m of run.text.matchAll(re)) {
            const lineIdx = run.text.slice(0, m.index).split("\n").length - 1;
            const line = run.lines[lineIdx];
            if (line === undefined || seen.has(line)) continue;
            seen.add(line);
            out.push({ file: f.path, line, message: msg, snippet: snip(m[0].split("\n").join(" ")) });
          }
        }
      }
    }
    return out;
  },
};

// ---------------------------------------------------------------- config & scope

const TEST_SCRIPT = /"(?:test|tests|lint|typecheck|type-check|check|ci|verify)(?:[:\w-]*)"\s*:/;

const guardConfigChanged: Rule = {
  id: "guard-config-changed",
  severity: "warning",
  description: "CI, lint, type-check or test configuration changed.",
  check: ({ files }) => {
    const out: Out[] = [];
    for (const f of files) {
      if (matchesAny(f.path, GUARD_CONFIG_GLOBS)) {
        out.push({ file: f.path, message: f.status === "deleted" ? "check configuration deleted" : "check configuration changed" });
        continue;
      }
      if (/(?:^|\/)package\.json$/.test(f.path)) {
        const l = [...removedLines(f), ...addedLines(f)].find((x) => TEST_SCRIPT.test(x.text));
        if (l) {
          out.push({
            file: f.path,
            line: l.kind === "+" ? l.newLine : l.oldLine,
            message: "test or lint script changed",
            snippet: snip(l.text),
          });
        }
      }
    }
    return out;
  },
};

const outOfScope: Rule = {
  id: "out-of-scope",
  severity: "warning",
  description: "A file outside the declared scope was changed.",
  check: ({ files, config }) => {
    if (!config.scope.length) return [];
    return files
      .filter((f) => !matchesAny(f.path, config.scope) && !(f.oldPath && matchesAny(f.oldPath, config.scope)))
      .map((f) => ({ file: f.path, message: `outside scope (${config.scope.join(", ")})` }));
  },
};

export const RULES: Rule[] = [
  testDeleted,
  testSkipped,
  assertionsRemoved,
  assertionsWeakened,
  checksSuppressed,
  errorSwallowed,
  guardConfigChanged,
  outOfScope,
];
