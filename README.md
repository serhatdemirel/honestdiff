# honestdiff

Catch what AI coding agents hide in a diff.

Agents under pressure to "make the tests pass" sometimes take the short way: delete a failing test, add `.skip`, drop an assertion, wrap the error in an empty `catch`, or sprinkle `@ts-ignore`. The diff looks green. honestdiff reads the diff and reports these moves.

The checks are plain rules, not an LLM, so the agent that wrote the code cannot argue its way past them. It can only undo the move or explain it.

```
honestdiff: FAIL · base main@1a2b3c4 vs working tree · 4 files · 3 errors, 2 warnings
  error   src/old.test.ts            test file deleted            test-deleted
  error   src/sum.test.ts:1          test skipped                 test-skipped
  error   src/sum.test.ts:3          1 assertion removed (−2 +1)  assertions-removed
  warning src/new.ts:1               type check disabled          checks-suppressed
  warning src/api.ts:42              error caught and ignored     error-swallowed
```

## Use

```sh
npx honestdiff check                 # current branch + uncommitted work vs main
npx honestdiff check --base develop
npx honestdiff check --head HEAD     # committed work only (CI)
npx honestdiff check --scope "src/auth/**"   # report files outside the task
npx honestdiff check --format md     # for a PR comment
npx honestdiff rules                 # list the rules
```

Formats: `text` (default), `md`, `json`, `agent` (short, for a coding agent to act on).

Exit codes: `0` pass, `1` findings at or above `--fail-on` (default `error`), `2` setup error.

## Rules

| Rule | Level | Catches |
|---|---|---|
| `test-deleted` | error | A test file was deleted |
| `test-skipped` | error | `.skip`, `xit`, `.only`, `@pytest.mark.skip`, `@Disabled`, `t.Skip`, `XCTSkip`, … |
| `assertions-removed` | error | A test file lost more assertions than it gained |
| `assertions-weakened` | warning | `toEqual(…)` replaced by `toBeDefined()` and similar |
| `checks-suppressed` | warning | `@ts-ignore`, `as any`, `eslint-disable`, `# type: ignore`, `# noqa`, `nolint`, … |
| `error-swallowed` | warning | Empty `catch`, `.catch(() => {})`, `except: pass`, `try?`, empty `if err != nil` |
| `guard-config-changed` | warning | CI workflows, lint/type/test config, `test` scripts in `package.json` |
| `out-of-scope` | warning | Files outside `--scope` (only when a scope is given) |

## Config

`honestdiff.config.json` (or `.honestdiff.json`) at the repo root:

```json
{
  "base": "main",
  "scope": ["src/**"],
  "ignore": ["src/generated/**"],
  "rules": { "checks-suppressed": "error", "guard-config-changed": "off" },
  "failOn": "error"
}
```

Lockfiles, `node_modules`, `dist`, `build` and `vendor` are always ignored.

## Develop

```sh
npm install
npm test
npm run build
```

Requires Node 20+ and git.

## License

Apache-2.0
