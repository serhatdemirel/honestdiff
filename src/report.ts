import type { Result } from "./engine.js";
import type { DiffTarget } from "./git.js";
import { INTENT_RULES } from "./intent.js";
import { RULES } from "./rules.js";
import type { Finding } from "./types.js";

export type Format = "text" | "md" | "json" | "agent";

const where = (f: Finding) => (f.line ? `${f.file}:${f.line}` : f.file);

function headline(r: Result, t: DiffTarget): string {
  const status = r.failed ? "FAIL" : r.findings.length ? "PASS with warnings" : "PASS";
  const head = t.head ? `${t.head}@${t.headSha}` : "working tree";
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
  return `honestdiff: ${status} · base ${t.base}@${t.baseSha} vs ${head} · ${n(r.filesChecked, "file")} · ${n(r.errors, "error")}, ${n(r.warnings, "warning")}`;
}

function text(r: Result, t: DiffTarget, color: boolean): string {
  const c = (code: number, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const lines = [headline(r, t)];
  if (r.intent) lines.push(`  intent (${r.intent.model}): ${r.intent.summary}`);
  for (const f of r.findings) {
    const tag = f.severity === "error" ? c(31, "error  ") : c(33, "warning");
    lines.push(`  ${tag} ${c(1, where(f))}  ${f.message}  ${c(2, f.rule)}`);
    if (f.snippet) lines.push(`          ${c(2, f.snippet)}`);
  }
  return lines.join("\n");
}

/** Compact output meant for a coding agent to read and act on. */
function agent(r: Result, t: DiffTarget): string {
  const lines = [headline(r, t)];
  if (r.intent) lines.push(`intent: ${r.intent.summary}`);
  for (const f of r.findings) lines.push(`${f.severity} ${f.rule} ${where(f)} ${f.message}`);
  if (r.findings.length) {
    lines.push(
      "",
      "For each finding: undo it, or keep it and state why in the pull request description. Do not hide it another way.",
    );
  }
  return lines.join("\n");
}

const mdEscape = (s: string) => s.replace(/\|/g, "\\|").replace(/`/g, "'");

function md(r: Result, t: DiffTarget): string {
  const icon = r.failed ? "❌" : r.findings.length ? "⚠️" : "✅";
  const out = [`### ${icon} ${headline(r, t)}`, ""];
  if (r.intent) out.push(`**Intent check** (${r.intent.model}): ${r.intent.summary}`, "");
  if (!r.findings.length) {
    out.push("No deleted or skipped tests, removed assertions, silenced errors or disabled checks found.");
    return out.join("\n");
  }
  out.push("| | Where | What | Rule |", "|---|---|---|---|");
  for (const f of r.findings) {
    const what = f.snippet ? `${mdEscape(f.message)}<br>\`${mdEscape(f.snippet)}\`` : mdEscape(f.message);
    out.push(`| ${f.severity === "error" ? "🔴" : "🟡"} | \`${mdEscape(where(f))}\` | ${what} | \`${f.rule}\` |`);
  }
  const used = new Set(r.findings.map((f) => f.rule));
  out.push("", "<details><summary>Rules</summary>", "");
  for (const rule of [...RULES, ...INTENT_RULES].filter((x) => used.has(x.id))) out.push(`- \`${rule.id}\`: ${rule.description}`);
  out.push("", "</details>");
  return out.join("\n");
}

export function render(format: Format, r: Result, t: DiffTarget, color = false): string {
  switch (format) {
    case "json":
      return JSON.stringify({ ...r, target: t }, null, 2);
    case "md":
      return md(r, t);
    case "agent":
      return agent(r, t);
    default:
      return text(r, t, color);
  }
}
