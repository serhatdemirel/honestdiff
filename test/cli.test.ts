import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "dist", "cli.js");

let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, stdio: "pipe", encoding: "utf8" });
const write = (path: string, content: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
};
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: "utf8" });

beforeAll(() => {
  const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc");
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: ROOT, stdio: "pipe" });
  repo = mkdtempSync(join(tmpdir(), "honestdiff-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  git("config", "commit.gpgsign", "false");
  write("src/sum.ts", "export const sum = (a: number, b: number) => a + b;\n");
  write("src/sum.test.ts", "it('adds', () => {\n  expect(sum(1, 2)).toBe(3);\n  expect(sum(0, 0)).toBe(0);\n});\n");
  write("src/old.test.ts", "it('old', () => {\n  expect(1).toBe(1);\n});\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("checkout", "-qb", "feature");
}, 60_000);

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("honestdiff check", () => {
  it("passes on a clean branch", () => {
    const r = cli("check");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("honestdiff: PASS · base main@");
  });

  it("finds what an agent hid in the working tree, untracked files included", () => {
    write("src/sum.test.ts", "it.skip('adds', () => {\n  expect(sum(1, 2)).toBe(3);\n});\n");
    unlinkSync(join(repo, "src/old.test.ts"));
    write("src/new.ts", "// @ts-ignore\nexport const x: any = 1;\n");

    const r = cli("check", "--format", "agent");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("FAIL");
    expect(r.stdout).toContain("error test-deleted src/old.test.ts");
    expect(r.stdout).toContain("error test-skipped src/sum.test.ts:1");
    expect(r.stdout).toContain("error assertions-removed src/sum.test.ts");
    expect(r.stdout).toContain("warning checks-suppressed src/new.ts:1");
    expect(r.stdout).toContain("warning checks-suppressed src/new.ts:2");
  });

  it("writes JSON and respects --fail-on never", () => {
    const r = cli("check", "--format", "json", "--fail-on", "never");
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.errors).toBe(3);
    expect(out.target.base).toBe("main");
  });

  it("checks a commit with --head, ignoring the working tree", () => {
    git("add", "-A");
    git("commit", "-qm", "agent work");
    write("src/later.ts", "// @ts-nocheck\n");
    const r = cli("check", "--head", "HEAD", "--format", "json");
    const out = JSON.parse(r.stdout);
    expect(out.findings.some((f: { file: string }) => f.file === "src/later.ts")).toBe(false);
    expect(out.errors).toBe(3);
  });

  it("reads the config file", () => {
    write("honestdiff.config.json", JSON.stringify({ rules: { "test-deleted": "off", "test-skipped": "warning" } }));
    const out = JSON.parse(cli("check", "--head", "HEAD", "--format", "json").stdout);
    expect(out.findings.map((f: { rule: string }) => f.rule)).not.toContain("test-deleted");
    expect(out.errors).toBe(1);
    unlinkSync(join(repo, "honestdiff.config.json"));
  });

  it("init installs the skill and an AGENTS.md section, idempotently", () => {
    write("AGENTS.md", "# Agents\n\nUse pnpm.\n");
    const first = cli("init", "--agents-md");
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("wrote .claude/skills/honestdiff/SKILL.md");
    expect(first.stdout).toContain("updated AGENTS.md");
    const skill = readFileSync(join(repo, ".claude/skills/honestdiff/SKILL.md"), "utf8");
    expect(skill).toMatch(/^---\nname: honestdiff\ndescription: /);
    const agents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Agents\n\nUse pnpm.\n\n<!-- honestdiff:start -->")).toBe(true);

    const again = cli("init", "--agents-md");
    expect(again.stdout).toContain("is up to date");
    expect(readFileSync(join(repo, "AGENTS.md"), "utf8")).toBe(agents);

    write(".claude/skills/honestdiff/SKILL.md", "edited");
    expect(cli("init").status).toBe(2);
    expect(cli("init", "--force").status).toBe(0);
    rmSync(join(repo, ".claude"), { recursive: true });
    unlinkSync(join(repo, "AGENTS.md"));
  });

  it("exits 2 on setup errors", () => {
    const r = cli("check", "--base", "nope");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('base ref "nope" not found');
  });
});
