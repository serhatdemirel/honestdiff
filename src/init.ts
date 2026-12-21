import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { SetupError } from "./git.js";

const SKILL_SOURCE = new URL("../skills/honestdiff/SKILL.md", import.meta.url);
const SKILL_TARGET = join(".claude", "skills", "honestdiff", "SKILL.md");

const AGENTS_START = "<!-- honestdiff:start -->";
const AGENTS_END = "<!-- honestdiff:end -->";
const AGENTS_BLOCK = `${AGENTS_START}
## Before you finish

Before you report a task as done, commit, or open a pull request, run:

    npx honestdiff check --format agent

For each finding, either undo the change or keep it and explain why in your
summary and the pull request description. Never hide a finding another way
(renaming or moving a test, a placeholder comment, a dummy assertion, ignore
globs or turning rules off).
${AGENTS_END}`;

export interface InitOptions {
  root: string;
  force: boolean;
  agentsMd: boolean;
}

/** Install the Claude Code skill (and optionally an AGENTS.md section) into a repository. */
export function init({ root, force, agentsMd }: InitOptions): string[] {
  const done: string[] = [];

  const target = join(root, SKILL_TARGET);
  const skill = readFileSync(SKILL_SOURCE, "utf8");
  if (existsSync(target) && !force) {
    if (readFileSync(target, "utf8") === skill) done.push(`${rel(root, target)} is up to date`);
    else throw new SetupError(`${rel(root, target)} exists and differs; rerun with --force to overwrite`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, skill);
    done.push(`wrote ${rel(root, target)}`);
  }

  if (agentsMd) {
    const file = join(root, "AGENTS.md");
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    const start = current.indexOf(AGENTS_START);
    const end = current.indexOf(AGENTS_END);
    let next: string;
    if (start >= 0 && end > start) {
      next = current.slice(0, start) + AGENTS_BLOCK + current.slice(end + AGENTS_END.length);
    } else {
      next = current ? `${current.replace(/\s*$/, "")}\n\n${AGENTS_BLOCK}\n` : `${AGENTS_BLOCK}\n`;
    }
    if (next === current) done.push("AGENTS.md is up to date");
    else {
      writeFileSync(file, next);
      done.push(current ? "updated AGENTS.md" : "wrote AGENTS.md");
    }
  }
  return done;
}

const rel = (root: string, p: string) => relative(root, p).replace(/\\/g, "/");
