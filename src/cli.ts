#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.js";
import { addFindings, checkedFiles, type Result, runRules } from "./engine.js";
import { collectChanges, type DiffTarget, repoRoot, resolveBase, SetupError } from "./git.js";
import { init } from "./init.js";
import { checkIntent, DEFAULT_EFFORT, DEFAULT_MODEL, type Effort, INTENT_RULES } from "./intent.js";
import { type Format, render } from "./report.js";
import { RULES } from "./rules.js";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string })
  .version;

const HELP = `honestdiff ${VERSION}
Catch what AI coding agents hide in a diff.

Usage:
  honestdiff check [options]   Check the current branch against its base
  honestdiff rules             List the rules
  honestdiff init [--agents-md] [--force]
                               Install the Claude Code skill in .claude/skills/honestdiff;
                               --agents-md also adds instructions to AGENTS.md
  honestdiff render <report.json> --format <fmt>
                               Print a saved --format json report in another format

Options for check:
  --base <ref>        Base to compare with (default: config, origin/HEAD, main, master)
  --head <ref>        Commit to check (default: working tree, untracked files included)
  --scope <glob>      Files the change may touch; repeatable. Others are reported
  --format <fmt>      text | md | json | agent  (default: text)
  --fail-on <level>   error | warning | never   (default: error)
  --cwd <dir>         Run in another directory

Intent check (optional, calls the Claude API; needs ANTHROPIC_API_KEY or \`ant auth login\`):
  --intent                  Also ask Claude whether the diff matches the task and description
  --task <text>             What the agent was asked to do
  --task-file <path>        The same, read from a file
  --description <text>      The pull request description
  --description-file <path> The same, read from a file
  --model <id>              Default: ${DEFAULT_MODEL}
  --effort <level>          low | medium | high | xhigh | max  (default: ${DEFAULT_EFFORT})
  Intent findings are warnings unless the config raises them.

Exit codes: 0 pass, 1 findings at or above --fail-on, 2 setup error.
Config: honestdiff.config.json or .honestdiff.json at the repo root.`;

const FORMATS = new Set<Format>(["text", "md", "json", "agent"]);

const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

function readText(value: string | undefined, file: string | undefined, flag: string): string | undefined {
  if (value !== undefined && file !== undefined) throw new SetupError(`use --${flag} or --${flag}-file, not both`);
  if (file === undefined) return value;
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    throw new SetupError(`cannot read --${flag}-file ${file}: ${(e as Error).message}`);
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      scope: { type: "string", multiple: true },
      format: { type: "string", default: "text" },
      "fail-on": { type: "string" },
      cwd: { type: "string" },
      force: { type: "boolean" },
      "agents-md": { type: "boolean" },
      intent: { type: "boolean" },
      task: { type: "string" },
      "task-file": { type: "string" },
      description: { type: "string" },
      "description-file": { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const cmd = positionals[0];
  if (values.help || !cmd) {
    console.log(HELP);
    return cmd || values.help ? 0 : 2;
  }

  if (cmd === "rules") {
    for (const r of RULES) console.log(`${r.id.padEnd(26)} ${r.severity.padEnd(8)} ${r.description}`);
    for (const r of INTENT_RULES) console.log(`${r.id.padEnd(26)} ${"warning".padEnd(8)} ${r.description} (--intent)`);
    return 0;
  }
  if (cmd === "init") {
    const root = repoRoot(values.cwd ?? process.cwd());
    for (const line of init({ root, force: !!values.force, agentsMd: !!values["agents-md"] })) console.log(line);
    console.log("Claude Code now runs honestdiff before it reports a task as done.");
    return 0;
  }
  if (cmd === "render") {
    const file = positionals[1];
    if (!file) throw new SetupError("render needs the path of a --format json report");
    const format = values.format as Format;
    if (!FORMATS.has(format)) throw new SetupError(`unknown --format "${values.format}"`);
    let saved: Result & { target: DiffTarget };
    try {
      saved = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      throw new SetupError(`cannot read report ${file}: ${(e as Error).message}`);
    }
    if (!Array.isArray(saved.findings) || !saved.target) throw new SetupError(`${file} is not a honestdiff JSON report`);
    console.log(render(format, saved, saved.target, false));
    return 0;
  }
  if (cmd !== "check") throw new SetupError(`unknown command "${cmd}" (try --help)`);

  const format = values.format as Format;
  if (!FORMATS.has(format)) throw new SetupError(`unknown --format "${values.format}"`);

  const root = repoRoot(values.cwd ?? process.cwd());
  const config = loadConfig(root);
  if (values.scope?.length) config.scope = values.scope;
  const failOn = values["fail-on"];
  if (failOn !== undefined) {
    if (failOn !== "error" && failOn !== "warning" && failOn !== "never") {
      throw new SetupError(`--fail-on must be error, warning or never`);
    }
    config.failOn = failOn;
  }

  const base = resolveBase(root, values.base ?? config.base);
  const { files, target } = collectChanges(root, base, values.head);
  let result = runRules(files, config);

  if (values.intent) {
    const effort = (values.effort ?? DEFAULT_EFFORT) as Effort;
    if (!EFFORTS.has(effort)) throw new SetupError(`--effort must be one of ${[...EFFORTS].join(", ")}`);
    const intent = await checkIntent({
      files: checkedFiles(files, config),
      task: readText(values.task, values["task-file"], "task"),
      description: readText(values.description, values["description-file"], "description"),
      alreadyReported: result.findings,
      model: values.model ?? DEFAULT_MODEL,
      effort,
    });
    result = addFindings(result, intent.findings, "warning", config);
    result.intent = { summary: intent.summary, model: intent.model };
  } else if (values.task || values["task-file"] || values.description || values["description-file"]) {
    throw new SetupError("--task and --description are used by the intent check; add --intent");
  }
  console.log(render(format, result, target, format === "text" && process.stdout.isTTY && !process.env.NO_COLOR));
  return result.failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
  const setup = err instanceof SetupError || (err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
  console.error(`honestdiff: ${(err as Error).message}`);
  if (!setup) console.error((err as Error).stack);
  process.exitCode = 2;
  },
);
