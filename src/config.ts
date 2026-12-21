import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SetupError } from "./git.js";
import type { Config, Severity } from "./types.js";

export const CONFIG_FILES = ["honestdiff.config.json", ".honestdiff.json"];

const SEVERITIES = new Set(["error", "warning", "off"]);

export function defaultConfig(): Config {
  return { scope: [], ignore: [], rules: {}, failOn: "error" };
}

/** Read the repo's config file, if any, and validate its shape. */
export function loadConfig(root: string): Config {
  const cfg = defaultConfig();
  const file = CONFIG_FILES.map((f) => join(root, f)).find((p) => existsSync(p));
  if (!file) return cfg;

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new SetupError(`${file}: invalid JSON (${(e as Error).message})`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SetupError(`${file}: expected an object`);
  const r = raw as Record<string, unknown>;

  const strings = (key: string): string[] => {
    const v = r[key];
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
      throw new SetupError(`${file}: "${key}" must be an array of strings`);
    }
    return v;
  };

  if (r.base !== undefined) {
    if (typeof r.base !== "string") throw new SetupError(`${file}: "base" must be a string`);
    cfg.base = r.base;
  }
  cfg.scope = strings("scope");
  cfg.ignore = strings("ignore");

  if (r.rules !== undefined) {
    if (!r.rules || typeof r.rules !== "object") throw new SetupError(`${file}: "rules" must be an object`);
    for (const [id, sev] of Object.entries(r.rules)) {
      if (typeof sev !== "string" || !SEVERITIES.has(sev)) {
        throw new SetupError(`${file}: rules.${id} must be "error", "warning" or "off"`);
      }
      cfg.rules[id] = sev as Severity | "off";
    }
  }
  if (r.failOn !== undefined) {
    if (r.failOn !== "error" && r.failOn !== "warning" && r.failOn !== "never") {
      throw new SetupError(`${file}: "failOn" must be "error", "warning" or "never"`);
    }
    cfg.failOn = r.failOn;
  }
  return cfg;
}
