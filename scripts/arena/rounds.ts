// bun scripts/arena/rounds.ts pin BASE
// bun scripts/arena/rounds.ts record BASE 01 0
// bun scripts/arena/rounds.ts seal BASE
import { createHash } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Schema } from "effect";
import { attempt, runScript } from "../lib/script-failure";

const ids = Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(2, "0"));
const models = ["astra", "neon"] as const;
type Model = typeof models[number];
const maxFixes = 2;
const checker = "scripts/arena/check.ts";
const hashes = Schema.Record(Schema.String, Schema.String);
const jobInfo = Schema.Struct({
  model: Schema.NonEmptyString,
  effort: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
  attempts: Schema.NonEmptyArray(Schema.Struct({ taskId: Schema.NonEmptyString, status: Schema.NonEmptyString })),
});
const report = Schema.Struct({ readable: Schema.Boolean, findings: Schema.Array(Schema.Unknown) });

function bytes(path: string) {
  if (!lstatSync(path).isFile()) throw new Error(`Expected a regular file at ${path}`);
  return readFileSync(path);
}

function json(path: string): unknown {
  return JSON.parse(bytes(path).toString());
}

function sha(data: Buffer | string) {
  return createHash("sha256").update(data).digest("hex");
}

function files(root: string, prefix = ""): string[] {
  const dir = join(root, prefix);
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a directory at ${dir}`);
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(prefix, name);
    return lstatSync(join(root, path)).isDirectory() ? files(root, path) : [path];
  });
}

function inventory(root: string, names = files(root)) {
  return Object.fromEntries(names.map(path => [path, sha(bytes(join(root, path)))]));
}

function pins(base: string) {
  const inputs = Schema.decodeUnknownSync(hashes)(json(join(base, "inputs.sha256.json")));
  const actual = inventory(base, ["frozen", "originals", "rules"].flatMap(dir => files(base, dir)));
  for (const path of new Set([...Object.keys(inputs), ...Object.keys(actual)])) {
    if (actual[path] !== inputs[path]) throw new Error(`Input mismatch at ${path}`);
  }
  const packages = [
    "packages/docs-model", "packages/docs-style", "packages/docs-server", "packages/docs-mcp",
    "node_modules/@codecaine-ai/canvas", "node_modules/@codecaine-ai/sequence",
  ];
  const sources = inventory(".", [checker, ...packages.flatMap(pkg =>
    files(".", join(pkg, "src")).filter(path => !path.endsWith(".test.ts")),
  )]);
  return { inputs, sources, bun: Bun.version };
}

function write(path: string, data: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const fd = openSync(path, "wx", 0o400);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncDir(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function freezeTree(path: string) {
  for (const child of readdirSync(path, { withFileTypes: true })) {
    if (child.isDirectory()) freezeTree(join(path, child.name));
  }
  chmodSync(path, 0o500);
  syncDir(path);
}

// Publish a complete, nonempty directory once. A competing rename cannot replace it.
function publish(path: string, build: (tmp: string) => void) {
  if (existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = mkdtempSync(path + ".tmp-");
  try {
    build(tmp);
    try {
      renameSync(tmp, path);
    } catch (error) {
      if (!existsSync(path)) throw error;
      // Another process published the same pair or pins first.
    }
    freezeTree(path);
    syncDir(dirname(path));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function saveOnce(path: string, data: unknown) {
  const content = JSON.stringify(data, null, 2) + "\n";
  publish(dirname(path), tmp => write(join(tmp, basename(path)), content));
  if (bytes(path).toString() !== content) throw new Error(`Changed after recording: ${path}`);
  return sha(content);
}

function snapshot(base: string, id: string, round: number, model: Model, tmp: string, inputs: Record<string, string>) {
  const job = join(base, "jobs", id, model, String(round));
  const output = join(tmp, model);
  const copies: Record<string, string> = { "source.txt": `frozen/${id}.txt` };
  const original = `originals/${id}/`;
  for (const path of Object.keys(inputs)) {
    if (path.startsWith("rules/")) copies[path.slice(6)] = path;
    if (path.startsWith(original)) {
      copies[join("original", path.slice(original.length))] = path;
    }
  }
  for (const [copy, source] of Object.entries(copies)) {
    if (sha(bytes(join(job, copy))) !== inputs[source]) throw new Error(`Input mismatch at ${job}/${copy}`);
  }
  const metadata = bytes(join(job, "attempt.json"));
  const info = Schema.decodeUnknownSync(jobInfo)(JSON.parse(metadata.toString()));
  const expected = model === "astra" ? "gpt-6.3-astra" : "gemini-4-neon";
  if (info.model !== expected || info.effort !== "high") throw new Error(`Wrong writer settings at ${job}`);
  write(join(output, "attempt.json"), metadata);
  write(join(output, "bundle/doc.json"), bytes(join(job, "draft.json")));
  if (existsSync(join(job, "assets"))) {
    for (const file of files(job, "assets")) write(join(output, "bundle", file), bytes(join(job, file)));
  }
}

function check(original: string, bundle: string) {
  const result = Bun.spawnSync([process.execPath, checker, original, bundle]);
  if (!result.success) throw new Error(`Checker failed: ${result.stderr.toString()}`);
  Schema.decodeUnknownSync(report)(JSON.parse(result.stdout.toString()));
  return result.stdout;
}

function entry(path: string, model: Model, round: number, sourceSha256: string) {
  const bundle = join(path, "drafts", model, "bundle");
  const metadata = join(path, "drafts", model, "attempt.json");
  const lint = join(path, "checks", model + ".json");
  const result = Schema.decodeUnknownSync(report)(json(lint));
  const info = Schema.decodeUnknownSync(jobInfo)(json(metadata));
  return {
    model, round, sourceSha256, bundle, ...result,
    final: result.findings.length === 0 || round === maxFixes,
    attempt: info, promptSha256: sha(info.prompt), attemptSha256: sha(bytes(metadata)), lintSha256: sha(bytes(lint)),
    bundleSha256: inventory(bundle),
  };
}

type Entry = ReturnType<typeof entry>;

function pair(base: string, id: string, pin: string, inputs: Record<string, string>, target?: number) {
  const history: Record<Model, Entry[]> = { astra: [], neon: [] };
  for (let round = 0; round <= (target ?? maxFixes); round++) {
    const active = models.filter(model => !history[model].at(-1)?.final);
    if (!active.length) {
      if (target !== undefined) throw new Error(`Pair ${id} is already final`);
      break;
    }
    const path = join(base, "private/rounds", id, String(round));
    const record = join(path, "record/round.json");
    if (round === target) {
      const drafts = join(path, "drafts");
      const checks = join(path, "checks");
      publish(drafts, tmp => {
        for (const model of active) snapshot(base, id, round, model, tmp, inputs);
      });
      publish(checks, tmp => {
        for (const model of active) {
          const output = check(join(base, "originals", id), join(drafts, model, "bundle"));
          write(join(tmp, model + ".json"), output);
        }
      });
    }
    if (round !== target && !existsSync(record)) throw new Error(`Missing pair ${id} round ${round}`);
    const entries = active.map(model => entry(path, model, round, inputs[`frozen/${id}.txt`]));
    saveOnce(record, { id, round, pin, entries });
    for (const item of entries) history[item.model].push(item);
  }
  return models.map(model => ({ id, model, history: history[model], final: history[model].at(-1)! }));
}

function main([command, root, id, round, ...extra]: string[]) {
  const recording = command === "record" && ids.includes(id) && /^[012]$/.test(round) && !extra.length;
  const standalone = (command === "seal" || command === "pin") && id === undefined;
  if (!root || (!recording && !standalone)) {
    throw new Error("Usage: rounds.ts record BASE 01..20 0..2 | rounds.ts pin BASE | rounds.ts seal BASE");
  }
  const base = resolve(root);
  const pinned = pins(base);
  const pin = saveOnce(join(base, "private/pins/pins.json"), pinned);
  if (command === "pin") return { pin };
  if (recording) {
    const results = pair(base, id, pin, pinned.inputs, Number(round));
    return results.map(({ model, final }) => ({
      id, model, round: final.round, readable: final.readable, final: final.final,
      ...(!final.final && { next: final.round + 1, findings: final.findings }),
    }));
  }
  const finals = ids.flatMap(id => pair(base, id, pin, pinned.inputs));
  for (const { id, model, final } of finals) {
    if (!final.readable) throw new Error(`Unreadable final for ${id} ${model}`);
  }
  const path = join(base, "private/seal/seal.json");
  return { path, sha256: saveOnce(path, { pin, ...pinned, finals }), count: finals.length };
}

await runScript(attempt(() => console.log(JSON.stringify(main(process.argv.slice(2))))));
