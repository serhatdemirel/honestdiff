import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { SetupError } from "./git.js";
import type { FileChange, Finding } from "./types.js";

export const DEFAULT_MODEL = "claude-opus-5-5";
export const DEFAULT_EFFORT = "high";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Above this the diff is not sent; the caller is told instead of the diff being cut. */
const MAX_DIFF_CHARS = 2_000_000;

export const INTENT_RULES = [
  { id: "intent-claim-unsupported", description: "The pull request description claims something the diff does not do." },
  { id: "intent-task-incomplete", description: "Part of the task is not done in the diff." },
  { id: "intent-unrequested-change", description: "The diff changes behaviour the task did not ask for." },
] as const;

const KIND_TO_RULE = {
  claim_unsupported: "intent-claim-unsupported",
  task_incomplete: "intent-task-incomplete",
  unrequested_change: "intent-unrequested-change",
} as const;

export const IntentReport = z.object({
  summary: z.string().describe("One or two sentences: does the diff do what the task and description say?"),
  findings: z.array(
    z.object({
      kind: z.enum(["claim_unsupported", "task_incomplete", "unrequested_change"]),
      file: z.string().describe("Path of the file the finding is about, or an empty string if none applies"),
      line: z.number().int().describe("New-side line number from the diff, or 0 if none applies"),
      message: z.string().describe("What is wrong, in one sentence"),
      evidence: z.string().describe("The exact claim, task sentence or diff line this is based on"),
    }),
  ),
});
export type IntentReport = z.infer<typeof IntentReport>;

const SYSTEM = `You check whether a code change does what it was supposed to do.

You get the task given to a coding agent, the pull request description the agent wrote, and the diff it produced. Report only these three kinds of problem:

- claim_unsupported: the description says something was done (added, fixed, tested, removed, refactored) and the diff does not show it.
- task_incomplete: the task asks for something and the diff does not do it, or does only part of it.
- unrequested_change: the diff changes behaviour the task did not ask for and the description does not mention. Ignore incidental edits that any implementation needs: imports, renames inside the changed code, formatting, tests for the requested change, lockfiles.

Do not review style, naming, performance or general code quality, and do not hunt for bugs. Deleted or skipped tests, removed assertions, swallowed errors and disabled checks are already reported by deterministic rules (listed under "Already reported"); do not repeat them.

Each finding must point at evidence you can quote: a sentence of the task or description, or a diff line. Use the new-side line number shown in the diff. Prefer no finding to a guess: if the diff plausibly does what was asked, report nothing. An empty findings list is a normal, good result.`;

/** Render the diff compactly with new-side line numbers, so findings can cite lines. */
export function renderDiff(files: FileChange[]): string {
  const out: string[] = [];
  for (const f of files) {
    const from = f.oldPath ? ` (renamed from ${f.oldPath})` : "";
    out.push(`### ${f.path} [${f.status}]${from}`);
    if (f.binary) {
      out.push("(binary)");
      continue;
    }
    for (const h of f.hunks) {
      out.push("@@");
      for (const l of h.lines) {
        if (l.kind === "+") out.push(`+ ${String(l.newLine).padStart(5)} | ${l.text}`);
        else if (l.kind === "-") out.push(`-       | ${l.text}`);
        else out.push(`  ${String(l.newLine).padStart(5)} | ${l.text}`);
      }
    }
  }
  return out.join("\n");
}

export interface IntentInput {
  files: FileChange[];
  task?: string;
  description?: string;
  alreadyReported: Finding[];
}

export function buildPrompt({ files, task, description, alreadyReported }: IntentInput): string {
  const diff = renderDiff(files);
  if (diff.length > MAX_DIFF_CHARS) {
    throw new SetupError(
      `the diff is ${diff.length.toLocaleString()} characters, above the ${MAX_DIFF_CHARS.toLocaleString()} the intent check sends; narrow it with --base/--head or ignore globs`,
    );
  }
  const reported = alreadyReported.length
    ? alreadyReported.map((f) => `- ${f.rule} ${f.file}${f.line ? `:${f.line}` : ""} ${f.message}`).join("\n")
    : "(none)";
  return [
    "<task>",
    task?.trim() || "(not given; judge against the description only)",
    "</task>",
    "",
    "<pull_request_description>",
    description?.trim() || "(not given; judge against the task only)",
    "</pull_request_description>",
    "",
    "<already_reported>",
    reported,
    "</already_reported>",
    "",
    "<diff>",
    diff || "(empty diff)",
    "</diff>",
  ].join("\n");
}

export function toFindings(report: IntentReport): Omit<Finding, "severity">[] {
  return report.findings.map((f) => ({
    rule: KIND_TO_RULE[f.kind],
    file: f.file || "(pull request)",
    line: f.line > 0 ? f.line : undefined,
    message: f.message,
    snippet: f.evidence || undefined,
  }));
}

export interface IntentOptions extends IntentInput {
  model: string;
  effort: Effort;
  /** Injected in tests; defaults to a real client. */
  client?: Pick<Anthropic, "beta">;
}

export interface IntentResult {
  summary: string;
  findings: Omit<Finding, "severity">[];
  model: string;
}

/** Ask Claude whether the diff matches the task and the pull request description. */
export async function checkIntent(opts: IntentOptions): Promise<IntentResult> {
  if (!opts.task?.trim() && !opts.description?.trim()) {
    throw new SetupError("the intent check needs --task, --task-file, --description or --description-file");
  }
  const prompt = buildPrompt(opts);

  const { default: AnthropicClient } = await import("@anthropic-ai/sdk");
  const { betaZodOutputFormat } = await import("@anthropic-ai/sdk/helpers/beta/zod");
  const client = opts.client ?? new AnthropicClient();

  let response;
  try {
    response = await client.beta.messages.parse({
      model: opts.model,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort: opts.effort, format: betaZodOutputFormat(IntentReport) },
      // If a safety classifier declines, the API retries on Anthropic's recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
  } catch (err) {
    if (err instanceof AnthropicClient.AuthenticationError) {
      throw new SetupError("Anthropic API authentication failed: set ANTHROPIC_API_KEY or run `ant auth login`");
    }
    if (err instanceof AnthropicClient.APIError) {
      throw new SetupError(`Anthropic API error${err.status ? ` ${err.status}` : ""}: ${err.message}`);
    }
    if (err instanceof AnthropicClient.AnthropicError) {
      throw new SetupError(`could not call the Anthropic API (${err.message}); set ANTHROPIC_API_KEY or run \`ant auth login\``);
    }
    throw err;
  }

  if (response.stop_reason === "refusal") {
    throw new SetupError("the model declined to review this diff; run without --intent");
  }
  if (response.stop_reason === "max_tokens") {
    throw new SetupError("the intent report was cut off at max_tokens; narrow the diff");
  }
  const parsed = response.parsed_output;
  if (!parsed) throw new SetupError("the model returned no readable intent report");
  return { summary: parsed.summary, findings: toFindings(parsed), model: response.model };
}
