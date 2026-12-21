export { parseUnifiedDiff, addedFile } from "./diff.js";
export { runRules, type Result } from "./engine.js";
export { collectChanges, resolveBase, repoRoot, SetupError, type DiffTarget } from "./git.js";
export { loadConfig, defaultConfig } from "./config.js";
export { render, type Format } from "./report.js";
export { RULES } from "./rules.js";
export type * from "./types.js";
