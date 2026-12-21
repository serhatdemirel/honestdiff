import { DEFAULT_IGNORE } from "./classify.js";
import { matchesAny } from "./glob.js";
import { RULES } from "./rules.js";
import type { Config, FileChange, Finding, Severity } from "./types.js";

export interface Result {
  findings: Finding[];
  filesChecked: number;
  errors: number;
  warnings: number;
  failed: boolean;
  /** Set when the LLM intent check ran. */
  intent?: { summary: string; model: string };
}

/** Files the rules look at: no binaries, nothing ignored. */
export function checkedFiles(allFiles: FileChange[], config: Config): FileChange[] {
  const ignore = [...DEFAULT_IGNORE, ...config.ignore];
  return allFiles.filter((f) => !f.binary && !matchesAny(f.path, ignore));
}

export function runRules(allFiles: FileChange[], config: Config): Result {
  const files = checkedFiles(allFiles, config);
  const raw: Omit<Finding, "severity">[] = [];
  const defaults = new Map<string, Severity>();
  for (const rule of RULES) {
    defaults.set(rule.id, rule.severity);
    for (const f of rule.check({ files, config })) raw.push({ rule: rule.id, ...f });
  }
  return summarize(raw, defaults, config, files.length);
}

/** Add findings from another source (the intent check) and recompute the totals. */
export function addFindings(
  result: Result,
  extra: Omit<Finding, "severity">[],
  severity: Severity,
  config: Config,
): Result {
  const defaults = new Map<string, Severity>(result.findings.map((f) => [f.rule, f.severity]));
  for (const f of extra) defaults.set(f.rule, severity);
  const merged = summarize([...result.findings, ...extra], defaults, config, result.filesChecked);
  return { ...merged, intent: result.intent };
}

function summarize(
  raw: Omit<Finding, "severity">[],
  defaults: Map<string, Severity>,
  config: Config,
  filesChecked: number,
): Result {
  const findings: Finding[] = [];
  for (const f of raw) {
    const override = config.rules[f.rule];
    if (override === "off") continue;
    findings.push({ ...f, severity: override ?? defaults.get(f.rule) ?? "warning" });
  }

  findings.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1) ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  const failed = config.failOn === "error" ? errors > 0 : config.failOn === "warning" ? findings.length > 0 : false;
  return { findings, filesChecked, errors, warnings, failed };
}
