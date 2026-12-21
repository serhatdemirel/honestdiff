import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { addedFile, parseUnifiedDiff } from "./diff.js";
import type { FileChange } from "./types.js";

export class SetupError extends Error {}

const MAX_UNTRACKED_BYTES = 1_000_000;

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-c", "core.quotepath=off", ...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new SetupError(`git ${args.join(" ")} failed: ${(e.stderr || e.message).trim()}`);
  }
}

function tryGit(cwd: string, args: string[]): string | null {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
}

export function repoRoot(cwd: string): string {
  const root = tryGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) throw new SetupError(`${cwd} is not inside a git repository`);
  return root;
}

/** Pick the base branch: explicit, then origin's default branch, then main/master. */
export function resolveBase(cwd: string, explicit?: string): string {
  const candidates = explicit
    ? [explicit]
    : [
        tryGit(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
        "origin/main",
        "main",
        "origin/master",
        "master",
      ].filter((c): c is string => !!c);
  for (const c of candidates) {
    if (tryGit(cwd, ["rev-parse", "--verify", "--quiet", `${c}^{commit}`])) return c;
  }
  throw new SetupError(
    explicit ? `base ref "${explicit}" not found` : "could not find a base branch (tried origin/HEAD, main, master); pass --base",
  );
}

export interface DiffTarget {
  base: string;
  baseSha: string;
  /** undefined = working tree (tracked + untracked files). */
  head?: string;
  headSha?: string;
}

export function collectChanges(cwd: string, base: string, head?: string): { files: FileChange[]; target: DiffTarget } {
  const headRef = head ?? "HEAD";
  const mergeBase = tryGit(cwd, ["merge-base", base, headRef]) ?? git(cwd, ["rev-parse", base]).trim();
  const common = ["diff", "--no-color", "--no-ext-diff", "-M", "--unified=3"];
  const raw = head ? git(cwd, [...common, mergeBase, head]) : git(cwd, [...common, mergeBase]);
  const files = parseUnifiedDiff(raw);

  if (!head) {
    const root = repoRoot(cwd);
    const untracked = git(cwd, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z"])
      .split("\0")
      .filter(Boolean);
    for (const path of untracked) {
      const abs = join(root, path);
      try {
        if (statSync(abs).size > MAX_UNTRACKED_BYTES) continue;
        const buf = readFileSync(abs);
        if (buf.includes(0)) continue; // binary
        files.push(addedFile(path, buf.toString("utf8")));
      } catch {
        // file vanished or unreadable: skip
      }
    }
  }

  return {
    files,
    target: {
      base,
      baseSha: mergeBase.slice(0, 7),
      head,
      headSha: head ? git(cwd, ["rev-parse", "--short", head]).trim() : undefined,
    },
  };
}
