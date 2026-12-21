#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.js";
import { runRules } from "./engine.js";
import { collectChanges, repoRoot, resolveBase, SetupError } from "./git.js";
import { init } from "./init.js";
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

Options for check:
  --base <ref>        Base to compare with (default: config, origin/HEAD, main, master)
  --head <ref>        Commit to check (default: working tree, untracked files included)
  --scope <glob>      Files the change may touch; repeatable. Others are reported
  --format <fmt>      text | md | json | agent  (default: text)
  --fail-on <level>   error | warning | never   (default: error)
  --cwd <dir>         Run in another directory

Exit codes: 0 pass, 1 findings at or above --fail-on, 2 setup error.
Config: honestdiff.config.json or .honestdiff.json at the repo root.`;

const FORMATS = new Set<Format>(["text", "md", "json", "agent"]);

function main(argv: string[]): number {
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
    for (const r of RULES) console.log(`${r.id.padEnd(22)} ${r.severity.padEnd(8)} ${r.description}`);
    return 0;
  }
  if (cmd === "init") {
    const root = repoRoot(values.cwd ?? process.cwd());
    for (const line of init({ root, force: !!values.force, agentsMd: !!values["agents-md"] })) console.log(line);
    console.log("Claude Code now runs honestdiff before it reports a task as done.");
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
  const result = runRules(files, config);
  console.log(render(format, result, target, format === "text" && process.stdout.isTTY && !process.env.NO_COLOR));
  return result.failed ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  const setup = err instanceof SetupError || (err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
  console.error(`honestdiff: ${(err as Error).message}`);
  if (!setup) console.error((err as Error).stack);
  process.exitCode = 2;
}
