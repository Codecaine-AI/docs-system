#!/usr/bin/env bun
/**
 * Run from the candidate Docs root. Send stdout to private snapshot files.
 *
 * bun scripts/docs-release-schema.ts snapshot [--root <linked checkout>] [--revision <full SHA>]
 * bun scripts/docs-release-schema.ts compare --candidate new.json --baseline old.json [--baseline ...]
 *     [--matrix results.json ...] [--readers-ready <candidate SHA>] [--require-writers]
 *
 * Pass every distinct deployed revision. No matrix means plan only. After
 * updating the hub and readers, attest their revision with --readers-ready.
 * Automation enabling writes must use --require-writers and check exit status.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Console, Effect, Schema } from "effect";
import { attempt, runScript } from "./lib/script-failure";
import { canonical, decodeSnapshot, Revision, snapshot, type Form, type Snapshot } from "./docs-release-schema-snapshot";

const Generation = Schema.Literals(["old", "new"]);
const Matrix = Schema.Struct({
  baselineRevision: Revision,
  candidateRevision: Revision,
  cells: Schema.Array(Schema.Struct({
    editor: Generation, server: Generation, passed: Schema.Boolean,
    cut: Schema.Literals(["protected", "capable", "saved", "unverified"]),
    paste: Schema.Literals(["preserved", "lost-text", "rejected", "unverified"]),
  })),
});
type Matrix = typeof Matrix.Type;

// #185 split stored and writable forms. Its compatibility follow-up lets
// editors carry stored data while retaining strict authoring. Only recognize
// these exact forward transitions. Review changed validation before adding one.
const singleForm = "e927bd530adf8b34debdee85368d552ae303802f6dce765a9e4f93c57b936b62";
const splitForms = "73f85062b9a0a39a6aab9bdba0f1f1ab3e626c66c4f65f5fa123833c5d9eaf4a";
const editorCarry = "3d4e1f29cf940dd800469c87d97d3e407914974ac3ee270c42c4b8e8b4174371";

const guardedCuts = "b39a9f6c5e7746b1b5d30fc466fbaf348473b5d87e03dd57f05cb2f2dc25990f";

function comparePair(old: Snapshot, next: Snapshot) {
  const changes: string[] = [];
  const blockers: string[] = [];
  if (old.clean && next.clean && old.revision === next.revision && old.digest !== next.digest) {
    blockers.push("Conflicting snapshots for the same revision.");
  }
  if (old.validation !== next.validation) blockers.push("Document or shared validation changed.");
  if (old.writePolicy !== next.writePolicy) {
    if (old.writePolicy === singleForm && next.writePolicy === splitForms) {
      changes.push("Separate stored and writable forms.");
    } else if ([singleForm, splitForms].includes(old.writePolicy) && next.writePolicy === editorCarry) {
      changes.push("Editors can carry stored fields. Fresh authoring uses the writable form.");
    } else if ([singleForm, splitForms, editorCarry].includes(old.writePolicy) && next.writePolicy === guardedCuts) {
      changes.push("Preserve stored fields and refuse destructive cuts from older editors.");
    } else blockers.push("Unknown change to write validation.");
  }

  // Only changes with a proof of containment are automatic. Nested schemas,
  // unions, literals, bounds, patterns and recursive definitions must match
  // exactly. Even an apparent relaxation can affect a custom check.
  function form(path: string, before: Form, after: Form, stored?: Form) {
    const { properties: previous, required: was = [], ...oldRules } = before;
    const { properties: current, required: now = [], ...newRules } = after;
    if (canonical(oldRules) !== canonical(newRules)) blockers.push(`${path}: object constraints changed.`);
    for (const name of now) {
      if (!was.includes(name)) blockers.push(`${path}.${name}: newly required.`);
    }
    for (const name of was) {
      if (!now.includes(name) && Object.hasOwn(current, name)) changes.push(`${path}.${name}: now optional.`);
    }
    for (const [name, field] of Object.entries(previous)) {
      if (!Object.hasOwn(current, name)) {
        if (stored && Object.hasOwn(stored.properties, name) && !stored.required?.includes(name)) {
          changes.push(`${path}.${name}: retired, retained in storage.`);
        } else blockers.push(`${path}.${name}: removed.`);
      } else if (canonical(field) !== canonical(current[name])) {
        // A field's own description is documentation. A nested property
        // literally named "description" is data, so never omit it by name.
        const { description: _, ...left } = field;
        const { description: __, ...right } = current[name]!;
        if (canonical(left) !== canonical(right)) blockers.push(`${path}.${name}: type or constraints changed.`);
      }
    }
    for (const name of Object.keys(current)) {
      if (Object.hasOwn(previous, name) || now.includes(name)) continue;
      // Some action params are open. A new field there restricts a key
      // whose value the old form left unrestricted.
      if (before.additionalProperties !== false) blockers.push(`${path}.${name}: previously unrestricted.`);
      else changes.push(`${path}.${name}: optional field added.`);
    }
  }

  for (const [name, before] of Object.entries(old.blocks)) {
    const after = next.blocks[name];
    if (!Object.hasOwn(next.blocks, name) || !after) {
      blockers.push(`${name}: block removed.`);
      continue;
    }
    if (before.carriesText !== after.carriesText) blockers.push(`${name}: text support changed.`);
    if (before.validators !== after.validators) blockers.push(`${name}: custom validation changed.`);
    form(`${name}.stored`, before.stored, after.stored);
    form(`${name}.writable`, before.writable, after.writable, after.stored);
  }
  for (const name of Object.keys(next.blocks)) {
    if (!Object.hasOwn(old.blocks, name)) blockers.push(`${name}: unknown block type.`);
  }
  for (const [name, before] of Object.entries(old.actions)) {
    const after = next.actions[name];
    if (!Object.hasOwn(next.actions, name) || !after) {
      blockers.push(`${name}: action removed.`);
      continue;
    }
    if (before.handler !== after.handler || before.blockType !== after.blockType) {
      blockers.push(`${name}: action handler changed.`);
    }
    form(name, before.params, after.params);
  }
  for (const name of Object.keys(next.actions)) {
    if (!Object.hasOwn(old.actions, name)) blockers.push(`${name}: unknown action.`);
  }
  return { baselineRevision: old.revision, baselineDigest: old.digest, changes: changes.sort(), blockers: blockers.sort() };
}

function requireMatrix(matrix: Matrix, candidate: Snapshot, pending: Set<string>): string | undefined {
  const { baselineRevision, candidateRevision, cells } = matrix;
  if (candidateRevision !== candidate.revision || !pending.delete(baselineRevision)) {
    return `Stale, unexpected or duplicate matrix for ${baselineRevision} and ${candidateRevision}.`;
  }
  const pairs = new Set(cells.map(cell => `${cell.editor}/${cell.server}`));
  const pasteFailures = cells.filter(cell => cell.paste !== "preserved")
    .map(cell => `${cell.editor} editor / ${cell.server} server: ${cell.paste}`).sort();
  if (pasteFailures.length) {
    return `${baselineRevision}: cross-page paste failed (${pasteFailures.join(", ")}).`;
  }
  if (cells.some(cell => cell.editor === "old" && cell.server === "new"
    ? cell.cut !== "protected" && cell.cut !== "capable"
    : cell.cut !== "saved")) {
    return `${baselineRevision}: missing or unsafe media cut evidence.`;
  }
  if (cells.length !== 4 || pairs.size !== 4 || cells.some(cell => !cell.passed)) {
    return `${baselineRevision}: all four distinct editor/server pairs must pass.`;
  }
}

const stop = "Stop the release. Resolve the blockers and repeat the comparison.";

export function compare(candidate: Snapshot, baselines: Snapshot[], evidence: Matrix[], readersReady?: string) {
  const pending = new Set(baselines.map(s => s.revision));
  const blockers: string[] = [];
  if (!baselines.length || pending.size !== baselines.length) blockers.push("Supply each deployed baseline exactly once.");
  const comparisons = baselines.map(base => comparePair(base, candidate))
    .sort((a, b) => a.baselineRevision.localeCompare(b.baselineRevision));
  for (const pair of comparisons) {
    for (const reason of pair.blockers) blockers.push(`${pair.baselineRevision}: ${reason}`);
  }
  for (const matrix of evidence) {
    const problem = requireMatrix(matrix, candidate, pending);
    if (problem) blockers.push(problem);
  }
  if (readersReady !== undefined && readersReady !== candidate.revision) {
    blockers.push("Reader confirmation does not match the candidate revision.");
  }
  const changed = comparisons.some(pair => pair.changes.length);
  const classification = blockers.length ? "blocked" : changed ? "compatible-reader-first" : "visual-only";
  const actions: string[] = [];
  const reasons = [...blockers].sort();
  if (blockers.length) {
    actions.push(stop);
  } else {
    if (!candidate.clean || baselines.some(s => !s.clean)) {
      reasons.push("Uncommitted or unverified source. Repeat snapshots on clean checkouts.");
      actions.push("Collect clean snapshots for every revision.");
    }
    for (const revision of [...pending].sort()) reasons.push(`Missing matrix for ${revision}.`);
    if (pending.size) actions.push("Pass all four editor/server pairs per baseline before rollout.");
    if (changed && readersReady === undefined) {
      reasons.push("Confirm the hub and all readers at the candidate revision.");
      actions.push("Update the hub and servers.", "Update and verify all readers.", "Confirm with --readers-ready.");
    }
    if (!reasons.length) actions.push(changed ? "Enable writers." : "Roll out the visual change in parallel.");
  }
  return { candidateRevision: candidate.revision, candidateDigest: candidate.digest, classification, comparisons, actions,
    writerGate: { allowed: reasons.length === 0, reasons } };
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function options(args: string[]) {
  const { values, tokens } = parseArgs({
    args, tokens: true,
    options: {
      root: { type: "string" }, revision: { type: "string" },
      candidate: { type: "string" }, baseline: { type: "string", multiple: true },
      matrix: { type: "string", multiple: true }, "readers-ready": { type: "string" },
      "require-writers": { type: "boolean" },
    },
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name) && !["baseline", "matrix"].includes(token.name)) {
      throw new Error(`Repeated option --${token.name}`);
    }
    seen.add(token.name);
  }
  return values;
}

const program = Effect.gen(function* () {
  const [command, ...args] = process.argv.slice(2);
  const flags = yield* attempt(() => options(args));
  if (command === "snapshot" && Object.keys(flags).every(k => k === "root" || k === "revision")) {
    const result = yield* snapshot(flags.root ?? ".", flags.revision);
    yield* Console.log(canonical(result));
    return;
  }
  const result = yield* attempt(() => {
    if (command !== "compare" || !flags.candidate || flags.root !== undefined || flags.revision !== undefined) {
      throw new Error("Use snapshot [--root DIR] or compare --candidate FILE --baseline FILE [--matrix FILE].");
    }
    return compare(
      decodeSnapshot(readJson(flags.candidate)),
      (flags.baseline ?? []).map(file => decodeSnapshot(readJson(file))),
      (flags.matrix ?? []).map(file => Schema.decodeUnknownSync(Matrix)(readJson(file))),
      flags["readers-ready"],
    );
  });
  yield* Console.log(JSON.stringify(result, null, 2));
  if (result.classification === "blocked" || (flags["require-writers"] && !result.writerGate.allowed)) {
    process.exitCode = 1;
  }
});

if (import.meta.main) {
  await runScript(program.pipe(Effect.catch(error => Effect.sync(() => {
    console.log(JSON.stringify({ classification: "blocked", actions: [stop], comparisons: [],
      writerGate: { allowed: false, reasons: [error.message] } }));
    process.exitCode = 1;
  }))));
}
