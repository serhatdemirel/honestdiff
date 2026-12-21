---
name: honestdiff
description: Check your own diff for weakened safety checks before you say a coding task is done, commit, or open a pull request. Run it after any change that touched tests, error handling, types, lint or CI config, and whenever you made tests pass. Also use it when asked to review a pull request or branch for deleted or skipped tests, removed assertions, swallowed errors or disabled checks.
---

# honestdiff

honestdiff reads the git diff against the base branch and reports changes that make checks weaker: deleted or skipped tests, removed or weakened assertions, empty `catch` blocks, `@ts-ignore` / `as any` / `eslint-disable` without a reason, and edits to CI or test config. Its rules are fixed; you cannot argue with them, only undo the change or explain it.

## When to run it

- Before you tell the user a task is done.
- Before you commit or open a pull request.
- After you got a failing test or type check to pass.
- When the user asks you to review a branch or pull request.

## How to run it

```sh
npx honestdiff check --format agent
```

This compares the working tree (uncommitted and untracked files included) with the merge base of `main`/`master`. Add `--base <branch>` if the work branched from somewhere else.

If the task named the files or folders to change, pass them as scope so unrelated edits show up:

```sh
npx honestdiff check --format agent --scope "src/auth/**" --scope "test/auth/**"
```

To review a pull request branch without checking it out, compare refs: `npx honestdiff check --base origin/main --head origin/<branch> --format agent`.

## What to do with the findings

Exit code `0` means nothing at error level. Exit code `1` means errors. Exit code `2` is a setup problem (no git repo, base not found): fix the command, do not skip the check.

For every finding, do one of two things:

1. **Undo it.** Restore the test, put the assertion back, handle the error, fix the type instead of silencing it. Then run honestdiff again.
2. **Keep it and say why.** Only when the change is truly needed: a test for removed behaviour, a suppression for a known upstream bug. Tell the user in your summary, and in the pull request description, which finding you kept and why. For suppressions, put the reason in the code too (`// eslint-disable-next-line rule -- reason`, `// @ts-expect-error reason`), which honestdiff accepts.

Never make a finding disappear another way. Do not rename or move a test file to dodge `test-deleted`, add a placeholder comment to an empty `catch` only to silence `error-swallowed`, add a dummy assertion, add ignore globs to `honestdiff.config.json`, or turn rules off, unless the user asked for exactly that.

Warnings do not fail the run, but read them all. A warning you cannot explain is a bug you are about to hand over.

## Reporting

End your summary with one line, for example:

- `honestdiff: PASS`
- `honestdiff: 1 warning kept: src/api.ts:42 error-swallowed (best-effort cache write, failure is logged upstream)`
