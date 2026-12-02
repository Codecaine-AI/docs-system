import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Data, Effect } from "effect";
import policy from "./environment.json";

/** A safety check of the isolation preflight failed: the capture must not start. */
export class PreflightFailure extends Data.TaggedError("PreflightFailure")<{ readonly message: string }> {}

export const repo = resolve(import.meta.dir, "../..");
const classified = new Set(Object.entries(policy).filter(([key]) => key !== "notEnv")
  .flatMap(([, values]) => Array.isArray(values) ? values : Object.keys(values)));
const helperExceptions = new Set(policy.notEnv);

// Helper calls use a broad pattern on purpose. Review false hits in the class table.
function unclassifiedReads(source: string, file: string): string[] {
  const reads = new Set<string>();
  const collect = (pattern: RegExp) => {
    for (const match of source.matchAll(pattern)) reads.add(match[1]);
  };
  collect(/\benv\s*\??\.\s*([A-Z][A-Z0-9_]*)\b/g);
  collect(/\b(?:env|environ)\s*(?:\?\.)?\s*\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g);
  collect(/\b(?:getenv|environ\.get|codecaineEnv|env)\(\s*["']([A-Z][A-Z0-9_]*)["']/g);
  // Effect Config reads, and the docs-mcp helpers that wrap one Config read of a named variable.
  collect(/\bConfig\.[A-Za-z]+\(\s*["']([A-Z][A-Z0-9_]*)["']/g);
  collect(/\b(?:setting|optionalSetting|envSetting)\(\s*["']([A-Z][A-Z0-9_]*)["']/g);
  for (const [, alias] of source.matchAll(/\b(?:const|let)\s+([A-Za-z_]\w*)\s*=\s*(?:Bun|process)\.env\s*[;\n]/g)) {
    collect(new RegExp(`\\b${alias}\\s*\\??\\.\\s*([A-Z][A-Z0-9_]*)\\b`, "g"));
    collect(new RegExp(`\\b${alias}\\s*\\[\\s*["']([A-Z][A-Z0-9_]*)["']\\s*\\]`, "g"));
  }
  for (const [, fields] of source.matchAll(/\{([^{}]+)\}\s*=\s*(?:(?:process|Bun)\.)?env\b/g)) {
    for (const field of fields.split(",")) {
      const name = field.trim().match(/^([A-Z][A-Z0-9_]*)\b/);
      if (name) reads.add(name[1]);
    }
  }
  for (const [, key] of source.matchAll(/\benv\s*\[\s*(\w+)\s*\]/g)) {
    const declaration = source.match(new RegExp(`\\bconst\\s+${key}\\s*=\\s*["']([A-Z][A-Z0-9_]*)["']`));
    if (declaration) reads.add(declaration[1]);
  }
  // Dynamic lookups in tests and config loaders often take their keys from literal arrays.
  if (/\benv\s*\[\s*\w+\s*\]/.test(source)) {
    collect(/["']([A-Z][A-Z0-9_]*_[A-Z0-9_]+)["']/g);
    for (const [, values] of source.matchAll(/(?:=|of)\s*\[([^\[\]]+)\]/g)) {
      for (const [, name] of values.matchAll(/["']([A-Z][A-Z0-9_]*)["']/g)) {
        if (!helperExceptions.has(name)) reads.add(name);
      }
    }
  }
  // A concatenation, call, or template lookup needs review before it can conceal a new name.
  for (const [, expression] of source.matchAll(/\benv\s*(?:\?\.)?\[([^\]\n]+)\]/g)) {
    const key = expression.trim();
    if (!/^(?:\w+|["'`][A-Z][A-Z0-9_]*["'`])$/.test(key)) reads.add(`unresolved env[${key}]`);
  }
  if (file.endsWith(".sh")) collect(/\$\{?([A-Z][A-Z0-9_]*)\b/g);
  for (const [, name] of source.matchAll(/\b\w+\(\s*["']([A-Z][A-Z0-9_]*)["']/g)) {
    if (!helperExceptions.has(name)) reads.add(name);
  }
  return [...reads].filter(name => !classified.has(name));
}

const excluded = new Set(["node_modules", ".git", "dist", "coverage", "test-results", "playwright-report", "external"]);
export const checkSourceEffect = Effect.fn("checkSource")(function* (root = repo) {
  const missing: string[] = [];
  function visit(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (relative(root, path) === "packages/docs-workbench/web/dist-static") continue;
      if (excluded.has(item.name) || item.name.startsWith(".")) continue;
      if (item.isDirectory()) visit(path);
      if (!item.isFile() || !/\.(?:[cm]?[jt]sx?|py|sh|baml)$/.test(item.name)) continue;
      const file = relative(root, path);
      if (/^scripts\/untangle\/preflight(?:-scan|\.test)?\.ts$/.test(file)) continue;
      for (const name of unclassifiedReads(readFileSync(path, "utf8"), file)) missing.push(`${file}: ${name}`);
    }
  }
  visit(root);
  if (missing.length) return yield* new PreflightFailure({ message: "Unclassified environment reads\n" + missing.join("\n") });
});

/** Throws the PreflightFailure when a source file reads an env var that has no class. */
export function checkSource(root = repo): void {
  Effect.runSync(checkSourceEffect(root));
}
