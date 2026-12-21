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
}

export function runRules(allFiles: FileChange[], config: Config): Result {
  const ignore = [...DEFAULT_IGNORE, ...config.ignore];
  const files = allFiles.filter((f) => !f.binary && !matchesAny(f.path, ignore));

  const findings: Finding[] = [];
  for (const rule of RULES) {
    const override = config.rules[rule.id];
    if (override === "off") continue;
    const severity: Severity = override ?? rule.severity;
    for (const f of rule.check({ files, config })) findings.push({ rule: rule.id, severity, ...f });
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
  return { findings, filesChecked: files.length, errors, warnings, failed };
}
