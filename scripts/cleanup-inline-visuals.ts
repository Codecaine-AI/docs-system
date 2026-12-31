#!/usr/bin/env bun
/**
 * bun scripts/cleanup-inline-visuals.ts PROJECT DOCS_ROOT EXISTING_SCRATCH_DIR
 *
 * Read active bundles, rehearse on fresh private copies, rescan, then undo.
 * There is no in-place mode. Only Docs writes changes. Its normal history
 * and undo ledger belong to the new copy, never to the source project.
 * Keep plan.json private. It contains the original values and both hashes.
 */
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Console, Effect, Schema } from "effect";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import {
  checkStateProps, docBlockOrder, serializeDocDocument, validateDocDocument,
  type DocBlock, type DocDocument, type DocOp,
} from "@codecaine-ai/docs-model";
import { applyDocOpsToBundle, createContentHash, loadDocBundle, undo_patch } from "@codecaine-ai/docs-server";
import { attempt, io, runScript, ScriptFailure } from "./lib/script-failure";

type Field = "html.title" | "html.caption" | "video.title";
type Decision = { action: "remove" | "kept" | "ambiguous"; reason: string };
type Finding = Decision & { blockId: string; field: Field };
const review = (reason: string): Decision => ({ action: "ambiguous", reason });
const remove = (reason: string): Decision => ({ action: "remove", reason });
const stop = (message: string) => new ScriptFailure({ message });

// Prove a small subset of HtmlBlock's naming rule. No entities, CSS, hidden
// nodes, scripts, earlier titles or higher-priority drawing labels. A match
// in arbitrary markup, or in another retired field, is never proof.
function visibleHeading(html: string): string | undefined {
  const heading = /^<h1>([^<&]{1,256})<\/h1>(?:\s*<p>[^<]*<\/p>)*\s*$/i.exec(html)?.[1];
  return heading && heading === heading.trim().replace(/\s+/g, " ") ? heading : undefined;
}

function decide(block: DocBlock, key: "title" | "caption", value: unknown): Decision {
  const { props, type } = block;
  if (typeof value !== "string" || checkStateProps(type, props).length) return review("Invalid stored properties");
  if (!value.trim()) return remove("Blank");
  if (type === "video") {
    // URL cards lose their explicit "Watch … (url)" label without title,
    // including when both src and url are set. Only native video qualifies.
    if (value === props.caption) {
      if (props.url !== undefined || typeof props.src !== "string" || !props.src.trim()) {
        return review("Cannot prove a native player with the same accessible name");
      }
      return remove("Exact native video caption and player label");
    }
    if (typeof props.caption === "string" && props.caption.trim() === value.trim()) return review("Inexact caption match");
  } else if (typeof props.html === "string") {
    if (!props.allowScripts && visibleHeading(props.html) === value) return remove("Exact visible heading and frame name");
    if (props.html.includes(value.trim()) || props[key === "title" ? "caption" : "title"] === value) {
      return review("No proven visible duplicate with the same frame name");
    }
  }
  return { action: "kept", reason: "Distinct text or the only recorded name" };
}

function counts() {
  return { found: 0, remove: 0, kept: 0, ambiguous: 0 };
}

/** `validateDocDocument` checks reachability. Only visit actual tree blocks, never nested lookalikes in props. */
export function planPage(document: DocDocument, lossless = true) {
  const fields: Finding[] = [];
  const ops: DocOp[] = [];
  const inverse: DocOp[] = [];
  let expected: DocDocument | undefined;
  for (const blockId of docBlockOrder(document)) {
    const block = document.blocks[blockId]!;
    const { type, props } = block;
    if (type !== "html" && type !== "video") continue;
    const patch: Record<string, null> = {};
    const original: Record<string, string> = {};
    for (const key of ["title", "caption"] as const) {
      if (type === "video" && key === "caption") continue;
      if (!Object.hasOwn(props, key)) continue;
      const value = props[key];
      const field = type === "video" ? "video.title" : `html.${key}` as const;
      const decision = lossless ? decide(block, key, value) : review("Docs would also normalize unrelated data");
      fields.push({ blockId, field, ...decision });
      if (decision.action !== "remove" || typeof value !== "string") continue;
      patch[key] = null;
      original[key] = value;
      expected ??= structuredClone(document);
      delete expected.blocks[blockId]!.props[key];
    }
    if (Object.keys(patch).length) {
      ops.push({ type: "updateBlock", blockId, props: patch });
      inverse.unshift({ type: "updateBlock", blockId, props: original });
    }
  }
  return { fields, ops, inverse, resultHash: createContentHash(serializeDocDocument(expected ?? document)) };
}

// Decode the serialized request we actually submit. A missing undefined
// property must never be mistaken for a JSON null removal.
const decodeRequest = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  expected_hash: Schema.String,
  ops: Schema.Array(Schema.Struct({
    type: Schema.Literal("updateBlock"),
    blockId: Schema.String,
    props: Schema.Struct({ title: Schema.optionalKey(Schema.Null), caption: Schema.optionalKey(Schema.Null) }),
  })),
})));

const load = Effect.fnUntraced(function* (root: string, path: string) {
  const page = yield* io(() => loadDocBundle(root, path));
  if ("error" in page) return yield* stop(`${path}: read failed (${page.error.status})`);
  return page;
});

// Every run has a new private directory. Never overwrite a recovery record.
const save = (path: string, data: unknown) => io(async () => {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(data, null, 2) + "\n");
    await file.sync();
  } finally {
    await file.close();
  }
});

type Page = ReturnType<typeof planPage> & {
  path: string; copy: string; id: string; expected_hash: string; sourceHash: string;
};

const applyCopy = Effect.fnUntraced(function* (root: string, page: Page) {
  const { copy, path, expected_hash, resultHash } = page;
  const current = yield* load(root, copy);
  if (current.docHash !== expected_hash || createContentHash(current.raw) !== page.sourceHash) {
    return yield* stop(`${path}: apply conflict, copy changed since planning`);
  }
  const request = yield* attempt(() => decodeRequest(JSON.stringify({ expected_hash: current.docHash, ops: page.ops })));
  // Normal heading cleanup would be unrelated to this patch and its inverse.
  const applied = yield* io(() => applyDocOpsToBundle(root, copy, [...request.ops], request.expected_hash, undefined, { normalize: false }));
  if (!applied.ok) return yield* stop(`${path}: apply refused (${applied.status})`);
  if (applied.hash !== resultHash || !isDeepStrictEqual(applied.inverse, page.inverse)) {
    return yield* stop(`${path}: unexpected result or non-field inverse`);
  }
  const after = yield* load(root, copy);
  if (after.docHash !== resultHash) return yield* stop(`${path}: result changed before verification`);
  const secondPass = planPage(after.document).ops.length;
  if (secondPass !== 0) return yield* stop(`${path}: cleanup was not idempotent`);

  // Docs owns the inverse and checks hashAfterApply under its page lock.
  // Consume the patch before moving on so the bounded ledger cannot evict it.
  const undo = Effect.gen(function* () {
    const restored = yield* io(() => undo_patch(root, applied.patchId));
    if (!restored.ok) return yield* stop(`${path}: undo refused (${restored.status})`);
    if (restored.kind !== "doc" || restored.hash !== expected_hash || (yield* load(root, copy)).docHash !== expected_hash) {
      return yield* stop(`${path}: recovery did not reproduce the original document`);
    }
    return { path, expected_hash, resultHash, secondPass, restoredHash: restored.hash };
  });
  return { undo, resultHash };
});

const excluded = new Set(["assets", "history", "node_modules", "outputs", "files"]);
const inside = (root: string, path: string) => path === root || path.startsWith(root + sep);

/** Only these closures have write access to the newly allocated copy. */
export const prepareCopies = Effect.fn("prepareCopies")(function* (project: string, source: string, scratch: string) {
  const input = yield* io(() => realpath(source));
  const parent = yield* io(() => realpath(scratch));
  const temp = yield* io(() => realpath(tmpdir()));
  if (inside(input, parent) || !(inside(join(homedir(), "kb-scratch"), parent) || inside(temp, parent))) {
    return yield* stop("Use a separate existing scratch directory under ~/kb-scratch or the system temp directory.");
  }
  const directory = yield* io(() => mkdtemp(join(parent, "visual-cleanup-")));
  const root = join(directory, "copies");
  yield* io(() => mkdir(root, { mode: 0o700 }));
  const totals: Record<Field, ReturnType<typeof counts>> = {
    "html.title": counts(), "html.caption": counts(), "video.title": counts(),
  };
  const pages: Page[] = [];
  const skipped: string[] = [];
  let scanned = 0;
  const walk = docsFs(input).listingWalk();
  const dirs = [yield* io(() => walk.list(""))];
  while (dirs.length) {
    const dir = dirs.pop()!;
    for (const entry of dir.entries) {
      const { name } = entry;
      if (name.startsWith(".") || excluded.has(name.toLowerCase())) continue;
      if (entry.isDirectory()) {
        const child = yield* io(() => walk.listChild(dir, entry));
        if (!child) return yield* stop(`${dir.rel}/${name}: changed during scan`);
        dirs.push(child);
        continue;
      }
      if (!entry.isFile() || name !== "doc.json") continue;
      const path = join(dir.rel, name);
      const raw = yield* io(() => walk.readChildText(dir, name));
      if (raw === null) return yield* stop(`${path}: changed during scan`);
      scanned++;
      const parsed: unknown = yield* attempt(() => JSON.parse(raw)).pipe(Effect.orElseSucceed(() => null));
      const validated = validateDocDocument(parsed);
      if (!validated.ok) {
        skipped.push(path);
        continue;
      }
      const doc = validated.document;
      const canonical = serializeDocDocument(doc);
      const plan = planPage(doc, isDeepStrictEqual(parsed, JSON.parse(canonical)));
      if (!plan.fields.length) continue;
      for (const field of plan.fields) {
        totals[field.field].found++;
        totals[field.field][field.action]++;
      }
      const copy = String(pages.length + 1);
      yield* io(() => mkdir(join(root, copy), { mode: 0o700 }));
      yield* io(() => copyFile(join(dir.canonical, name), join(root, copy, name), constants.COPYFILE_EXCL));
      if ((yield* load(root, copy)).raw !== raw) return yield* stop(`${path}: changed while copying`);
      pages.push({ path, copy, id: doc.id, expected_hash: createContentHash(canonical), sourceHash: createContentHash(raw), ...plan });
    }
  }
  const summary = { project, scanned, skipped: skipped.length, totals };
  yield* save(join(directory, "plan.json"), { ...summary, skippedPages: skipped, pages });
  const edits = pages.filter(page => page.ops.length).map(page => ({ copy: page.copy, apply: applyCopy(root, page) }));
  const rehearse = Effect.gen(function* () {
    const receipts = [];
    for (const edit of edits) {
      const { undo } = yield* edit.apply;
      receipts.push(yield* undo);
    }
    const report = { ...summary, restoredPages: receipts.length, directory };
    yield* save(join(directory, "result.json"), { ...report, receipts });
    return report;
  }).pipe(Effect.tapError(error => save(join(directory, "stopped.json"), { reason: error.message })));
  return { directory, root, edits, rehearse };
});

if (import.meta.main) await runScript(Effect.gen(function* () {
  const args = process.argv.slice(2);
  const [project, source, scratch] = args;
  if (args.length !== 3 || !project || !source || !scratch) {
    return yield* stop("Usage: bun scripts/cleanup-inline-visuals.ts PROJECT DOCS_ROOT EXISTING_SCRATCH_DIR");
  }
  const copies = yield* prepareCopies(project, source, scratch);
  yield* Console.log(JSON.stringify(yield* copies.rehearse, null, 2));
}));
