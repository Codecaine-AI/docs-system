// The tool runs stay async: each is Promise code over the docs store (docs-server, batch 1.8), and
// execute runs it under its one runner, which turns any failure into the tool's refusal.
import { Data, Effect } from "effect";
import { mutateTree } from "./tree-tools";
import { createHash, randomUUID } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";
import { Type, type TObject, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
  ACTION_REGISTRY, ALL_COMPONENTS, DOC_BLOCK_TYPES, emptyStateFor, stateFor, valueErrorMessage,
  type DocDocument, type DocOp, type ComponentAction,
} from "@codecaine-ai/docs-model";
import { inlineToDelta } from "@codecaine-ai/docs-model/markdown-to-delta";
import { lintDocument } from "@codecaine-ai/docs-model/lint";
import { checkBlocksFor, judgedStyleGate, styleGate, touchedBlockIds, writeStyleFeedback, type JudgmentEngine, type StyleFinding } from "./lint-feedback";
import { CLAIMS_LIMIT, CLAIMS_NEXT, claimsToCheck } from "./claims";
import {
  canonicalBundleSrc, classifyBlockSrc, resolveBundleRelativeSrc,
} from "@codecaine-ai/docs-model/bundle-src";
import { isExcludedOnDiskUnderDocsRoot, resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { extractDocRefs } from "@codecaine-ai/docs-index/backlinks";
import type { CodeLink, CodeLinkReport } from "@codecaine-ai/docs-index/codebase-docs";
import { checkDocsPath, docsFs, isDocsPathRefusal, realDocsRootPath } from "@codecaine-ai/docs-index/safe-path";
import { normalizeBundlePath } from "@codecaine-ai/docs-server/bundle";
import { isUploadTempName } from "@codecaine-ai/docs-server/confine";
import { checkTreeHealth, parentBundlePath, treeHealthForPaths, type TreeHealthFinding } from "@codecaine-ai/docs-server/tree-health";
import { createDocsStore, type DocsStore } from "@codecaine-ai/docs-server/store";
import { withDocWriter } from "@codecaine-ai/docs-server/doc-history";
import {
  resolveCanvasSidecarRelativePath, resolveCanvasSidecarRootRelativePath,
  resolveSequenceSidecarRelativePath, resolveSequenceSidecarRootRelativePath,
} from "@codecaine-ai/docs-server/confine";
import {
  blockingFindings, canvasFindings, installedSequenceLinter, renderSequencePng, sequenceFindings, sequenceLintFindings,
  type ComponentFinding, type SequenceLinter,
} from "@codecaine-ai/docs-server/component-lints";

export type DocsToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface DocsToolResult {
  content: DocsToolContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
export interface DocsToolCallContext { taskId?: string }
export interface DocsTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(args: unknown, ctx?: DocsToolCallContext): Promise<DocsToolResult>;
}
/** Each task's first-touch documents, keyed `${project}:${bundle path}`. */
export interface TaskBaselines<T = DocDocument | null> {
  /** undefined: not captured yet. null: the doc did not exist at first touch. */
  get(taskId: string, key: string): T | undefined;
  set(taskId: string, key: string, doc: T): void;
}
type CanvasDocument = Parameters<typeof canvasFindings>[0];
export interface DocsToolContext {
  resolveProject(project: string): Promise<{ id: string; docsRoot: string }>;
  /** Enables docs_check's style gate for callers that pass a task ID. */
  taskBaselines?: TaskBaselines;
  /** Each task's first-touch Canvas sidecars, keyed `${project}:${sidecar path}`: the boards docs_check marks touched_by_task. */
  taskCanvasBaselines?: TaskBaselines<CanvasDocument>;
  /** Model-judged style rules: advisory in write results, gated by docs_check with task_id. Fails open. */
  judgmentEngine?: JudgmentEngine;
  /** The sequence quality lints, reported as warnings that never block. Defaults to the installed sequence package's; null turns them off. */
  sequenceLinter?: SequenceLinter | null;
  /** The code link check of a page in a Codebase's docs folder, against the replica of its repo. undefined: the page is in none. */
  codeLinks?: (docsRoot: string, pagePath: string, links: CodeLink[]) => Promise<CodeLinkReport | undefined>;
}

const str = Type.String({ minLength: 1 });
const id = Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}$" });
const obj = (properties: Record<string, TSchema>) => Type.Object(properties, { additionalProperties: false });
const record = Type.Record(Type.String(), Type.Unknown());
const blockType = Type.Union(DOC_BLOCK_TYPES.map((type) => Type.Literal(type)));
const delta = Type.Array(obj({ insert: Type.String(), attributes: Type.Optional(record) }), {
  description: "Literal text spans: markdown is not parsed, so `name` shows its backticks. Give inline code its own span with attributes { code: true }, or write the block's text with docs_write_text markdown.",
});
const opSchema = Type.Union([
  obj({ type: Type.Literal("insertBlock"), blockId: id, parentId: id, index: Type.Integer({ minimum: 0 }), blockType, props: record, text: Type.Optional(delta) }),
  obj({ type: Type.Literal("updateBlock"), blockId: id, props: Type.Optional(record), text: Type.Optional(Type.Union([delta, Type.Null()])) }),
  obj({ type: Type.Literal("deleteBlock"), blockId: id, mode: Type.Optional(Type.Union([Type.Literal("subtree"), Type.Literal("reparent")])) }),
  obj({ type: Type.Literal("moveBlock"), blockId: id, toParentId: id, toIndex: Type.Integer({ minimum: 0 }) }),
  obj({ type: Type.Literal("splitBlock"), blockId: id, offset: Type.Integer({ minimum: 0 }) }),
  obj({ type: Type.Literal("mergeBlocks"), blockIds: Type.Array(id, { minItems: 2 }) }),
  obj({ type: Type.Literal("componentAction"), blockId: id, action: str, params: record }),
]);
const target = { project: str, path: Type.String({ description: "Bundle path relative to this project's docs root; use docs_tree to discover it. Empty string selects a root bundle." }) };
const writeTarget = { ...target, expected_hash: str };
const SAVED_NEXT = "Changes are saved. Run docs_check with task_id before reporting completion.";
const FIX_STYLE_NEXT = "Changes are saved. Fix style_findings, then run docs_check with task_id.";
const FIX_BLOCKING_NEXT = "Changes are saved. Fix the style_findings marked blocks_check first: docs_check fails on them. Fix the rest as you go, then run docs_check with task_id.";
const FIX_COMPONENT_NEXT = "Changes are saved. Fix component_findings, then run docs_check with task_id.";
const SEQUENCE_WARNINGS_NEXT = "Changes are saved. component_findings holds sequence lint warnings. They never block, but fix each one that applies, then run docs_check with task_id.";
/** A clean write still reports violations an earlier write in the task left open on the page. */
const nextHint = (findings: boolean, open: number, blocking = false) => blocking ? FIX_BLOCKING_NEXT : findings ? FIX_STYLE_NEXT
  : open === 1 ? "Changes are saved. 1 style violation this task introduced on this page is still open. Run docs_check with task_id to list it."
  : open ? `Changes are saved. ${open} style violations this task introduced on this page are still open. Run docs_check with task_id to list them.`
  : SAVED_NEXT;

/** A doc.json write: who made it, where, the document it replaced, and the ops it applied. */
interface DocWrite { ctx: DocsToolCallContext; project: string; before: DocDocument | null | undefined; ops?: readonly DocOp[] | undefined }
const TREE_HEALTH_NEXT = "Resolve tree_health findings on this folder (group or split siblings) before finishing the session.";
/** Tree rules a task that created a page answers for on its folder. A lone first child stays advisory: its siblings may follow. */
const GATED_TREE_RULES = new Set<TreeHealthFinding["ruleId"]>(["tree.sibling-cap", "tree.dense-numbering", "tree.max-depth"]);
const baselineKey = (project: string, path: string) => `${project}:${normalizeBundlePath(path)}`;
const opBlockIds = (ops: readonly DocOp[] = []): string[] =>
  ops.flatMap((op) => "blockIds" in op ? op.blockIds : "blockId" in op ? [op.blockId] : []);

/**
 * The saved page as a write result carries it: the root, each block the write changed, and the parent
 * of each, so the writer sees the root id and where its blocks sit. Echoing the whole page grew every
 * later turn of a writer that builds a page in many writes (round 6 brief 1: 7 writes, 27 KB each by
 * the end). A page the write made comes back whole. docs_read returns the whole page.
 */
function writtenView(before: DocDocument | null, after: DocDocument, named: Iterable<string>): { doc: DocDocument; doc_omitted_blocks?: number } {
  if (!before) return { doc: after };
  const keep = new Set([after.root, ...touchedBlockIds(before, after, named)]);
  // A parent stays when it holds a kept block, or when its children changed: a delete or move leaves the old parent changed.
  const sameChildren = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && a.every((id, i) => id === b[i]);
  // Repeat until no block joins: a parent can come before its kept child in block order.
  for (let grew = true; grew;) {
    grew = false;
    for (const block of Object.values(after.blocks)) {
      if (keep.has(block.id)) continue;
      if (block.children?.some((child) => keep.has(child)) || !sameChildren(before.blocks[block.id]?.children, block.children)) { keep.add(block.id); grew = true; }
    }
  }
  const omitted = Object.keys(after.blocks).length - keep.size;
  if (omitted === 0) return { doc: after };
  const blocks = Object.fromEntries(Object.entries(after.blocks).filter(([id]) => keep.has(id)));
  return { doc: { ...after, blocks }, doc_omitted_blocks: omitted };
}

/** Image content a result carries after its JSON text. A symbol key, so the bytes never enter the text or structuredContent. */
const RESULT_IMAGES = Symbol("result images");
function response(result: Record<string, unknown>): DocsToolResult {
  const { [RESULT_IMAGES]: images, ...data } = result as Record<string | symbol, unknown>;
  const content: DocsToolContent[] = [{ type: "text", text: JSON.stringify(data) }, ...((images as DocsToolContent[] | undefined) ?? [])];
  return { content, structuredContent: data, ...(data.ok === false ? { isError: true } : {}) };
}
function failure(detail: string, status = 400): Record<string, unknown> { return { ok: false, status, detail }; }
/** A refusal in the shape of a schema validation failure, for a rule the schema cannot state. */
const invalid = (path: string, message: string) => ({ ...failure("Tool arguments failed validation."), issues: [{ path, message }] });
/** A mode is an optional sub-object or value. null counts as absent, so a client that sends every field still sends one mode. */
const nullable = <T extends TSchema>(schema: T) => Type.Optional(Type.Union([schema, Type.Null()]));
/** The one mode a call sends, or the refusal for none or for two. */
function oneMode<M extends string>(args: Record<string, any>, modes: readonly M[]): M | Record<string, unknown> {
  const sent = modes.filter((mode) => args[mode] != null);
  if (sent.length === 1) return sent[0]!;
  const list = `${modes.slice(0, -1).join(", ")}${modes.length > 2 ? "," : ""} or ${modes.at(-1)}`;
  return invalid("", `Send exactly one of ${list}${sent.length ? `, not ${sent.join(" and ")}` : ""}.`);
}
/** A path inside a page's assets directory names an asset, not a page. */
const isAssetPath = (path: unknown) => typeof path === "string" && path.includes("/assets/");
/** Component findings as write results and docs_check carry them: errors, then warnings, then notes, capped like style findings. */
const COMPONENT_FINDINGS_LIMIT = 5;
const findingList = (findings: ComponentFinding[]) => ({ shown: findings.slice(0, COMPONENT_FINDINGS_LIMIT), omitted: Math.max(0, findings.length - COMPONENT_FINDINGS_LIMIT) });

/** Resolve a component src exactly as the viewer and root-relative server routes do. */
export function componentSidecarPath(
  bundlePath: string,
  type: "canvas" | "sequence",
  src: string,
): string | null {
  const kind = classifyBlockSrc(src);
  if (kind === "url" || kind === "parent-escape") return null;
  const rootRel = resolveBundleRelativeSrc(normalizeBundlePath(bundlePath), src);
  return type === "canvas"
    ? resolveCanvasSidecarRootRelativePath("/docs-root", rootRel)
    : resolveSequenceSidecarRootRelativePath("/docs-root", rootRel);
}

/** Keep provider schemas JSON-only, resolving the registry's recursive local refs through $defs. */
function jsonSchema(schema: TObject): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
  const definitions: Record<string, unknown> = {};
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const node = value as Record<string, unknown>;
    if (typeof node.$id === "string") {
      const key = node.$id;
      delete node.$id;
      definitions[key] = node;
    }
    if (typeof node.$ref === "string" && !node.$ref.startsWith("#")) node.$ref = `#/$defs/${node.$ref}`;
    Object.values(node).forEach(visit);
  };
  visit(copy);
  if (Object.keys(definitions).length) copy.$defs = structuredClone(definitions);
  return copy;
}

/** A tool call refused: the tool returns { ok: false, status, detail }. */
export class ToolRefused extends Data.TaggedError("ToolRefused")<{ readonly message: string; readonly status: number }> {}
/** The refusal of anything a tool run failed with. A docs-root refusal keeps its status; anything else is 400. */
const refusal = (cause: unknown): ToolRefused => cause instanceof ToolRefused ? cause
  : new ToolRefused({ message: cause instanceof Error ? cause.message : String(cause), status: isDocsPathRefusal(cause) ? cause.status : 400 });

/**
 * Reject lexical escapes, symlink escapes (existing ancestors of new
 * destinations included) and excluded targets: the docs-root chokepoint's
 * verdict for the path as it is reached on disk.
 */
const confine = (root: string, absolutePath: string): Effect.Effect<void, ToolRefused> => {
  const checked = checkDocsPath(root, absolutePath, "read");
  return checked.ok ? Effect.void : Effect.fail(new ToolRefused({ message: checked.detail, status: 400 }));
};
/** Promise facade of confine for the tool runs. It rejects with ToolRefused. */
const confined = (root: string, absolutePath: string): Promise<void> => Effect.runPromise(confine(root, absolutePath));

/** Direct adapter over the same store used by the UI. No kernel, model, or staged agent session. */
export function createDocsTools(context: DocsToolContext): DocsTool[] {
  const stores = new Map<string, DocsStore>();
  // Only patches emitted through this adapter can be undone here. In particular,
  // another project's opaque patch ID cannot select a root-relative ledger entry.
  const patches = new Map<string, { root: string; path: string; files: string[] }>();
  /** The store of the call's project, once its paths pass the exclude globs and the docs-root chokepoint. */
  const storeFor = Effect.fn("docs.tools.storeFor")(function* (args: Record<string, any>) {
    const project = yield* Effect.tryPromise({ try: () => context.resolveProject(args.project), catch: refusal });
    const root = yield* Effect.try({ try: () => realDocsRootPath(project.docsRoot), catch: refusal });
    let store = stores.get(root);
    if (!store) { store = createDocsStore(root); stores.set(root, store); }
    // The project's codecaine.docs.json exclude globs: no tool reads or writes there.
    for (const value of [args.path, args.to]) {
      if (typeof value === "string" && isExcludedOnDiskUnderDocsRoot(root, value)) return yield* new ToolRefused({ message: `Path is excluded from this docs project: ${value}`, status: 400 });
    }
    if (typeof args.path === "string" && args.path.includes("/assets/")) {
      yield* confine(root, resolve(root, args.path));
      return store;
    }
    if (typeof args.path === "string") {
      const path = resolveDocBundleJsonPath(root, args.path);
      if (!path) return yield* new ToolRefused({ message: "Invalid docs bundle path.", status: 400 });
      yield* confine(root, path);
      yield* confine(root, resolve(dirname(path), "annotations.json"));
      yield* confine(root, resolve(dirname(path), "proposals.json"));
    }
    return store;
  });
  function tool(name: string, description: string, schema: TObject,
    run: (args: Record<string, any>, store: DocsStore, ctx: DocsToolCallContext) => Promise<Record<string, unknown>>,
    options: { rootBundleSelector?: boolean } = {}): DocsTool {
    const execute = Effect.fn(`docs.tools.${name}`)(function* (args: unknown, ctx: DocsToolCallContext) {
      if (!Value.Check(schema, args)) {
        return response({ ...failure("Tool arguments failed validation."), issues: [...Value.Errors(schema, args)].map((error) => ({ path: error.path, message: valueErrorMessage(error) })) });
      }
      const validated = args as Record<string, any>;
      const input = options.rootBundleSelector && validated.path === "" ? { ...validated, path: "doc.json" } : validated;
      const store = yield* storeFor(input);
      if (name.startsWith("docs_change") || name.startsWith("docs_proposal")) {
        yield* confine(store.docsRoot,resolve(store.docsRoot,".changesets"));
        for (const entry of input.entries ?? []) yield* storeFor({project:input.project,path:entry.docPath});
      }
      // Each page version this call records names the task (or the adapter) as its writer.
      return response(yield* Effect.tryPromise({ try: () => withDocWriter(ctx.taskId ? `task ${ctx.taskId}` : "docs-mcp", () => run(input, store, ctx)), catch: refusal }));
    }, Effect.catchTag("ToolRefused", (error) => Effect.succeed(response(failure(error.message, error.status)))));
    // The one runner of a tool call. It never rejects: a failure is the tool's refusal.
    return { name, description, inputSchema: jsonSchema(schema), execute: (args, ctx = {}) => Effect.runPromise(execute(args, ctx)) };
  }
  /** The document a write replaces: null when the bundle does not exist yet, undefined when unreadable. */
  async function priorDoc(store: DocsStore, path: string): Promise<DocDocument | null | undefined> {
    const loaded = await store.bundle(path);
    return "error" in loaded ? (loaded.error.status === 404 ? null : undefined) : loaded.document;
  }
  /** Pin the document a task's first successful write to a page replaced. Failed attempts pin nothing. */
  function pinBaseline(write: DocWrite, path: string): void {
    const baselines = context.taskBaselines;
    if (!write.ctx.taskId || !baselines || write.before === undefined) return;
    const key = baselineKey(write.project, path);
    if (baselines.get(write.ctx.taskId, key) === undefined) baselines.set(write.ctx.taskId, key, write.before);
  }
  async function applied(store: DocsStore, path: string, result: Record<string, any>, write?: DocWrite): Promise<Record<string, unknown>> {
    if (!result.ok) return result;
    // Canvas and Sequence actions save only their sidecar and return no doc.
    const docWrite = write && result.doc ? write : undefined;
    if (docWrite) pinBaseline(docWrite, path);
    const patchId = result.patchId as string | undefined;
    const changedIds = [...(result.changedIds ?? []), ...opBlockIds(result.normalization?.ops)];
    if (patchId) {
      const docFile = resolveDocBundleJsonPath(store.docsRoot, path)!;
      const sidecar = result.canvasRelPath ?? result.sequenceRelPath;
      patches.set(patchId, { root: store.docsRoot, path, files: [docFile, ...(sidecar ? [resolve(store.docsRoot, sidecar)] : [])] });
    }
    if (patchId) store.publishChange({ path, changedIds, patchId, actor: "external-agent" });
    const taskBaseline = docWrite ? taskBaselineOf(docWrite, path) : undefined;
    const gate = taskBaseline === undefined ? [] : openStyleGate(result.doc, taskBaseline);
    const style = docWrite && docWrite.before !== undefined
      ? await writeStyleFeedback({ before: docWrite.before, after: result.doc, named: [...changedIds, ...opBlockIds(docWrite.ops)], engine: context.judgmentEngine,
        checkBlocks: checkBlocksFor(result.doc, taskBaseline, gate) })
      : undefined;
    const open = gate.length;
    const claims = docWrite && docWrite.before !== undefined ? claimsToCheck(result.doc, docWrite.before) : [];
    const next = nextHint(style !== undefined, open, style?.shown.some((finding) => finding.blocks_check) ?? false);
    const view = docWrite && docWrite.before !== undefined ? writtenView(docWrite.before, result.doc, [...changedIds, ...opBlockIds(docWrite.ops)]) : {};
    // Clients may show only the start of a large result, so feedback and the new hash lead and the document follows.
    return { ok: true, ...(style ? { style_findings: style } : {}), ...(open ? { style_gate_open: open } : {}),
      ...(claims.length ? { claims_to_check: claims.slice(0, CLAIMS_LIMIT) } : {}), ...(claims.length > CLAIMS_LIMIT ? { claims_omitted: claims.length - CLAIMS_LIMIT } : {}), next: claims.length ? `${next} ${CLAIMS_NEXT}` : next,
      path, ...(result.hash ? { expected_hash: result.hash } : {}), ...result, ...view };
  }
  /** The document the task's first write to this page replaced: null for a page the task made, undefined with no task. */
  function taskBaselineOf(write: DocWrite, path: string): DocDocument | null | undefined {
    return write.ctx.taskId ? context.taskBaselines?.get(write.ctx.taskId, baselineKey(write.project, path)) : undefined;
  }
  /** Gated violations the task has introduced on this page so far, against its pinned baseline: docs_check's style_gate. */
  function openStyleGate(doc: DocDocument, baseline: DocDocument | null): StyleFinding[] {
    return styleGate(lintDocument(doc, { phase: "complete", ...(baseline ? { baseline } : {}) }));
  }
  async function apply(store: DocsStore, args: Record<string, any>, ops: DocOp[], ctx: DocsToolCallContext, before?: DocDocument): Promise<Record<string, unknown>> {
    if (ops.some((op) => op.type === "componentAction" && ACTION_REGISTRY.get(op.action) && "forward" in ACTION_REGISTRY.get(op.action)!)) {
      return failure("Sidecar actions require their typed component tool and expected_component_hash; they cannot be mixed into a document batch.");
    }
    const prior = before ?? await priorDoc(store, args.path);
    return applied(store, args.path, await store.applyDocOps(args.path, ops, args.expected_hash), { ctx, project: args.project, before: prior, ops });
  }
  async function component(store: DocsStore, args: Record<string, any>) {
    const doc = await store.docGet(args.path);
    if (!doc.ok) return doc;
    const block = doc.doc.blocks[args.blockId];
    const refused = (detail: string) => ({ ok: false as const, status: 400, detail });
    if (!block || (block.type !== "canvas" && block.type !== "sequence")) return refused("blockId must name a canvas or sequence block.");
    if (typeof block.props.src !== "string") return refused("This component has no sidecar src. Central component references are not supported by the Docs store.");
    const src = componentSidecarPath(normalizeBundlePath(args.path), block.type, block.props.src);
    if (!src) return refused("Invalid component sidecar path.");
    await confined(store.docsRoot, resolve(store.docsRoot, src));
    return block.type === "canvas"
      ? { type: "canvas" as const, src, doc_hash: doc.hash, ...await store.canvasGet(src) }
      : { type: "sequence" as const, src, doc_hash: doc.hash, ...await store.sequenceGet(src) };
  }

  /** The board a task first touched at this sidecar, if it has. */
  function canvasBaseline(ctx: DocsToolCallContext, project: string, src: string): CanvasDocument | undefined {
    return ctx.taskId ? context.taskCanvasBaselines?.get(ctx.taskId, `${project}:${src}`) : undefined;
  }
  /** A saved sidecar edit: its findings and render lead, then the usual applied result. */
  async function componentApplied(store: DocsStore, path: string, result: Record<string, any>, findings: ComponentFinding[], render: Record<string, unknown>, fixNext = FIX_COMPONENT_NEXT) {
    const { next, ...saved } = await applied(store, path, result);
    return { ok: true, component_findings: findingList(findings), ...render,
      next: findings.length ? fixNext : next, ...saved };
  }
  const lintSequence = context.sequenceLinter === undefined ? installedSequenceLinter : context.sequenceLinter;

  const tools = [
    tool("docs_tree", "Discover the documentation tree for a project. Read documents through docs_read, never edit doc.json directly. tree_health reports numbered folders that break the sibling cap, numbering, single-child or depth rules.", obj({ project: str }), async (_, store) => {
      const tree = await store.tree();
      return { ok: true, tree, tree_health: checkTreeHealth(tree) };
    }),
    tool("docs_read", "Read the document, rendered markdown, stable block IDs, revision hash, and current writing findings. Use its hash as expected_hash on every edit.", obj(target), async (args, store) => {
      const result = await store.docGet(args.path);
      return result.ok ? { ...result, expected_hash: result.hash, lint: lintDocument(result.doc, { phase: "complete" }) } : result;
    }, { rootBundleSelector: true }),
    tool("docs_check", "Run final document validation and writing checks. Inspect blocking findings and resolve them before claiming the task is complete. With task_id, style violations the task introduced fail the check and appear in style_gate. Each Canvas and Sequence block reports its lint findings in components. With task_id, findings fail the check only on blocks the task touched, marked touched_by_task. Sequence lint warnings never fail it. An unreadable block always fails. On a page in a Codebase's docs folder, code_links lists each code link whose file the replica's default branch does not have, and each one fails the check. tree_health reports the page's folder and its own children. With task_id on a page the task created, sibling-cap, dense-numbering and max-depth findings on its folder fail the check and appear in tree_gate.", obj(target), async (args, store, ctx) => {
      const result = await store.docGet(args.path);
      if (!result.ok) return result;
      const lint = lintDocument(result.doc, { phase: "complete" });
      const components = [];
      for (const block of Object.values(result.doc.blocks)) {
        if (block.type === "canvas" || block.type === "sequence") {
          const checked = await component(store, { ...args, blockId: block.id });
          const findings = !checked.ok ? sequenceFindings("issues" in checked ? checked.issues ?? [] : [])
            : checked.type === "canvas" ? canvasFindings(checked.canvas, { finishing: true })
            : sequenceLintFindings(checked.sequence, lintSequence);
          // A task answers only for the boards it touched, as it answers only for the style violations it introduced.
          // Sequence edits that the diagnostics flag are refused, so a task never leaves a flagged sequence.
          // A readable sequence's lint warnings advise and never block.
          const blocking = checked.ok && checked.type === "sequence" ? [] : blockingFindings(findings);
          const src = checked.ok ? checked.src : undefined;
          const touched = ctx.taskId ? (src !== undefined && canvasBaseline(ctx, args.project, src) !== undefined) : undefined;
          components.push({ blockId: block.id, type: block.type, ok: checked.ok && blocking.length === 0,
            ...(touched !== undefined ? { touched_by_task: touched } : {}),
            ...(!checked.ok ? { detail: checked.detail } : {}), ...(findings.length ? { findings: findingList(findings) } : {}) });
        }
      }
      // Without a task baseline for this page, the style check is exactly the untasked one.
      const baseline = ctx.taskId ? context.taskBaselines?.get(ctx.taskId, baselineKey(args.project, args.path)) : undefined;
      const style_gate = baseline === undefined ? undefined : styleGate(lintDocument(result.doc, { phase: "complete", ...(baseline ? { baseline } : {}) }));
      // Judged findings on blocks the task changed join the gate. Unavailable judgment is reported and never blocks.
      const judged = style_gate && context.judgmentEngine ? await judgedStyleGate({ engine: context.judgmentEngine, baseline: baseline ?? null, doc: result.doc }) : undefined;
      if (judged?.available) style_gate!.push(...judged.gate);
      // A page in a Codebase's docs folder: each code link must name a file or folder on the replica's default branch.
      const links = extractDocRefs(result.doc).filter((ref) => ref.targetKind === "source").map((ref) => ({ blockId: ref.sourceBlockId, path: ref.targetPath }));
      const code_links = context.codeLinks ? await context.codeLinks(store.docsRoot, String(args.path).replace(/\/doc\.json$/, "").replace(/\/+$/, ""), links) : undefined;
      // A task answers for the folder debt its new page made, as it answers for the style violations it introduced.
      // Pre-existing debt, or debt on a page the task only edited, stays advisory.
      const folder = parentBundlePath(args.path);
      const tree_health = treeHealthForPaths(await store.tree(), [folder, normalizeBundlePath(args.path)]);
      const tree_gate = ctx.taskId && baseline === null ? tree_health.findings.filter((finding) => finding.path === folder && GATED_TREE_RULES.has(finding.ruleId)) : undefined;
      for (const finding of tree_gate ?? []) finding.introduced = true;
      // An unreadable block always fails: the page cannot load it, whoever broke it.
      const ok = lint.blocking.length === 0 && components.every((entry) => entry.ok || (entry.touched_by_task === false && !("detail" in entry))) && !style_gate?.length && !code_links?.missing.length && !tree_gate?.length;
      return { ok, structurally_valid: true, hash: result.hash, lint, components, ...(code_links ? { code_links } : {}), tree_health,
        ...(tree_gate?.length ? { tree_gate } : {}),
        ...(style_gate ? { style_gate } : {}), ...(judged && !judged.available ? { judgment: { available: false, reason: judged.reason } } : {}) };
    }),
    tool("docs_create", "Create a new blank documentation bundle through the existing tree service. Refuses an existing destination. Write the whole page in one docs_apply_ops batch, since each extra write rereads the whole task. Then run docs_check. tree_health reports the new page's folder.", obj({ ...target, title: str, expected_absent: Type.Literal(true) }), async (args, store, ctx) => {
      await confined(store.docsRoot, resolve(store.docsRoot, ".changesets"));
      const staged = await store.changesetStage({ summary: `Create ${args.title}`, entries: [], treeOps: [{ kind: "create-doc", docPath: args.path, title: args.title, position: 0 }] });
      if (!staged.ok) return staged;
      const accepted = await store.changesetAccept(staged.changeset.id);
      if (!accepted.ok) return accepted;
      const doc = await store.docGet(args.path);
      // docs_undo undoes this connection's content patches only. A creation is
      // undone with the change-set undo endpoint (POST api/changesets/<creation_id>/undo),
      // which refuses before any change once the folder holds anything the create
      // did not make; its inverse lives in the service process only.
      // A successful create proves the page was absent, so its baseline is null.
      const created = await applied(store, args.path, { ...doc, creation_id: staged.changeset.id, undo_available: false }, { ctx, project: args.project, before: null });
      if (!created.ok) return created;
      const tree_health = treeHealthForPaths(await store.tree(), [parentBundlePath(args.path)]);
      const { ok, ...rest } = created;
      return { ok, tree_health, ...rest, ...(tree_health.ok ? {} : { next: `${created.next} ${TREE_HEALTH_NEXT}` }) };
    }),
    tool("docs_move", "Preview moving or renaming a page or entire section with descendants, or moving an asset. Send exactly one of to (the destination path) or name (a new folder name inside the same parent). Rewrites descendant doc links and asset references, including shared Canvas/Sequence assets. An asset path (one that holds /assets/) moves the asset to another page assets directory, takes its hash from docs_assets as expected_hash, and rewrites every src and poster that names it. Apply with preview:false and expected_tree_hash. Does not change the title: use docs_set_title. An applied page move reports tree_health on the source and destination folders.",
      obj({ ...writeTarget, preview: Type.Optional(Type.Boolean()), expected_tree_hash: Type.Optional(str), to: nullable(str), name: nullable(Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$" })) }),
      async (args, store) => {
        const mode = oneMode(args, ["to", "name"] as const);
        if (typeof mode !== "string") return mode;
        if (isAssetPath(args.path)) {
          if (mode === "name") return invalid("/name", "name renames a page or section. Move an asset with to.");
          return store.manageFiles({kind:"asset",path:args.path,to:args.to,expected_hash:args.expected_hash,preview:args.preview,expected_tree_hash:args.expected_tree_hash});
        }
        const destination = mode === "to" ? args.to : [normalizeBundlePath(args.path).split("/").slice(0,-1).join("/"),args.name].filter(Boolean).join("/");
        if (!destination || normalizeBundlePath(destination) !== destination) return failure("Use a canonical directory bundle destination.");
        const file = resolveDocBundleJsonPath(store.docsRoot,destination);
        if (!file) return failure("Invalid destination.");
        await confined(store.docsRoot,file);
        await confined(store.docsRoot,resolve(store.docsRoot,".changesets"));
        await confined(store.docsRoot,resolve(store.docsRoot,".index"));
        const moved: Record<string, any> = await mutateTree(store,args,destination);
        if (args.preview !== false || !moved.ok) return moved;
        const tree_health = treeHealthForPaths(await store.tree(), [parentBundlePath(args.path), parentBundlePath(destination)]);
        return { ...moved, tree_health, ...(tree_health.ok ? {} : { next: TREE_HEALTH_NEXT }) };
      }),
    tool("docs_delete", "Preview deleting a page or subtree and bundled assets. Set recursive:true for descendants. Refuses remaining external references. Relocate shared assets first with docs_move. An asset path (one that holds /assets/) deletes that unused asset, takes its hash from docs_assets as expected_hash, refuses while a page names it, and refuses recursive. Apply reviewed deletion with preview:false and expected_tree_hash. Recovery journal retained; no guarded undo.",
      obj({ ...writeTarget, preview: Type.Optional(Type.Boolean()), expected_tree_hash: Type.Optional(str), recursive: Type.Optional(Type.Boolean()) }),
      async (args,store) => {
        if (isAssetPath(args.path)) {
          if (args.recursive === true) return invalid("/recursive", "recursive deletes a page's descendants. An asset has none.");
          return store.manageFiles({kind:"asset",path:args.path,expected_hash:args.expected_hash,preview:args.preview,expected_tree_hash:args.expected_tree_hash});
        }
        await confined(store.docsRoot,resolve(store.docsRoot,".changesets"));
        return mutateTree(store,args);
      }),
    tool("docs_assets", "List asset paths, byte sizes and hashes, including unused files. Optionally restrict to a page or section. An asset path (one that holds /assets/) returns that one asset's hash and size. Use this hash before moving or deleting an asset. With an asset path, include_content:true adds its base64 bytes, up to 1 MiB.",
      obj({project:str,path:Type.Optional(str),include_content:Type.Optional(Type.Boolean())}),async(args,store)=>{
        if(!isAssetPath(args.path))return args.include_content?invalid("/include_content","include_content reads one asset. Pass an asset path."):store.assets(args.path);
        // An upload temp holds partial bytes: it is never an asset, even after a page move carried it along.
        if(isUploadTempName(args.path))return failure(`Asset not found: ${args.path}`,404);
        const bytes=await docsFs(store.docsRoot).readFile(args.path);
        if(args.include_content && bytes.length>1048576)return failure("Asset is larger than the 1 MiB inline read limit.",413);
        return {ok:true,path:args.path,hash:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,...(args.include_content?{base64:bytes.toString("base64")}: {})};
      }),
    tool("docs_search", "Search page titles and rendered documentation in this project. Returns matching paths and short excerpts.",obj({project:str,query:str,limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),async(args,store)=>{
      const matches:any[]=[];const query=args.query.toLowerCase();
      async function visit(nodes:any[]){for(const node of nodes){if(matches.length>=(args.limit??20))return;if(node.kind==="bundle"){const doc=await store.docGet(node.path);if(doc.ok){const body=`${doc.doc.title??""}\n${doc.markdown}`;const at=body.toLowerCase().indexOf(query);if(at>=0)matches.push({path:node.path,title:doc.doc.title,excerpt:body.slice(Math.max(0,at-80),at+240)});}}if(node.children)await visit(node.children);}}
      await visit(await store.tree());return {ok:true,matches};
    }),
    tool("docs_management_restore", "Preview restoring a completed page/asset management change by tree_change_id. Refuses subsequent edits to any affected file. Apply with preview:false and expected_tree_hash. Uses the retained recovery journal.",
      obj({project:str,tree_change_id:str,preview:Type.Optional(Type.Boolean()),expected_tree_hash:Type.Optional(str)}),
      (args,store)=>store.restoreManagedFiles(args.tree_change_id,args.preview,args.expected_tree_hash)),
    tool("docs_asset_upload", "Upload an image, video or attachment to an existing page. Send exactly one of file_path or base64. file_path names a file on your machine: the docs MCP bridge or docs CLI reads it there and streams it to the docs server, so it works when the server runs on another machine. filename defaults to the file's name and content_type to its extension's type. base64 sends the bytes inline and needs filename and content_type. Limits: 20 MiB for an image or attachment, 64 MiB for an mp4, webm, mov or m4v video. The store enforces file types, sizes and collision-safe naming. Returns src to use in a typed block.",
      obj({ ...target, filename:Type.Optional(str), content_type:Type.Optional(str), file_path:nullable(Type.String({minLength:1,description:"A file on the client machine. Relative paths resolve against the client workspace."})), base64:nullable(Type.String({maxLength:140000000})) }), async(args,store)=>{
        const mode=oneMode(args,["file_path","base64"] as const);if(typeof mode!=="string")return mode;
        // The bridge and the CLI answer file_path on the client. A server never reads a path a client sent.
        if(mode==="file_path")return invalid("/file_path","This docs server does not read file_path. Call docs_asset_upload through the docs MCP bridge or docs CLI, which read the file on your machine, or send base64.");
        if(!args.filename)return invalid("/filename","A base64 upload needs filename.");
        if(!args.content_type)return invalid("/content_type","A base64 upload needs content_type.");
        if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(args.base64))return failure("Invalid base64.");
        await confined(store.docsRoot,resolve(store.docsRoot,args.path,"assets"));
        for(const sub of ["images","videos","attachments"])await confined(store.docsRoot,resolve(store.docsRoot,args.path,"assets",sub));
        const file=new File([Buffer.from(args.base64,"base64")],args.filename,{type:args.content_type});
        return args.content_type.startsWith("video/")?store.uploadVideoAsset({bundlePath:args.path,file}):store.uploadAsset({bundlePath:args.path,file});
      }),
    tool("docs_component_create", "Create a validated Canvas or Sequence sidecar for a page. src is page-relative, for example ./assets/canvases/<name>.canvas.json or ./assets/sequences/<name>.sequence.json; a bare assets/... src is normalized to ./assets/.... Insert the typed component block with the returned src. Refuses overwrite.",
      obj({...writeTarget,component:Type.Union([Type.Literal("canvas"),Type.Literal("sequence")]),src:str,document:record}),async(args,store,ctx)=>{
        const src=canonicalBundleSrc(args.src);
        const bundlePath=normalizeBundlePath(args.path);
        const docPath=bundlePath ? `${bundlePath}/doc.json` : "doc.json";
        const rel=args.component==="canvas"?resolveCanvasSidecarRelativePath(docPath,src,store.docsRoot):resolveSequenceSidecarRelativePath(docPath,src,store.docsRoot);
        if(!rel)return failure("Invalid sidecar path.");await confined(store.docsRoot,resolve(store.docsRoot,rel));
        const result=args.component==="canvas"?await store.createCanvasSidecar({docPath,src,canvas:args.document,originalHash:args.expected_hash,insertMdx:false}):await store.createSequenceSidecar({docPath,src,sequence:args.document,originalHash:args.expected_hash});
        if(!result.ok)return {...result,src};
        if(args.component==="sequence"){
          const findings=sequenceLintFindings(args.document as Parameters<typeof sequenceLintFindings>[0],lintSequence);
          return {component_findings:findingList(findings),...(findings.length?{next:SEQUENCE_WARNINGS_NEXT}:{}),...result,src};
        }
        // A board this task created counts as touched by the task in docs_check.
        const board=args.document as CanvasDocument;const empty={...board,objects:[]};
        const key=componentSidecarPath(args.path,"canvas",src);
        if(ctx.taskId&&key&&canvasBaseline(ctx,args.project,key)===undefined)context.taskCanvasBaselines?.set(ctx.taskId,`${args.project}:${key}`,empty);
        const findings=canvasFindings(board);
        return {component_findings:findingList(findings),...(findings.length?{next:FIX_COMPONENT_NEXT}:{}),...result,src};
      }, { rootBundleSelector: true }),
    tool("docs_proposals", "List staged proposals and stale status for a page.",obj(target),(args,store)=>store.proposals(args.path)),
    tool("docs_proposal_stage", "Stage typed document operations for review instead of applying them. Uses the current page hash. Sidecar edits use component tools.",
      obj({...writeTarget,summary:str,ops:Type.Array(opSchema,{minItems:1,maxItems:1000})}),
      (args,store)=>store.stageProposal(args.path,{summary:args.summary,ops:args.ops,expectedHash:args.expected_hash})),
    tool("docs_proposal_decide","Accept or reject a reviewed proposal using the current proposals-file hash returned by staging or docs_proposals. accept applies the proposal's ops.",
      obj({...target,proposal_id:str,expected_proposals_hash:str,decision:Type.Union([Type.Literal("accept"),Type.Literal("reject")])}),async(args,store,ctx)=>{
        if(args.decision!=="accept")return store.rejectProposal(args.path,args.proposal_id,{expectedHash:args.expected_proposals_hash});
        const before=await priorDoc(store,args.path);
        const result=await store.acceptProposal(args.path,args.proposal_id,{expectedHash:args.expected_proposals_hash});
        return applied(store,args.path,result,{ctx,project:args.project,before,ops:result.ok?result.proposal.ops:undefined});
      }),
    tool("docs_changesets", "List review changesets, optionally filtered by page path.",obj({project:str,path:Type.Optional(Type.String())}),(args,store)=>store.changesets(args.path)),
    tool("docs_changeset_read", "Read a changeset before reviewing its proposed edits.",obj({project:str,changeset_id:str}),(args,store)=>store.changesetGet(args.changeset_id)),
    tool("docs_changeset_stage", "Group existing staged proposals into a review changeset. Page management uses the preview-based move/delete tools. On a code branch, pass session_id and branch: the changeset then applies when the branch's pull request merges, stays open with a conflict when a page changed since staging, and drops when the PR closes unmerged or the Session ends with no PR. Bind the PR with docs_changeset_bind once it opens.",
      obj({project:str,summary:str,entries:Type.Array(obj({docPath:str,proposalId:str}),{minItems:1,maxItems:100}),session_id:Type.Optional(Type.String({minLength:1})),branch:Type.Optional(Type.String({minLength:1}))}),
      async(args,store)=>{
        if(args.branch!==undefined&&args.session_id===undefined)return failure("A changeset staged on a branch needs session_id: the Session whose pull request applies it.");
        return store.changesetStage({summary:args.summary,entries:args.entries,...(args.session_id!==undefined?{sessionId:args.session_id}:{}),...(args.branch!==undefined?{branch:args.branch}:{})});
      }),
    tool("docs_changeset_bind","Bind an open changeset staged on a branch to that branch's pull request URL. Call it when the PR opens.",
      obj({project:str,changeset_id:str,pr_url:Type.String({minLength:1})}),(args,store)=>store.changesetBind(args.changeset_id,args.pr_url)),
    tool("docs_changeset_decide","Accept or reject a changeset after reading and reviewing its entries. The service retains its validation and rollback rules. A stale page base refuses the accept with 409 and records a conflict; the changeset stays open.",
      obj({project:str,changeset_id:str,decision:Type.Union([Type.Literal("accept"),Type.Literal("reject")])}),(args,store)=>args.decision==="accept"?store.changesetAccept(args.changeset_id,undefined,"person"):store.changesetReject(args.changeset_id,undefined,"person")),
    tool("docs_history", "List the saved versions of a page, newest first: hash, time, writer and whether it is the live version. Every save records one.",
      obj({project:str,path:str}),(args,store)=>store.history(args.path)),
    tool("docs_history_restore", "Restore a page to one version from docs_history. The restore is a new version (writer restore); every older version stays. Pass the docs_read hash as expected_hash.",
      obj({project:str,path:str,hash:Type.String({minLength:64,maxLength:64}),expected_hash:Type.Optional(Type.String({minLength:1}))}),(args,store)=>store.historyRestore(args.path,args.hash,args.expected_hash)),
    tool("docs_backlinks", "Read typed inbound links to a page.",obj(target),(args,store)=>store.backlinks(args.path).then(backlinks=>({ok:true,backlinks}))),
    tool("docs_annotation_write", "Write to a page annotation. Send exactly one of add, reply, resolve or thread. add adds a validated note or agent request. reply replies to an annotation. resolve resolves it. thread binds it to a T3 Code thread, or clears the binding with thread:null, and the annotation stays open. Read docs_annotations for expected_annotations_hash. reply and resolve need it. add and thread omit it only when no annotation file exists.",
      obj({...target,expected_annotations_hash:Type.Optional(str),
        add:nullable(obj({target:record,body:str,author:str,intent:Type.Union([Type.Literal("note"),Type.Literal("agent-request")])})),
        reply:nullable(obj({annotation_id:str,body:str,author:str})),
        resolve:nullable(obj({annotation_id:str,response:Type.Optional(Type.String())})),
        thread:nullable(obj({annotation_id:str,thread:Type.Union([obj({id:str,title:Type.Optional(Type.String())}),Type.Null()])}))}),
      async(args,store)=>{
        const mode=oneMode(args,["add","reply","resolve","thread"] as const);
        if(typeof mode!=="string")return mode;
        const hash=args.expected_annotations_hash;
        if((mode==="reply"||mode==="resolve")&&hash===undefined)return invalid("/expected_annotations_hash",`${mode} needs expected_annotations_hash. Read it from docs_annotations.`);
        if(mode==="add")return store.addAnnotation(args.path,{...args.add,expectedHash:hash});
        if(mode==="reply")return store.addAnnotationReply(args.path,args.reply.annotation_id,{body:args.reply.body,author:args.reply.author,expectedHash:hash});
        if(mode==="resolve")return store.resolveAnnotation(args.path,args.resolve.annotation_id,hash,undefined,args.resolve.response);
        return store.setAnnotationThread(args.path,args.thread.annotation_id,{thread:args.thread.thread,expectedHash:hash});
      }),
    tool("docs_set_title", "Preview changing a page display title without changing its path, ID or children. Apply with preview:false and expected_tree_hash.",
      obj({ ...writeTarget, title: str, preview: Type.Optional(Type.Boolean()), expected_tree_hash: Type.Optional(str) }),
      async (args, store, ctx) => {
        const before = args.preview === false ? await priorDoc(store, args.path) : undefined;
        const result = await store.manageFiles({kind:"title",path:args.path,title:args.title,expected_hash:args.expected_hash,preview:args.preview,expected_tree_hash:args.expected_tree_hash});
        if (!result.ok || !result.applied || before === undefined) return result;
        pinBaseline({ ctx, project: args.project, before }, args.path);
        const after = await store.docGet(args.path);
        const style = after.ok ? await writeStyleFeedback({ before, after: after.doc, engine: context.judgmentEngine }) : undefined;
        return style ? { ok: true, style_findings: style, next: FIX_STYLE_NEXT, ...result } : result;
      }),
    tool("docs_apply_ops", "Apply a batch of typed document operations atomically and immediately. Keeps block IDs stable. Invalid structure or a stale hash leaves the document unchanged. The result's doc holds the root, the changed blocks and their parents. docs_read returns the whole page. Use component tools for sidecars.", obj({ ...writeTarget, ops: Type.Array(opSchema, { minItems: 1, maxItems: 1000 }) }), (args, store, ctx) => apply(store, args, args.ops, ctx)),
    tool("docs_insert", "Insert a component block using registry defaults, returning its generated blockId. Supply initial props or markdown when useful, then edit using its component tools.", obj({ ...writeTarget, parentId: id, index: Type.Integer({ minimum: 0 }), type: blockType, props: Type.Optional(record), markdown: Type.Optional(Type.String()) }), async (args, store, ctx) => {
      if (args.markdown !== undefined && !stateFor(args.type).carriesText) return failure("This component carries structured props, not markdown text.");
      const blockId = randomUUID();
      const converted = args.markdown === undefined ? undefined : inlineToDelta(args.markdown);
      const props = { ...emptyStateFor(args.type), ...args.props };
      if (["canvas", "sequence", "image", "video"].includes(args.type) && typeof props.src === "string") props.src = canonicalBundleSrc(props.src);
      if (args.type === "app-embed" && typeof props.poster === "string") props.poster = canonicalBundleSrc(props.poster);
      const result = await apply(store, args, [{ type: "insertBlock", blockId, parentId: args.parentId, index: args.index, blockType: args.type, props, ...(converted ? { text: converted.spans } : {}) }], ctx);
      return result.ok ? { ok: true, blockId, ...result, warnings: converted?.warnings ?? [] } : result;
    }),
    tool("docs_write_text", "Replace one text block with inline markdown, preserving its ID and props. Use docs_apply_ops for structural changes and component tools for structured content.", obj({ ...writeTarget, blockId: id, markdown: Type.String() }), async (args, store, ctx) => {
      const loaded = await store.docGet(args.path);
      if (!loaded.ok) return loaded;
      const block = loaded.doc.blocks[args.blockId];
      if (!block || !stateFor(block.type).carriesText) return failure("blockId must name a text-bearing block.");
      const converted = inlineToDelta(args.markdown);
      return { ...await apply(store, args, [{ type: "updateBlock", blockId: args.blockId, text: converted.spans }], ctx, loaded.doc), warnings: converted.warnings };
    }),
    tool("docs_component_read", "Read the Canvas or Sequence sidecar referenced by a document block, including its hash. Use that hash as expected_component_hash and doc_hash as expected_hash in component action tools.", obj({ ...target, blockId: id }), (args, store) => component(store, args)),
    tool("docs_annotations", "Read annotation requests and discussion attached to a documentation page.", obj(target), (args, store) => store.annotations(args.path)),
    tool("docs_undo", "Undo a patch returned by this connection for this project. Undo refuses when subsequent edits changed the target. Patch history lasts for the local service process lifetime.", obj({ project: str, patch_id: str }), async (args, store) => {
      const patch = patches.get(args.patch_id);
      if (!patch || patch.root !== store.docsRoot) return failure("Patch not found for this project in the current service.", 404);
      for (const file of patch.files) await confined(store.docsRoot, file);
      const result = await store.undoPatch(args.patch_id);
      if (result.ok) { patches.delete(args.patch_id); store.publishChange({ path: patch.path, changedIds: [], patchId: args.patch_id, actor: "undo" }); }
      return result;
    }),
  ];
  for (const bundle of ALL_COMPONENTS) for (const action of bundle.actions as readonly ComponentAction[]) {
    const forwarded = "forward" in action;
    if (forwarded && action.forward.authority !== "canvas" && action.forward.authority !== "sequence") continue;
    const name = `docs_${action.action.replaceAll("-", "_").replace(".", "_").replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
    tools.push(tool(name, `${action.description} Applies immediately to ${action.blockType}. ${forwarded ? "Read docs_component_read first for both revision hashes." : "Use the current docs_read hash."}`,
      // Linked development packages may resolve separate TypeBox declarations;
      // their runtime schemas use the same Symbol.for markers.
      obj({ ...writeTarget, blockId: id, params: action.params as unknown as TSchema, ...(forwarded ? { expected_component_hash: str } : {}) }), async (args, store, ctx) => {
        const op: Extract<DocOp, { type: "componentAction" }> = { type: "componentAction", blockId: args.blockId, action: action.action, params: args.params };
        if (!forwarded) return apply(store, args, [op], ctx);
        const read = await component(store, args);
        if (!read.ok) return read;
        if (action.forward.authority === "sequence") {
          const result = await store.forwardSequenceAction(args.path, op, args.expected_hash, args.expected_component_hash);
          // A program or document the sequence diagnostics flag is refused; its findings say why.
          if (!result.ok) return { ...result, ...(Array.isArray(result.issues) ? { component_findings: findingList(sequenceFindings(result.issues)) } : {}) };
          const { program, svg, ...rest } = result;
          // The diagram travels as image content, so a client on another machine sees it. svg_path names a file on the server.
          let image: Awaited<ReturnType<typeof renderSequencePng>> | undefined;
          let imageError: string | undefined;
          try { image = await renderSequencePng(result.sequence); } catch (error) { imageError = error instanceof Error ? error.message : String(error); }
          const saved = await componentApplied(store, args.path, rest, sequenceLintFindings(result.sequence, lintSequence),
            { ...("path" in svg ? { svg_path: svg.path } : { svg_error: svg.error }), program,
              ...(image ? { image: { mimeType: image.mimeType, width: image.width, height: image.height } } : { image_error: imageError }) }, SEQUENCE_WARNINGS_NEXT);
          return image ? { ...saved, [RESULT_IMAGES]: [{ type: "image", data: image.data, mimeType: image.mimeType }] } : saved;
        }
        const result = await store.forwardCanvasAction(args.path, op, args.expected_hash, args.expected_component_hash);
        if (!result.ok || read.type !== "canvas") return applied(store, args.path, result);
        // Only a saved edit touches the board. docs_check then marks the board touched_by_task.
        if (ctx.taskId && canvasBaseline(ctx, args.project, read.src) === undefined) context.taskCanvasBaselines?.set(ctx.taskId, `${args.project}:${read.src}`, read.canvas);
        const findings = canvasFindings(result.canvas);
        return componentApplied(store, args.path, result, findings, {});
      }));
  }
  return tools;
}
