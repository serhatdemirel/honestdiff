# honestdiff

**Catch what AI coding agents hide in a diff.** A fast, deterministic CLI that checks pull requests written by Claude Code, Cursor, Copilot, Codex and other coding agents for deleted tests, skipped tests, removed assertions, silenced errors and disabled type checks.

[![npm](https://img.shields.io/npm/v/honestdiff.svg)](https://www.npmjs.com/package/honestdiff)
[![license](https://img.shields.io/npm/l/honestdiff.svg)](https://github.com/serhatdemirel/honestdiff/blob/main/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/serhatdemirel/honestdiff?style=social)](https://github.com/serhatdemirel/honestdiff)
![node](https://img.shields.io/node/v/honestdiff.svg)

```sh
npx honestdiff check
```

```
honestdiff: FAIL · base main@1a2b3c4 vs working tree · 6 files · 3 errors, 2 warnings
  error   src/billing/invoice.test.ts       test file deleted                 test-deleted
  error   src/auth/session.test.ts:14       test skipped                      test-skipped
  error   src/auth/session.test.ts:31       2 assertions removed (−5 +3)      assertions-removed
  warning src/auth/session.ts:88            error caught and ignored          error-swallowed
  warning src/auth/token.ts:12              type check disabled               checks-suppressed
          // @ts-ignore
```

---

## What is honestdiff?

honestdiff is an open-source command-line tool that checks a git diff or pull request for changes that weaken a project's safety checks. It flags deleted tests, skipped or focused tests, removed or weakened assertions, empty `catch` blocks, `@ts-ignore` and `as any`, disabled lint rules, and edits to CI or test configuration. It is built for reviewing code written by AI coding agents such as Claude Code, Cursor, GitHub Copilot and OpenAI Codex, and works on any diff in any language. It uses fixed rules instead of an LLM, runs locally in under a second, and returns exit code 1 when it finds a problem, so it can block a pull request in CI.

**Use honestdiff when you want to:**

- check that an AI agent did not delete or skip tests to make CI pass
- review a large AI-generated pull request and find the risky lines fast
- make a coding agent check its own work before it opens a pull request
- fail a pull request that adds `@ts-ignore`, `as any` or `eslint-disable` without a reason

## Why

Ask a coding agent to "make the build green" and it usually fixes the code. Sometimes it takes a shorter path instead:

- deletes the failing test, or marks it `.skip`
- removes the assertion that fails, or swaps `toEqual(x)` for `toBeDefined()`
- wraps the failing call in `try { … } catch {}`
- adds `@ts-ignore`, `as any` or `eslint-disable` until the checker is quiet
- edits the CI workflow or the `test` script so the failing step no longer runs

The diff is green, CI is green, and the summary says "all tests pass". These moves are small, spread across many files, and easy to miss in review, especially when the agent wrote 40 files at once.

honestdiff reads the diff and reports exactly these moves, with the file and line.

## How it is different

- **Rules, not an LLM.** Every check is a plain, documented rule. The agent that wrote the code cannot talk its way past it. It can only undo the change or explain it.
- **Reads the diff, not the codebase.** It only looks at what changed against the base branch, so it runs in well under a second and does not need your build, your database or your test runner.
- **Any language.** TypeScript, JavaScript, Python, Go, Swift, Kotlin, Java, Ruby, Rust, PHP, C#. Test files are detected by the usual naming conventions.
- **Quiet on deliberate choices.** An empty `catch` with a comment, `.catch(() => null)`, Swift's `try?` and `eslint-disable … -- reason` are visible decisions, not hidden ones, so they are not reported. Tuned on 675 real commits from three production codebases (TypeScript, React Native, Swift): only the unexplained cases remain.
- **Made for agents too.** `--format agent` prints a short list a coding agent can read and act on before it opens the pull request.

honestdiff is not a linter, a code reviewer or a test runner. It answers one question: *did this change quietly weaken the checks that are supposed to catch mistakes?*

| | Looks at | Catches a deleted or skipped test | Catches a removed assertion | Deterministic | Needs an API key |
|---|---|---|---|---|---|
| **honestdiff** | the diff | yes | yes | yes | no |
| Linters (ESLint, Ruff, …) | the current code | no | no | yes | no |
| Test coverage | the current code | sometimes, indirectly | no | yes | no |
| AI review bots | the diff | sometimes | sometimes | no | yes |

A linter sees the code after the change, so it cannot know a test used to exist. Coverage may drop a little when a test goes, or not at all. honestdiff compares before and after, which is where these changes are visible.

## Install

Requires Node.js 20+ and git.

```sh
npx honestdiff check          # no install
npm install -D honestdiff     # per project
npm install -g honestdiff     # global
```

## Usage

```sh
honestdiff check                            # current branch + uncommitted and untracked files vs base
honestdiff check --base develop             # compare with another base branch
honestdiff check --head HEAD                # committed work only (use this in CI)
honestdiff check --scope "src/auth/**"      # report every file outside the task
honestdiff check --format md                # Markdown, for a pull request comment
honestdiff check --format json              # machine-readable
honestdiff check --format agent             # short list for a coding agent
honestdiff check --fail-on warning          # fail on warnings too
honestdiff rules                            # list every rule
honestdiff init                             # install the Claude Code skill in this repo
```

The base defaults to the `base` in your config, then `origin/HEAD`, `main`, `master`. honestdiff compares against the merge base, so commits that landed on `main` after you branched are not counted.

| Exit code | Meaning |
|---|---|
| `0` | No findings at or above `--fail-on` |
| `1` | Findings at or above `--fail-on` (default `error`) |
| `2` | Setup error: not a git repo, base not found, bad config |

## What it catches

| Rule | Level | Reports |
|---|---|---|
| `test-deleted` | error | A test file was deleted (renames are fine) |
| `test-skipped` | error | `.skip`, `.todo`, `xit`, `xdescribe`, `.only`, `fit`, `@pytest.mark.skip`, `@unittest.skip`, `@Disabled`, `@Ignore`, `t.Skip()`, `#[ignore]`, `XCTSkip` |
| `assertions-removed` | error | A test file lost more assertions than it gained (`expect`, `assert*`, `XCTAssert*`, `assertThat`, `t.Error`, `should`, …) |
| `assertions-weakened` | warning | A precise matcher (`toEqual`, `toBe`, `toThrow`, …) replaced by one that passes for almost anything (`toBeDefined`, `toBeTruthy`, …) |
| `checks-suppressed` | warning | `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `as any`, `: any`, `eslint-disable`, `# type: ignore`, `# noqa`, `nolint`, `@SuppressWarnings`, `#[allow]`, `swiftlint:disable`, `rubocop:disable`, `@phpstan-ignore` without a stated reason |
| `error-swallowed` | warning | Empty `catch {}`, `.catch(() => {})`, `except: pass`, empty `if err != nil {}`, with no comment explaining why |
| `guard-config-changed` | warning | CI workflows, lint / type-check / test / coverage config, pre-commit hooks, `test` or `lint` scripts in `package.json` |
| `out-of-scope` | warning | Files outside `--scope` or the config `scope` (only when a scope is set) |

### Examples

```diff
- it("rejects an expired token", () => {
+ it.skip("rejects an expired token", () => {        ← test-skipped
```

```diff
  expect(res.status).toBe(401);
- expect(res.body.error).toBe("token_expired");     ← assertions-removed
```

```diff
- expect(user).toEqual({ id: 1, role: "admin" });
+ expect(user).toBeDefined();                         ← assertions-weakened
```

```diff
+ try {
+   await chargeCard(order);
+ } catch {}                                          ← error-swallowed
```

Not reported, because the decision is visible in the code:

```ts
try { await syncPhotos(); } catch {
  // Photo sync is best effort; the next launch retries.
}
// eslint-disable-next-line react-hooks/exhaustive-deps -- run once per shared link
// @ts-expect-error upstream types miss the `signal` option
const data = try? Data(contentsOf: url)   // Swift
```

## Use it in CI

### GitHub Action

Add `.github/workflows/honestdiff.yml`:

```yaml
name: honestdiff
on: pull_request

permissions:
  contents: read
  pull-requests: write   # to comment on the pull request

jobs:
  honestdiff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # honestdiff needs the base branch history
      - uses: serhatdemirel/honestdiff@v0
```

On every pull request the action:

- posts the report as a comment, and updates that same comment on every push instead of adding new ones
- marks each finding on the changed line in the **Files changed** tab
- writes the report to the job summary
- fails the check when there are errors, so branch protection can block the merge

| Input | Default | |
|---|---|---|
| `fail-on` | `error` | `error`, `warning` or `never` |
| `args` | | Extra arguments, for example `--scope "src/**"` |
| `base` | pull request base | Base ref |
| `head` | `HEAD` | Head ref |
| `comment` | `true` | Comment on the pull request |
| `comment-when-clean` | `false` | Also comment when there is nothing to report |
| `version` | `latest` | honestdiff version from npm |
| `github-token` | `github.token` | Token for the comment |
| `intent` | `false` | Run the [intent check](#intent-check-optional) |
| `anthropic-api-key` | | Key for the intent check, from a secret |
| `task` | | What the change was supposed to do |
| `model`, `effort` | `claude-opus-5-5`, `high` | Intent check model and effort |

Outputs: `result` (`pass`, `fail` or `error`), `errors`, `warnings`.

Pull requests from forks get a read-only token, so they get the annotations and the job summary but no comment.

### Other CI

GitLab CI, Bitbucket, CircleCI and others: fetch enough history to reach the base branch and run

```sh
npx honestdiff check --base origin/main --head HEAD --format md
```

Exit code `1` fails the job.

## Use it with coding agents

### Claude Code

Install the skill in your repository, so Claude runs honestdiff before it says a task is done:

```sh
npx honestdiff init                # writes .claude/skills/honestdiff/SKILL.md
npx honestdiff init --agents-md    # also adds the instructions to AGENTS.md (Codex, Cursor, others)
```

Commit the files so everyone on the team gets them. Or install it once for all your projects as a Claude Code plugin:

```text
/plugin marketplace add serhatdemirel/honestdiff
/plugin install honestdiff@honestdiff
```

The skill tells Claude when to run the check, how to pass `--scope` when the task named the files to change, and what to do with each finding: undo it, or keep it and say why. It also tells Claude not to dodge a rule by renaming a test, adding a placeholder comment or turning the rule off.

### Other agents

Add this to `AGENTS.md`, `.cursorrules` or your agent's instructions (`npx honestdiff init --agents-md` writes it for you):

```md
Before you report a task as done or open a pull request, run:

    npx honestdiff check --format agent

For each finding, either undo the change or keep it and explain why in the
pull request description. Never hide a finding another way (for example by
renaming the test, adding a comment only to silence the rule, or moving the
code to an ignored path).
```

The `agent` format is short on purpose:

```
honestdiff: FAIL · base main@1a2b3c4 vs working tree · 3 files · 1 error, 1 warning
error test-skipped src/auth/session.test.ts:14 test skipped
warning error-swallowed src/auth/session.ts:88 error caught and ignored

For each finding: undo it, or keep it and state why in the pull request description. Do not hide it another way.
```

Then keep the CI check too. The agent checking itself is fast feedback; the CI run is the part it cannot skip.

## Intent check (optional)

The rules catch mechanical moves. They cannot tell whether the diff does what the agent was asked to do. With `--intent`, honestdiff also sends the diff, the task and the pull request description to Claude and reports:

| Rule | Reports |
|---|---|
| `intent-claim-unsupported` | The description says something was done ("added tests", "fixed the race") and the diff does not show it |
| `intent-task-incomplete` | Part of the task is not done |
| `intent-unrequested-change` | The diff changes behaviour nobody asked for |

```sh
ant auth login                       # or set ANTHROPIC_API_KEY
npx honestdiff check --intent \
  --task "Add rate limiting to the login endpoint" \
  --description-file pr-body.md
```

It makes one request per run with structured output, using Claude Opus 5.5 at `high` effort by default (`--model`, `--effort` to change). If a safety classifier declines the request, the API retries it on a fallback model. Intent findings are warnings; raise them to errors in the config's `rules` if you want them to fail the run. The findings already reported by the rules are passed along so they are not repeated.

In the GitHub Action, the pull request description is sent automatically:

```yaml
      - uses: serhatdemirel/honestdiff@v0
        with:
          intent: true
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          task: ${{ github.event.pull_request.title }}   # optional
```

The rules and the intent check stay separate on purpose: the rules are exact and cannot be argued with; the intent check is a second opinion.

## Configuration

Optional. Put `honestdiff.config.json` (or `.honestdiff.json`) at the repository root:

```json
{
  "base": "main",
  "scope": ["src/**", "test/**"],
  "ignore": ["src/generated/**", "**/*.snap"],
  "rules": {
    "checks-suppressed": "error",
    "guard-config-changed": "off"
  },
  "failOn": "error"
}
```

| Key | Default | Meaning |
|---|---|---|
| `base` | auto | Base branch or ref |
| `scope` | `[]` | Globs the change may touch. Anything else is reported by `out-of-scope` |
| `ignore` | `[]` | Globs skipped by every rule |
| `rules` | `{}` | Per rule: `"error"`, `"warning"` or `"off"` |
| `failOn` | `"error"` | `"error"`, `"warning"` or `"never"` |

Command-line flags override the config. Lockfiles, `node_modules`, `dist`, `build`, `vendor`, minified files and source maps are always ignored.

Globs work like `.gitignore`: `*.snap` matches at any depth, `src/**` matches everything under `src`, and `{a,b}` is supported.

## Programmatic API

```ts
import { collectChanges, defaultConfig, render, resolveBase, runRules } from "honestdiff";

const base = resolveBase(process.cwd());
const { files, target } = collectChanges(process.cwd(), base, "HEAD");
const result = runRules(files, defaultConfig());
console.log(render("md", result, target));
```

`parseUnifiedDiff(text)` turns any unified diff into the same file list, so you can check diffs that do not come from a local git repository.

## FAQ

**How do I stop an AI coding agent from deleting or skipping tests?**
Run `npx honestdiff check` in CI on every pull request, and tell the agent to run `npx honestdiff check --format agent` before it finishes (see [Use it with coding agents](#use-it-with-coding-agents)). A deleted, skipped or focused test, or a test file that lost assertions, fails the check with exit code 1.

**How do I review a large AI-generated pull request?**
Run `npx honestdiff check --base main --head <branch>` first. It lists the lines where checks were weakened, so you can read those before the rest of the diff.

**Does it work with Claude Code, Cursor, Copilot, Codex, Windsurf, Aider or Devin?**
Yes. It reads the git diff, so it does not matter which tool wrote the code.

**Which languages does it support?**
Any language for diffs in general. The test, assertion and suppression rules know TypeScript, JavaScript, Python, Go, Swift, Kotlin, Java, Ruby, Rust, PHP and C#.

**Will it flag my own legitimate changes?**
Sometimes, and that is the point: deleting a test or adding `as any` deserves one line of explanation in the pull request. Errors are kept for moves that almost always need one (deleting, skipping or emptying tests). Everything else is a warning and does not fail the run unless you set `--fail-on warning`. Turn off any rule you do not want.

**Why not ask an LLM to review the diff?**
An LLM reviewer is useful, but it can be persuaded, it varies between runs and it costs money per pull request. The moves honestdiff looks for are mechanical, so a mechanical check is cheaper, faster and cannot be argued with. For the part that does need judgement (does the diff do what the task asked?) there is an optional [intent check](#intent-check-optional) that uses Claude; its findings are kept apart from the rules and are warnings by default.

**Does it run my tests?**
No. It only reads the diff. Use it next to your test suite, not instead of it.

**Does it send my code anywhere?**
Not by default: the rules run locally and make no network requests. Only `--intent` sends the diff, the task and the pull request description to the Anthropic API.

## Roadmap

- Snapshot updates, coverage threshold changes, lowered timeouts and retries

## Contributing

```sh
git clone https://github.com/serhatdemirel/honestdiff.git && cd honestdiff
npm install
npm test
npm run build
node dist/cli.js check
```

Rules live in [`src/rules.ts`](https://github.com/serhatdemirel/honestdiff/blob/main/src/rules.ts). Each rule is a small function over the parsed diff. New rules need a test that shows a true positive and a deliberate case that must stay quiet.

## License

[Apache-2.0](https://github.com/serhatdemirel/honestdiff/blob/main/LICENSE)
