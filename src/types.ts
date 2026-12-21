export type FileStatus = "added" | "deleted" | "modified" | "renamed";

export type DiffLine =
  | { kind: "+"; text: string; newLine: number }
  | { kind: "-"; text: string; oldLine: number }
  | { kind: " "; text: string; oldLine: number; newLine: number };

export interface Hunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface FileChange {
  /** Path on the new side (old path for deleted files). */
  path: string;
  /** Path on the old side when the file was renamed. */
  oldPath?: string;
  status: FileStatus;
  binary: boolean;
  hunks: Hunk[];
}

export type Severity = "error" | "warning";

export interface Finding {
  rule: string;
  severity: Severity;
  file: string;
  line?: number;
  message: string;
  /** The offending source line, trimmed. */
  snippet?: string;
}

export interface Config {
  base?: string;
  /** Globs the change is allowed to touch. Empty means no scope check. */
  scope: string[];
  /** Globs excluded from every rule. */
  ignore: string[];
  /** Per-rule override: "off", "warning" or "error". */
  rules: Record<string, Severity | "off">;
  failOn: Severity | "never";
}

export interface RuleContext {
  files: FileChange[];
  config: Config;
}

export interface Rule {
  id: string;
  severity: Severity;
  description: string;
  check(ctx: RuleContext): Omit<Finding, "rule" | "severity">[];
}
