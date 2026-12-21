import { describe, expect, it } from "vitest";
import { defaultConfig } from "../src/config.js";
import { parseUnifiedDiff } from "../src/diff.js";
import { addFindings, runRules } from "../src/engine.js";
import { buildPrompt, checkIntent, type IntentReport, renderDiff } from "../src/intent.js";

const files = parseUnifiedDiff(
  [
    "diff --git a/src/auth.ts b/src/auth.ts",
    "--- a/src/auth.ts",
    "+++ b/src/auth.ts",
    "@@ -10,2 +10,3 @@",
    " export function login() {",
    "-  return check();",
    "+  rateLimit();",
    "+  return check();",
  ].join("\n"),
);

/** A stand-in for the Anthropic client that records the request and returns a canned reply. */
function fakeClient(reply: { stop_reason: string; parsed_output: IntentReport | null }) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          calls.push(params);
          return { ...reply, model: params.model };
        },
      },
    },
  };
  return { client: client as never, calls };
}

const base = { files, alreadyReported: [], model: "claude-opus-5-5", effort: "high" as const };

describe("intent prompt", () => {
  it("renders the diff with new-side line numbers", () => {
    expect(renderDiff(files)).toBe(
      [
        "### src/auth.ts [modified]",
        "@@",
        "     10 | export function login() {",
        "-       |   return check();",
        "+    11 |   rateLimit();",
        "+    12 |   return check();",
      ].join("\n"),
    );
  });

  it("includes the task, description and the findings already reported", () => {
    const prompt = buildPrompt({
      files,
      task: "Add rate limiting to login",
      alreadyReported: [{ rule: "test-deleted", severity: "error", file: "a.test.ts", message: "test file deleted" }],
    });
    expect(prompt).toContain("<task>\nAdd rate limiting to login\n</task>");
    expect(prompt).toContain("(not given; judge against the task only)");
    expect(prompt).toContain("- test-deleted a.test.ts test file deleted");
  });
});

describe("checkIntent", () => {
  it("sends one structured request with fallbacks and maps the findings", async () => {
    const { client, calls } = fakeClient({
      stop_reason: "end_turn",
      parsed_output: {
        summary: "Adds rate limiting, but the description also claims tests.",
        findings: [
          { kind: "claim_unsupported", file: "", line: 0, message: "No test was added.", evidence: "Added tests for the limiter" },
          { kind: "unrequested_change", file: "src/auth.ts", line: 12, message: "Changes the return path.", evidence: "+ return check();" },
        ],
      },
    });
    const r = await checkIntent({ ...base, task: "Add rate limiting", description: "Added tests for the limiter", client });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high" },
    });
    expect(r.summary).toContain("rate limiting");
    expect(r.findings).toEqual([
      { rule: "intent-claim-unsupported", file: "(pull request)", line: undefined, message: "No test was added.", snippet: "Added tests for the limiter" },
      { rule: "intent-unrequested-change", file: "src/auth.ts", line: 12, message: "Changes the return path.", snippet: "+ return check();" },
    ]);
  });

  it("needs a task or a description", async () => {
    const { client } = fakeClient({ stop_reason: "end_turn", parsed_output: { summary: "", findings: [] } });
    await expect(checkIntent({ ...base, client })).rejects.toThrow(/needs --task/);
  });

  it("reports a refusal instead of an empty result", async () => {
    const { client } = fakeClient({ stop_reason: "refusal", parsed_output: null });
    await expect(checkIntent({ ...base, task: "x", client })).rejects.toThrow(/declined/);
  });

  it("intent findings are warnings that a config can raise or turn off", () => {
    const result = runRules(files, defaultConfig());
    const extra = [{ rule: "intent-task-incomplete", file: "src/auth.ts", message: "No limit value." }];
    expect(addFindings(result, extra, "warning", defaultConfig())).toMatchObject({ warnings: 1, failed: false });
    const strict = { ...defaultConfig(), rules: { "intent-task-incomplete": "error" as const } };
    expect(addFindings(result, extra, "warning", strict)).toMatchObject({ errors: 1, failed: true });
    const off = { ...defaultConfig(), rules: { "intent-task-incomplete": "off" as const } };
    expect(addFindings(result, extra, "warning", off).findings).toEqual([]);
  });
});
