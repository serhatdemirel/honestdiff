import type { DiffLine, FileChange, Hunk } from "./types.js";

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function stripPrefix(p: string, prefix: "a/" | "b/"): string {
  let s = p.trim();
  if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  return s.startsWith(prefix) ? s.slice(prefix.length) : s;
}

/** Parse the output of `git diff` (unified format) into file changes. */
export function parseUnifiedDiff(text: string): FileChange[] {
  const files: FileChange[] = [];
  let file: FileChange | null = null;
  let hunk: Hunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  const finish = () => {
    if (file) files.push(file);
    file = null;
    hunk = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;

    if (line.startsWith("diff --git ")) {
      finish();
      const m = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(line);
      const path = m?.[2] ?? m?.[1] ?? "";
      file = { path, status: "modified", binary: false, hunks: [] };
      continue;
    }
    if (!file) continue;
    const f: FileChange = file;

    if (!hunk) {
      if (line.startsWith("new file mode")) f.status = "added";
      else if (line.startsWith("deleted file mode")) f.status = "deleted";
      else if (line.startsWith("rename from ")) {
        f.oldPath = line.slice("rename from ".length);
        f.status = "renamed";
      } else if (line.startsWith("rename to ")) f.path = line.slice("rename to ".length);
      else if (line.startsWith("Binary files ")) f.binary = true;
      else if (line.startsWith("--- ")) {
        const p = line.slice(4);
        if (p !== "/dev/null" && f.status === "deleted") f.path = stripPrefix(p, "a/");
      } else if (line.startsWith("+++ ")) {
        const p = line.slice(4);
        if (p !== "/dev/null") f.path = stripPrefix(p, "b/");
      }
    }

    const h = HUNK_HEADER.exec(line);
    if (h) {
      oldLine = Number(h[1]);
      newLine = Number(h[2]);
      hunk = { oldStart: oldLine, newStart: newLine, lines: [] };
      f.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const cur: Hunk = hunk;

    const kind = line[0];
    const body = line.slice(1);
    let dl: DiffLine | null = null;
    if (kind === "+") dl = { kind: "+", text: body, newLine: newLine++ };
    else if (kind === "-") dl = { kind: "-", text: body, oldLine: oldLine++ };
    else if (kind === " ") dl = { kind: " ", text: body, oldLine: oldLine++, newLine: newLine++ };
    // "\ No newline at end of file" and blank trailing lines are skipped.
    if (dl) cur.lines.push(dl);
  }
  finish();
  return files;
}

/** Build a FileChange for an untracked file: every line counts as added. */
export function addedFile(path: string, content: string): FileChange {
  const text = content.endsWith("\n") ? content.slice(0, -1) : content;
  const lines: DiffLine[] = text === "" ? [] : text.split(/\r?\n/).map((t, i) => ({ kind: "+", text: t, newLine: i + 1 }));
  return { path, status: "added", binary: false, hunks: lines.length ? [{ oldStart: 0, newStart: 1, lines }] : [] };
}

export function addedLines(file: FileChange) {
  return file.hunks.flatMap((h) => h.lines.filter((l): l is Extract<DiffLine, { kind: "+" }> => l.kind === "+"));
}

export function removedLines(file: FileChange) {
  return file.hunks.flatMap((h) => h.lines.filter((l): l is Extract<DiffLine, { kind: "-" }> => l.kind === "-"));
}
