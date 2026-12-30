// The tool runs stay async: each is Promise code over the docs store (docs-server, batch 1.8), and
// execute runs it under its one runner, which turns any failure into the tool's refusal.
import { Data, Effect } from "effect";
import { mutateTree } from "./tree-tools";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { Type, type TObject, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
  ACTION_REGISTRY, ALL_COMPONENTS, DOC_BLOCK_TYPES, docsCheckOutputSchema, emptyStateFor, mutationEnvelopeSchema, stateFor, valueErrorMessage,
  type DocDocument, type DocOp, type ComponentAction, type Issue,
} from "@codecaine-ai/docs-model";
import { applyOps } from "@codecaine-ai/docs-model/doc-ops";
import { inlineToDelta } from "@codecaine-ai/docs-model/markdown-to-delta";
import { lintDocument } from "@codecaine-ai/docs-model/lint";
import { isGatedStyleRule, judgedStyleGate, styleGate, touchedBlockIds, type JudgmentEngine } from "./lint-feedback";
import { buildCheckEnvelope, buildMutationEnvelope, formatToolResponse, type ContinuationTokens } from "./envelope";
import {
  GATED_TREE_RULES, TryTracker, checkMediaAssetsOnDisk, codeLinkReportToIssues, componentFindingToIssue, dedupeIssues,
  ruleMatchToIssue, runCp4CheckRules, runWriteGate, styleFindingToIssue, treeHealthFindingToIssue,
} from "./gate";
import { SUPERSEDED_MODEL_RULES } from "./authoring-guide";
import {
  canonicalBundleSrc, classifyBlockSrc, resolveBundleRelativeSrc,
} from "@codecaine-ai/docs-model/bundle-src";
import { isExcludedOnDiskUnderDocsRoot, resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { extractDocRefs } from "@codecaine-ai/docs-index/backlinks";
import type { CodeLink, CodeLinkReport } from "@codecaine-ai/docs-index/codebase-docs";
import { checkDocsPath, docsFs, isDocsPathRefusal, realDocsRootPath } from "@codecaine-ai/docs-index/safe-path";
import { normalizeBundlePath } from "@codecaine-ai/docs-server/bundle";
import { isAllowedAssetRelativePath, isUploadTempName } from "@codecaine-ai/docs-server/confine";
import { checkTreeHealthWithPages, parentBundlePath, treeHealthForPaths, type TreeHealthFinding } from "@codecaine-ai/docs-server/tree-health";
import { createDocsStore, type DocsStore } from "@codecaine-ai/docs-server/store";
import { withDocWriter } from "@codecaine-ai/docs-server/doc-history";
import {
  resolveCanvasSidecarRelativePath, resolveCanvasSidecarRootRelativePath,
  resolveSequenceSidecarRelativePath, resolveSequenceSidecarRootRelativePath,
} from "@codecaine-ai/docs-server/confine";
import {
  blockingFindings, canvasFindings, installedSequenceLinter, sequenceLintFindings,
  sequenceStructuralFindings, type ComponentFinding, type SequenceLinter,
} from "@codecaine-ai/docs-server/component-lints";
import { RENDER_IMAGE_MAX_BYTES, createDefaultRenderRegistry, type RenderRegistry } from "@codecaine-ai/docs-server/render-registry";
import {
  JUDGE_CHECKS, JudgeClient, PendingBlockTracker, buildJudgeBlockInput, type JudgeCheck,
} from "@codecaine-ai/docs-server/judge";
import { LazyChromiumRenderer } from "./chromium-renderer";
import { actionToolName, missingPageHint, unknownActionHint } from "./next-call";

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
  outputSchema?: Record<string, unknown>;
  mutating?: boolean;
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
  /** Block render registry for inline PNG feedback on visual and overflowing blocks. */
  renderRegistry?: RenderRegistry;
  /** Per-block render timeout budget in ms (default 2000). */
  renderBudgetMs?: number;
  /** Multimodal block-level Decisions Judge client (optional; fails open when absent or unavailable). */
  judgeClient?: JudgeClient;
  /** Block-level Judge check catalog (defaults to JUDGE_CHECKS). */
  judgeChecks?: readonly JudgeCheck[];
  /** Shared deadline in ms across all blocks judged in one tool call (default 6000). */
  judgeBatchDeadlineMs?: number;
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

/** A doc.json write: who made it, where, the document it replaced, and the ops it applied. */
interface DocWrite { ctx: DocsToolCallContext; project: string; before: DocDocument | null | undefined; ops?: readonly DocOp[] | undefined }
const baselineKey = (project: string, path: string) => `${project}:${normalizeBundlePath(path)}`;
const opBlockIds = (ops: readonly DocOp[] = []): string[] =>
  ops.flatMap((op) => "blockIds" in op ? op.blockIds : "blockId" in op ? [op.blockId] : []);

function response(result: Record<string | symbol, unknown>): DocsToolResult {
  return formatToolResponse(result);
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
/** Output schema for tools that return AgentMutationEnvelope on apply/accept and a preview/reject object otherwise. */
const previewOrEnvelopeSchema = Type.Object({ ok: Type.Boolean() }, { additionalProperties: true });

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
function jsonSchema(schema: TSchema | Record<string, unknown>): Record<string, unknown> {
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
class ToolRefused extends Data.TaggedError("ToolRefused")<{ readonly message: string; readonly status: number }> {}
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
/** The doc.json of the page at `path`. Refused when a tool may not open the page or one of its sidecars. */
const confineBundle = Effect.fn("docs.tools.confineBundle")(function* (root: string, path: string) {
  const file = resolveDocBundleJsonPath(root, path);
  if (!file) return yield* new ToolRefused({ message: "Invalid docs bundle path.", status: 400 });
  yield* confine(root, file);
  yield* confine(root, resolve(dirname(file), "annotations.json"));
  yield* confine(root, resolve(dirname(file), "proposals.json"));
  return file;
});
/** True when docs_read would open a page at `path`: the page exists and no path rule refuses it. */
const isReadablePage = (root: string, path: string): Promise<boolean> =>
  Effect.runPromise(confineBundle(root, path).pipe(
    Effect.flatMap((file) => Effect.promise(() => docsFs(root).exists(file))),
    Effect.catchTag("ToolRefused", () => Effect.succeed(false)),
  ));
/** Promise facade of confine for the tool runs. It rejects with ToolRefused. */
const confined = (root: string, absolutePath: string): Promise<void> => Effect.runPromise(confine(root, absolutePath));

/** Direct adapter over the same store used by the UI. No kernel, model, or staged agent session. */
export function createDocsTools(context: DocsToolContext): DocsTool[] {
  const stores = new Map<string, DocsStore>();
  const tryTracker = new TryTracker();
  const chromiumRenderer = context.renderRegistry ? undefined : new LazyChromiumRenderer();
  const renderRegistry = context.renderRegistry ?? (() => {
    const reg = createDefaultRenderRegistry();
    reg.register("html", async (input) => {
      const block = input.doc?.blocks[input.blockId];
      return block ? chromiumRenderer!.renderBlockPreview(block) : null;
    });
    const renderOnLayoutIssue = async (input: { blockId: string; doc?: DocDocument; issues?: readonly Issue[] }) => {
      if (!input.issues?.some((i) => i.block === input.blockId && i.check.startsWith("layout."))) return null;
      const block = input.doc?.blocks[input.blockId];
      return block ? chromiumRenderer!.renderBlockPreview(block) : null;
    };
    reg.register("structured-table", renderOnLayoutIssue);
    reg.register("paragraph", renderOnLayoutIssue);
    return reg;
  })();
  const renderOpts = context.renderBudgetMs !== undefined ? { budgetMs: context.renderBudgetMs } : {};
  const judgeClient = context.judgeClient;
  const judgeChecks = context.judgeChecks ?? JUDGE_CHECKS;
  const judgeBatchDeadlineMs = context.judgeBatchDeadlineMs ?? 6_000;
  const pendingJudgeBlocks = new PendingBlockTracker();
  const pendingScopeKey = (taskId: string | undefined, pageKey: string): string | undefined =>
    taskId ? `${taskId}::${pageKey}` : undefined;

  /** Read a bundle-local image asset (under assets/images/ etc.) as base64 for multimodal judge checks. */
  function readLocalImageBase64(docsRoot: string, bundlePath: string, src: unknown): string | undefined {
    if (typeof src !== "string") return undefined;
    const trimmed = src.trim();
    if (!isAllowedAssetRelativePath(trimmed)) return undefined;
    const rel = trimmed.startsWith("./") ? trimmed.slice(2) : trimmed;
    const rootAbs = resolve(docsRoot);
    const bundleDir = bundlePath ? resolve(rootAbs, bundlePath) : rootAbs;
    const targetAbs = resolve(bundleDir, rel);
    if (targetAbs !== rootAbs && !targetAbs.startsWith(`${rootAbs}${sep}`)) return undefined;
    try {
      const rootReal = realpathSync(rootAbs);
      const targetReal = realpathSync(targetAbs);
      if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${sep}`)) return undefined;
      const st = statSync(targetReal);
      if (!st.isFile() || st.size > RENDER_IMAGE_MAX_BYTES) return undefined;
      return readFileSync(targetReal).toString("base64");
    } catch {
      return undefined;
    }
  }

  /**
   * Run the multimodal Decisions Judge over a set of blocks under one shared batch deadline,
   * supplying rendered PNGs (and lazily loading sidecars for flushed canvas/sequence blocks) where required.
   */
  async function evaluateBlocksWithJudge(params: {
    doc: DocDocument;
    blockIds: Iterable<string>;
    docsRoot: string;
    bundlePath: string;
    /** The renders this reply already attempted: a PNG, or null when the renderer failed, overran or drew nothing. */
    renderedImages?: ReadonlyMap<string, string | null>;
    sidecars?: ReadonlyMap<string, unknown>;
    loadSidecar?: (blockId: string) => Promise<unknown>;
  }): Promise<{ blocking: Issue[]; advisory: Issue[]; completedChecks: Set<string> }> {
    const completedChecks = new Set<string>();
    if (!judgeClient || judgeChecks.length === 0) return { blocking: [], advisory: [], completedChecks };
    const uniqueBlockIds: string[] = [];
    const seen = new Set<string>();
    for (const blockId of params.blockIds) {
      if (seen.has(blockId)) continue;
      seen.add(blockId);
      const block = params.doc.blocks[blockId];
      if (!block) continue;
      if (judgeChecks.some((c) => c.appliesTo.includes(block.type))) {
        uniqueBlockIds.push(blockId);
      }
    }
    if (uniqueBlockIds.length === 0) return { blocking: [], advisory: [], completedChecks };

    const blocking: Issue[] = [];
    const advisory: Issue[] = [];
    const deadlineAt = performance.now() + judgeBatchDeadlineMs;
    const raceDeadline = <T>(promise: Promise<T>): Promise<T | undefined> => {
      const remaining = deadlineAt - performance.now();
      if (remaining <= 0) return Promise.resolve(undefined);
      let timer: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        promise,
        new Promise<undefined>((resolveTimeout) => {
          timer = setTimeout(() => resolveTimeout(undefined), remaining);
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
    };

    const concurrency = Math.min(4, uniqueBlockIds.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < uniqueBlockIds.length) {
        if (performance.now() >= deadlineAt) return;
        const blockId = uniqueBlockIds[cursor++]!;
        const block = params.doc.blocks[blockId];
        if (!block) continue;
        const applicable = judgeChecks.filter((c) => c.appliesTo.includes(block.type));
        if (applicable.length === 0) continue;

        // One reply renders a block at most once: a failed or overrun attempt is not retried here.
        const attempted = params.renderedImages?.has(blockId) ?? false;
        let imageBase64 = params.renderedImages?.get(blockId) ?? undefined;
        if (!attempted && applicable.some((c) => c.requiresImage)) {
          if (block.type === "html" || block.type === "chart") {
            const rendered = await raceDeadline(renderRegistry.renderBlock({ blockId, blockType: block.type, doc: params.doc }, renderOpts));
            imageBase64 = rendered?.data;
          } else if (block.type === "sequence" || block.type === "canvas") {
            let sidecar = params.sidecars?.get(blockId);
            if (sidecar === undefined && params.loadSidecar) {
              sidecar = await raceDeadline(params.loadSidecar(blockId));
            }
            if (sidecar !== undefined) {
              const rendered = await raceDeadline(renderRegistry.renderBlock({ blockId, blockType: block.type, sidecar }, renderOpts));
              imageBase64 = rendered?.data;
            }
          } else if (block.type === "image") {
            imageBase64 = readLocalImageBase64(params.docsRoot, params.bundlePath, block.props.src);
          }
        }
        if (performance.now() >= deadlineAt) return;

        const input = buildJudgeBlockInput(params.doc, blockId, imageBase64 ? { imageBase64 } : undefined);
        if (!input) continue;
        const verdicts = await raceDeadline(judgeClient.evaluateBlock(input, applicable));
        if (!verdicts) return;
        for (const v of verdicts) completedChecks.add(`${blockId}\0${v.checkId}`);
        const issues = JudgeClient.toIssues(blockId, verdicts);
        blocking.push(...issues.blocking);
        advisory.push(...issues.advisory);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return { blocking: dedupeIssues(blocking), advisory: dedupeIssues(advisory), completedChecks };
  }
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
      yield* confineBundle(root, args.path);
    }
    return store;
  });
  function tool(name: string, description: string, schema: TObject,
    run: (args: Record<string, any>, store: DocsStore, ctx: DocsToolCallContext) => Promise<Record<string | symbol, unknown>>,
    options: { rootBundleSelector?: boolean; outputSchema?: Record<string, unknown>; mutating?: boolean } = {}): DocsTool {
    const execute = Effect.fn(`docs.tools.${name}`)(function* (args: unknown, ctx: DocsToolCallContext) {
      if (!Value.Check(schema, args)) {
        return response({ ...failure("Tool arguments failed validation."), issues: [...Value.Errors(schema, args)].map((error) => ({ path: error.path, message: valueErrorMessage(error as unknown as Parameters<typeof valueErrorMessage>[0]) })) });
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
    return {
      name,
      description,
      inputSchema: jsonSchema(schema),
      ...(options.outputSchema ? { outputSchema: jsonSchema(options.outputSchema) } : {}),
      ...(options.mutating ? { mutating: true } : {}),
      execute: (args, ctx = {}) => Effect.runPromise(execute(args, ctx)),
    };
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
  async function applied(
    store: DocsStore,
    path: string,
    result: Record<string, any>,
    write?: DocWrite,
    extra: { tokens?: ContinuationTokens; treeFindings?: readonly TreeHealthFinding[]; issues?: readonly Issue[]; images?: DocsToolContent[] } = {},
  ): Promise<Record<string | symbol, unknown>> {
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

    let blocking: Issue[] = [...(extra.issues ?? [])];
    const images: DocsToolContent[] = [...(extra.images ?? [])];
    if (docWrite && docWrite.before !== undefined) {
      const taskBaseline = taskBaselineOf(docWrite, path);
      const touched = new Set(touchedBlockIds(docWrite.before, result.doc, [...changedIds, ...opBlockIds(docWrite.ops)]));
      const pageKey = baselineKey(docWrite.project, path);
      const links = extractDocRefs(result.doc)
        .filter((ref) => ref.targetKind === "source")
        .map((ref) => ({ blockId: ref.sourceBlockId, path: ref.targetPath }));
      const codeLinks = context.codeLinks
        ? await context.codeLinks(store.docsRoot, String(path).replace(/\/doc\.json$/, "").replace(/\/+$/, ""), links)
        : undefined;
      const gated = await runWriteGate({
        doc: result.doc,
        project: docWrite.project,
        pageKey,
        taskId: docWrite.ctx.taskId,
        taskBaseline,
        touchedBlocks: touched,
        docsRoot: store.docsRoot,
        bundlePath: normalizeBundlePath(path),
        codeLinks,
        treeFindings: extra.treeFindings,
        judgmentEngine: context.judgmentEngine,
      });
      const rawBlocking: Issue[] = [...blocking, ...gated.blocking];

      // Render touched html and chart blocks, and touched text/table blocks with a layout issue (including advisory layout.table-fit).
      const layoutIssues: Issue[] = [
        ...rawBlocking,
        ...lintDocument(result.doc, { phase: "complete" })
          .findings.filter((f) => f.ruleId.startsWith("layout.") && f.blockId && touched.has(f.blockId))
          .map((f) => ruleMatchToIssue(f, pageKey)),
      ];
      const renderedByBlock = new Map<string, string | null>();
      for (const blockId of touched) {
        const block = result.doc.blocks[blockId];
        if (!block) continue;
        if (block.type === "html" || block.type === "chart" || block.type === "structured-table" || block.type === "paragraph") {
          const rendered = await renderRegistry.renderBlock(
            { blockId, blockType: block.type, doc: result.doc, issues: layoutIssues },
            renderOpts,
          );
          renderedByBlock.set(blockId, rendered?.data ?? null);
          if (rendered) {
            images.push(
              { type: "text", text: `block: ${blockId}` },
              { type: "image", data: rendered.data, mimeType: rendered.mimeType },
            );
          }
        }
      }

      // Run block-level multimodal Decisions Judge on touched blocks (deferring part-built blocks like canvas per page).
      const touchedForTracker = new Set(touched);
      let completedJudgeChecks = new Set<string>();
      if (judgeClient) {
        const scopeKey = pendingScopeKey(docWrite.ctx.taskId, pageKey);
        const readyToJudge: string[] = [];
        for (const blockId of touched) {
          const block = result.doc.blocks[blockId];
          if (!block) continue;
          const flushed = pendingJudgeBlocks.recordTouch(scopeKey, blockId, block.type);
          for (const id of flushed) {
            readyToJudge.push(id);
            touchedForTracker.add(id);
          }
          if (!pendingJudgeBlocks.isPending(scopeKey, blockId)) {
            readyToJudge.push(blockId);
          }
        }
        const judged = await evaluateBlocksWithJudge({
          doc: result.doc,
          blockIds: readyToJudge,
          docsRoot: store.docsRoot,
          bundlePath: normalizeBundlePath(path),
          renderedImages: renderedByBlock,
          loadSidecar: async (blockId) => {
            const loaded = await component(store, { project: docWrite.project, path, blockId });
            if (!loaded.ok) return undefined;
            return loaded.type === "canvas" ? loaded.canvas : loaded.sequence;
          },
        });
        rawBlocking.push(...judged.blocking);
        completedJudgeChecks = judged.completedChecks;
      }

      // Single TryTracker pass per write over all merged deterministic + Judge findings.
      // Preserve retry counters for judge.* checks when no verdict arrived (e.g. deadline timeout or fail-open).
      blocking = tryTracker.filterForWrite(
        docWrite.ctx.taskId,
        pageKey,
        touchedForTracker,
        dedupeIssues(rawBlocking),
        (block, check) => check.startsWith("judge.") && !completedJudgeChecks.has(`${block}\0${check}`),
      );
    }

    const hash = String(result.hash ?? result.docHash ?? result.componentHash ?? "saved");
    const tokens: ContinuationTokens = {
      ...(patchId ? { patch_id: patchId } : {}),
      ...(result.componentHash ? { component_hash: String(result.componentHash) } : {}),
      ...extra.tokens,
    };
    return buildMutationEnvelope({ hash, issues: blocking, tokens, images });
  }
  /** The document the task's first write to this page replaced: null for a page the task made, undefined with no task. */
  function taskBaselineOf(write: DocWrite, path: string): DocDocument | null | undefined {
    return write.ctx.taskId ? context.taskBaselines?.get(write.ctx.taskId, baselineKey(write.project, path)) : undefined;
  }
  /** Adds the actions of the target block to an "Unknown component action" refusal. Any other result passes through. */
  function nameKnownActions(result: Record<string, any>, prior: DocDocument | null | undefined, ops: DocOp[]): Record<string, any> {
    if (result.ok || !prior || result.issues?.[0]?.path !== "$.op.action") return result;
    const index = ops.findIndex((op) => op.type === "componentAction" && !ACTION_REGISTRY.has(op.action));
    const op = ops[index];
    if (op?.type !== "componentAction") return result;
    // An earlier op of the same batch can insert the target block.
    const reached = applyOps(prior, ops.slice(0, index), () => randomUUID());
    if (!reached.ok) return result;
    const [issue, ...rest] = result.issues;
    return { ...result, issues: [{ ...issue, message: `${issue.message} ${unknownActionHint(op.blockId, reached.doc.blocks[op.blockId], op.action)}` }, ...rest] };
  }
  async function apply(
    store: DocsStore,
    args: Record<string, any>,
    ops: DocOp[],
    ctx: DocsToolCallContext,
    before?: DocDocument,
    tokens?: ContinuationTokens,
  ): Promise<Record<string | symbol, unknown>> {
    if (ops.some((op) => op.type === "componentAction" && ACTION_REGISTRY.get(op.action) && "forward" in ACTION_REGISTRY.get(op.action)!)) {
      return failure("Sidecar actions require their typed component tool and expected_component_hash; they cannot be mixed into a document batch.");
    }
    const prior = before ?? await priorDoc(store, args.path);
    const result = nameKnownActions(await store.applyDocOps(args.path, ops, args.expected_hash), prior, ops);
    return applied(store, args.path, result, { ctx, project: args.project, before: prior, ops }, { tokens });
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
  const touchedSequenceSidecars = new Map<string, Set<string>>();
  function markSequenceTouched(taskId: string | undefined, project: string, src: string): void {
    if (!taskId) return;
    let set = touchedSequenceSidecars.get(taskId);
    if (!set) {
      set = new Set();
      touchedSequenceSidecars.set(taskId, set);
    }
    set.add(`${project}:${src}`);
  }
  function isSequenceTouched(taskId: string | undefined, project: string, src: string): boolean {
    if (!taskId) return true;
    return touchedSequenceSidecars.get(taskId)?.has(`${project}:${src}`) ?? false;
  }
  /** A saved sidecar edit: returns AgentMutationEnvelope with component_hash, patch_id, blocking issues and any render images. */
  async function componentApplied(
    store: DocsStore,
    path: string,
    blockId: string,
    docHash: string,
    result: Record<string, any>,
    findings: ComponentFinding[],
    options: {
      images?: DocsToolContent[];
      extraIssues?: readonly Issue[];
      extraTouchedBlocks?: readonly string[];
      completedJudgeChecks?: ReadonlySet<string>;
      taskId?: string;
      project?: string;
    } = {},
  ) {
    const rawIssues = [
      ...blockingFindings(findings).map((f) => componentFindingToIssue(f, blockId)),
      ...(options.extraIssues ?? []),
    ];
    const pageKey = options.project ? baselineKey(options.project, path) : normalizeBundlePath(path);
    const touchedSet = new Set([blockId, ...(options.extraTouchedBlocks ?? [])]);
    const completed = options.completedJudgeChecks ?? new Set<string>();
    const issues = options.taskId
      ? tryTracker.filterForWrite(
          options.taskId,
          pageKey,
          touchedSet,
          dedupeIssues(rawIssues),
          (b, c) => c.startsWith("judge.") && !completed.has(`${b}\0${c}`),
        )
      : dedupeIssues(rawIssues);
    return applied(store, path, { ...result, hash: docHash, componentHash: result.componentHash ?? result.hash }, undefined, {
      issues,
      images: options.images,
    });
  }
  const lintSequence = context.sequenceLinter === undefined ? installedSequenceLinter : context.sequenceLinter;

  const tools = [
    tool("docs_tree", "Discover the documentation tree for a project. Read documents through docs_read, never edit doc.json directly. tree_health reports numbered folders that break the sibling cap, numbering, single-child or depth rules.", obj({ project: str }), async (_, store) => {
      const tree = await store.tree();
      return { ok: true, tree, tree_health: await checkTreeHealthWithPages(tree, (path) => priorDoc(store, path)) };
    }),
    tool("docs_read", "Read the document, rendered markdown, stable block IDs, revision hash, and current writing findings. Use its hash as expected_hash on every edit.", obj(target), async (args, store) => {
      const result = await store.docGet(args.path);
      if (result.ok) {
        // A read has no task baseline. Tell writers which model warnings can
        // block new work without reporting inherited findings as failures.
        const lint = lintDocument(result.doc, { phase: "complete" });
        const findings = lint.findings.map(finding =>
          finding.severity === "warning" && isGatedStyleRule(finding.ruleId) && !SUPERSEDED_MODEL_RULES.has(finding.ruleId)
            ? { ...finding, blocks_if_introduced: true } : finding);
        return { ...result, expected_hash: result.hash, lint: { ...lint, findings } };
      }
      if (result.status !== 404) return result;
      return { ...result, detail: `${result.detail}. ${await missingPageHint(store.docsRoot, args.path, (path) => isReadablePage(store.docsRoot, path))}` };
    }, { rootBundleSelector: true }),
    tool("docs_check", "Run final document validation and writing checks. Returns the same base envelope (ok, hash, issues) plus advisory for non-blocking issues. Include task_id to gate on issues this task introduced.", obj(target), async (args, store, ctx) => {
      const result = await store.docGet(args.path);
      if (!result.ok) return result;
      const pageKey = baselineKey(args.project, args.path);
      const lint = lintDocument(result.doc, { phase: "complete" });
      const blocking: Issue[] = [];
      const advisory: Issue[] = [];

      // Hard lint errors always block.
      for (const match of lint.blocking) {
        blocking.push(ruleMatchToIssue(match, pageKey));
      }

      // Task baseline style gate (fail-open when no baseline / expired task).
      const baseline = ctx.taskId ? context.taskBaselines?.get(ctx.taskId, pageKey) : undefined;
      const taskLint = baseline !== undefined ? lintDocument(result.doc, { phase: "complete", ...(baseline ? { baseline } : {}) }) : undefined;
      const gatedStyle = taskLint ? styleGate(taskLint) : [];
      const gatedKeys = new Set<string>();
      for (const finding of gatedStyle) {
        if (SUPERSEDED_MODEL_RULES.has(finding.rule)) continue;
        const issue = styleFindingToIssue(finding, pageKey);
        gatedKeys.add(`${issue.check}\0${issue.block}`);
        if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
          advisory.push(issue);
        } else {
          blocking.push(issue);
        }
      }
      // Run cp4 STE rules + page density rules (one owner per rule).
      const cp4 = runCp4CheckRules(result.doc, baseline, pageKey, args.project);
      for (const issue of cp4.blocking) {
        gatedKeys.add(`${issue.check}\0${issue.block}`);
        if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
          advisory.push(issue);
        } else {
          blocking.push(issue);
        }
      }
      for (const issue of cp4.advisory) {
        advisory.push(issue);
      }
      // Filesystem-backed media asset existence check (scoped strictly to task-introduced assets).
      const mediaDisk = checkMediaAssetsOnDisk(result.doc, store.docsRoot, normalizeBundlePath(args.path), baseline);
      for (const issue of mediaDisk.blocking) {
        gatedKeys.add(`${issue.check}\0${issue.block}`);
        if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
          advisory.push(issue);
        } else {
          blocking.push(issue);
        }
      }
      for (const issue of mediaDisk.advisory) {
        advisory.push(issue);
      }
      // All other lint findings (pre-existing debt, ungated rules) go to advisory.
      for (const match of lint.findings) {
        if (SUPERSEDED_MODEL_RULES.has(match.ruleId)) continue;
        const issue = ruleMatchToIssue(match, pageKey);
        if (!gatedKeys.has(`${issue.check}\0${issue.block}`)) {
          advisory.push(issue);
        }
      }

      // Judged findings on blocks the task changed join the gate. Fails open when unavailable.
      if (baseline !== undefined && context.judgmentEngine) {
        const judged = await judgedStyleGate({ engine: context.judgmentEngine, baseline: baseline ?? null, doc: result.doc });
        if (judged.available) {
          for (const finding of judged.gate) {
            const issue = styleFindingToIssue(finding, pageKey);
            if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
              advisory.push(issue);
            } else {
              blocking.push(issue);
            }
          }
        }
      }

      // Component lints (Canvas and Sequence sidecars).
      const loadedSidecars = new Map<string, unknown>();
      const touchedComponentBlocks: string[] = [];
      for (const block of Object.values(result.doc.blocks)) {
        if (block.type === "canvas" || block.type === "sequence") {
          // Sequence blocks with no string `src` are owned by `sequence.src-missing` (with baseline scoping)
          // or legacy `sequenceId` references; avoid double-reporting them as unscoped `sequence.unreadable`.
          if (block.type === "sequence" && typeof block.props.src !== "string") continue;
          const checked = await component(store, { ...args, blockId: block.id });
          if (!checked.ok) {
            blocking.push({ check: `${block.type}.unreadable`, block: block.id, problem: checked.detail ?? "Unreadable component sidecar." });
            continue;
          }
          loadedSidecars.set(block.id, checked.type === "canvas" ? checked.canvas : checked.sequence);
          const findings = checked.type === "canvas"
            ? canvasFindings(checked.canvas, { finishing: true })
            : [
                ...sequenceStructuralFindings(checked.sequence, { includeAdvisory: lintSequence !== null }),
                ...sequenceLintFindings(checked.sequence, lintSequence),
              ];
          const blockingComp = checked.type === "sequence"
            ? findings.filter((f) => f.severity === "error")
            : blockingFindings(findings);
          const touched = ctx.taskId
            ? (checked.type === "canvas"
                ? canvasBaseline(ctx, args.project, checked.src) !== undefined
                : isSequenceTouched(ctx.taskId, args.project, checked.src))
            : true;
          if (touched) touchedComponentBlocks.push(block.id);
          const blockingSet = new Set(blockingComp);
          for (const finding of findings) {
            const issue = componentFindingToIssue(finding, block.id);
            if (blockingSet.has(finding) && touched) {
              if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
                advisory.push(issue);
              } else {
                blocking.push(issue);
              }
            } else {
              advisory.push(issue);
            }
          }
        }
      }

      // Multimodal Decisions Judge on touched blocks (and all blocks in audit mode without a task_id).
      if (judgeClient) {
        const flushed = pendingJudgeBlocks.flushAll(pendingScopeKey(ctx.taskId, pageKey));
        const targetBlocks = ctx.taskId && baseline !== undefined
          ? touchedBlockIds(baseline ?? null, result.doc, [...flushed, ...touchedComponentBlocks])
          : Object.keys(result.doc.blocks);
        const judged = await evaluateBlocksWithJudge({
          doc: result.doc,
          blockIds: targetBlocks,
          docsRoot: store.docsRoot,
          bundlePath: normalizeBundlePath(args.path),
          sidecars: loadedSidecars,
        });
        for (const issue of judged.blocking) {
          if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
            advisory.push(issue);
          } else {
            blocking.push(issue);
          }
        }
        advisory.push(...judged.advisory);
      }

      // Code links on a Codebase's docs folder.
      const links = extractDocRefs(result.doc).filter((ref) => ref.targetKind === "source").map((ref) => ({ blockId: ref.sourceBlockId, path: ref.targetPath }));
      const codeLinks = context.codeLinks ? await context.codeLinks(store.docsRoot, String(args.path).replace(/\/doc\.json$/, "").replace(/\/+$/, ""), links) : undefined;
      for (const issue of codeLinkReportToIssues(codeLinks)) {
        if (tryTracker.isSuppressed(ctx.taskId, pageKey, issue.block, issue.check)) {
          advisory.push(issue);
        } else {
          blocking.push(issue);
        }
      }

      // Tree health on the page's folder and its children.
      const folder = parentBundlePath(args.path);
      const treeHealth = await checkTreeHealthWithPages(await store.tree(), (path) => priorDoc(store, path), [folder, normalizeBundlePath(args.path)]);
      for (const finding of treeHealth.findings) {
        const issue = treeHealthFindingToIssue(finding);
        if (ctx.taskId && baseline === null && finding.path === folder && GATED_TREE_RULES.has(finding.ruleId)) {
          blocking.push(issue);
        } else {
          advisory.push(issue);
        }
      }

      return buildCheckEnvelope({
        hash: result.hash,
        issues: dedupeIssues(blocking),
        advisory: dedupeIssues(advisory),
      });
    }, { outputSchema: docsCheckOutputSchema() }),
    tool("docs_create", "Create a new blank documentation bundle through the existing tree service. Refuses an existing destination. Write the whole page in one docs_apply_ops batch, then run docs_check.", obj({ ...target, title: str, expected_absent: Type.Literal(true) }), async (args, store, ctx) => {
      await confined(store.docsRoot, resolve(store.docsRoot, ".changesets"));
      const staged = await store.changesetStage({ summary: `Create ${args.title}`, entries: [], treeOps: [{ kind: "create-doc", docPath: args.path, title: args.title, position: 0 }] });
      if (!staged.ok) return staged;
      const accepted = await store.changesetAccept(staged.changeset.id);
      if (!accepted.ok) return accepted;
      const doc = await store.docGet(args.path);
      if (!doc.ok) return doc;
      pinBaseline({ ctx, project: args.project, before: null }, args.path);
      const treeHealth = treeHealthForPaths(await store.tree(), [parentBundlePath(args.path)]);
      const treeIssues = dedupeIssues(treeHealth.findings.filter((f) => GATED_TREE_RULES.has(f.ruleId)).map(treeHealthFindingToIssue));
      return buildMutationEnvelope({
        hash: doc.hash,
        issues: treeIssues,
        tokens: { creation_id: staged.changeset.id },
      });
    }, { mutating: true, outputSchema: mutationEnvelopeSchema(["creation_id"]) }),
    tool("docs_move", "Preview moving or renaming a page or entire section with descendants, or moving an asset. Send exactly one of to (the destination path) or name (a new folder name inside the same parent). Apply with preview:false and expected_tree_hash.",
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
        const treeHealth = treeHealthForPaths(await store.tree(), [parentBundlePath(args.path), parentBundlePath(destination)]);
        const issues = dedupeIssues(treeHealth.findings.filter((f) => GATED_TREE_RULES.has(f.ruleId)).map(treeHealthFindingToIssue));
        const treeHash = moved.tree_hash ?? moved.treeHash;
        const treeChangeId = moved.tree_change_id ?? moved.treeChangeId;
        const movedDoc = await store.docGet(destination);
        const hash = movedDoc.ok ? movedDoc.hash : String(treeHash ?? treeChangeId ?? "moved");
        return buildMutationEnvelope({
          hash,
          issues,
          tokens: {
            ...(treeHash ? { tree_hash: String(treeHash) } : {}),
            ...(treeChangeId ? { tree_change_id: String(treeChangeId) } : {}),
          },
        });
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
    tool("docs_delete", "Preview deleting a page or subtree and bundled assets. Set recursive:true for descendants. Apply reviewed deletion with preview:false and expected_tree_hash.",
      obj({ ...writeTarget, preview: Type.Optional(Type.Boolean()), expected_tree_hash: Type.Optional(str), recursive: Type.Optional(Type.Boolean()) }),
      async (args,store) => {
        if (isAssetPath(args.path)) {
          if (args.recursive === true) return invalid("/recursive", "recursive deletes a page's descendants. An asset has none.");
          return store.manageFiles({kind:"asset",path:args.path,expected_hash:args.expected_hash,preview:args.preview,expected_tree_hash:args.expected_tree_hash});
        }
        await confined(store.docsRoot,resolve(store.docsRoot,".changesets"));
        const deleted: Record<string, any> = await mutateTree(store,args);
        if (args.preview !== false || !deleted.ok) return deleted;
        const treeHash = deleted.tree_hash ?? deleted.treeHash;
        const treeChangeId = deleted.tree_change_id ?? deleted.treeChangeId;
        return buildMutationEnvelope({
          hash: String(treeHash ?? treeChangeId ?? "deleted"),
          tokens: {
            ...(treeHash ? { tree_hash: String(treeHash) } : {}),
            ...(treeChangeId ? { tree_change_id: String(treeChangeId) } : {}),
          },
        });
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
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
      async (args,store) => {
        const restored: Record<string, any> = await store.restoreManagedFiles(args.tree_change_id,args.preview,args.expected_tree_hash);
        if (args.preview !== false || !restored.ok) return restored;
        const treeHash = restored.tree_hash ?? restored.treeHash;
        const treeChangeId = restored.tree_change_id ?? restored.treeChangeId;
        return buildMutationEnvelope({
          hash: String(treeHash ?? treeChangeId ?? "restored"),
          tokens: {
            ...(treeHash ? { tree_hash: String(treeHash) } : {}),
            ...(treeChangeId ? { tree_change_id: String(treeChangeId) } : {}),
          },
        });
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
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
        const result: Record<string, any>=args.component==="canvas"?await store.createCanvasSidecar({docPath,src,canvas:args.document,originalHash:args.expected_hash,insertMdx:false}):await store.createSequenceSidecar({docPath,src,sequence:args.document,originalHash:args.expected_hash});
        if(!result.ok)return {...result,src};
        const componentHash = String(result.componentHash ?? result.hash ?? "created");
        if(args.component==="sequence"){
          const key=componentSidecarPath(args.path,"sequence",src);
          if(key)markSequenceTouched(ctx.taskId,args.project,key);
          return buildMutationEnvelope({ hash: args.expected_hash, tokens: { component_hash: componentHash, src } });
        }
        // A board this task created counts as touched by the task in docs_check.
        const board=args.document as CanvasDocument;const empty={...board,objects:[]};
        const key=componentSidecarPath(args.path,"canvas",src);
        if(ctx.taskId&&key&&canvasBaseline(ctx,args.project,key)===undefined)context.taskCanvasBaselines?.set(ctx.taskId,`${args.project}:${key}`,empty);
        const issues = dedupeIssues(blockingFindings(canvasFindings(board)).map((f) => componentFindingToIssue(f, src)));
        return buildMutationEnvelope({ hash: args.expected_hash, issues, tokens: { component_hash: componentHash, src } });
      }, { rootBundleSelector: true, mutating: true, outputSchema: mutationEnvelopeSchema(["component_hash", "src"]) }),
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
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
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
      obj({project:str,changeset_id:str,decision:Type.Union([Type.Literal("accept"),Type.Literal("reject")])}),async(args,store)=>{
        if(args.decision!=="accept")return store.changesetReject(args.changeset_id,undefined,"person");
        const accepted: Record<string, any>=await store.changesetAccept(args.changeset_id,undefined,"person");
        if(!accepted.ok)return accepted;
        return buildMutationEnvelope({ hash: String(accepted.changeset?.id ?? args.changeset_id) });
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
    tool("docs_history", "List the saved versions of a page, newest first: hash, time, writer and whether it is the live version. Every save records one.",
      obj({project:str,path:str}),(args,store)=>store.history(args.path)),
    tool("docs_history_restore", "Restore a page to one version from docs_history. The restore is a new version (writer restore); every older version stays. Pass the docs_read hash as expected_hash.",
      obj({project:str,path:str,hash:Type.String({minLength:64,maxLength:64}),expected_hash:Type.Optional(Type.String({minLength:1}))}),async(args,store)=>{
        const restored: Record<string, any>=await store.historyRestore(args.path,args.hash,args.expected_hash);
        if(!restored.ok)return restored;
        return buildMutationEnvelope({ hash: String(restored.hash ?? args.hash) });
      }, { mutating: true, outputSchema: mutationEnvelopeSchema([]) }),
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
        const result: Record<string, any> = await store.manageFiles({kind:"title",path:args.path,title:args.title,expected_hash:args.expected_hash,preview:args.preview,expected_tree_hash:args.expected_tree_hash});
        if (!result.ok || !result.applied || before === undefined) return result;
        pinBaseline({ ctx, project: args.project, before }, args.path);
        const after = await store.docGet(args.path);
        const hash = after.ok ? after.hash : String(result.treeHash ?? "saved");
        const pageKey = baselineKey(args.project, args.path);
        const taskBaseline = taskBaselineOf({ ctx, project: args.project, before }, args.path);
        const gated = after.ok
          ? await runWriteGate({
              doc: after.doc,
              project: args.project,
              pageKey,
              taskId: ctx.taskId,
              taskBaseline,
              touchedBlocks: new Set<string>(),
              judgmentEngine: context.judgmentEngine,
              tryTracker,
            })
          : { blocking: [] };
        const treeHash = result.tree_hash ?? result.treeHash;
        const treeChangeId = result.tree_change_id ?? result.treeChangeId;
        return buildMutationEnvelope({
          hash,
          issues: gated.blocking,
          tokens: {
            ...(treeHash ? { tree_hash: String(treeHash) } : {}),
            ...(treeChangeId ? { tree_change_id: String(treeChangeId) } : {}),
          },
        });
      }, { mutating: true, outputSchema: previewOrEnvelopeSchema }),
    tool("docs_apply_ops", "Apply a batch of typed document operations atomically and immediately. Keeps block IDs stable. Invalid structure or a stale hash leaves the document unchanged. Use component tools for sidecars.", obj({ ...writeTarget, ops: Type.Array(opSchema, { minItems: 1, maxItems: 1000 }) }), (args, store, ctx) => apply(store, args, args.ops, ctx), { mutating: true, outputSchema: mutationEnvelopeSchema(["patch_id"]) }),
    tool("docs_insert", "Insert a component block using registry defaults, returning its generated blockId. Supply initial props or markdown when useful, then edit using its component tools. Code and pseudocode text is stored verbatim.", obj({ ...writeTarget, parentId: id, index: Type.Integer({ minimum: 0 }), type: blockType, props: Type.Optional(record), markdown: Type.Optional(Type.String()) }), async (args, store, ctx) => {
      if (args.markdown !== undefined && !stateFor(args.type).carriesText) return failure("This component carries structured props, not markdown text.");
      const blockId = randomUUID();
      const verbatimText = args.type === "code" || args.type === "pseudocode";
      const textSpans = args.markdown === undefined
        ? undefined
        : verbatimText
          ? (args.markdown.length > 0 ? [{ insert: args.markdown }] : [])
          : inlineToDelta(args.markdown).spans;
      const props = { ...emptyStateFor(args.type), ...args.props };
      if (["canvas", "sequence", "image", "video"].includes(args.type) && typeof props.src === "string") props.src = canonicalBundleSrc(props.src);
      if (args.type === "app-embed" && typeof props.poster === "string") props.poster = canonicalBundleSrc(props.poster);
      return apply(store, args, [{ type: "insertBlock", blockId, parentId: args.parentId, index: args.index, blockType: args.type, props, ...(textSpans !== undefined ? { text: textSpans } : {}) }], ctx, undefined, { blockId });
    }, { mutating: true, outputSchema: mutationEnvelopeSchema(["patch_id", "blockId"]) }),
    tool("docs_write_text", "Replace one text block with inline markdown, preserving its ID and props. Code and pseudocode text is stored verbatim. Use docs_apply_ops for structural changes and component tools for structured content.", obj({ ...writeTarget, blockId: id, markdown: Type.String() }), async (args, store, ctx) => {
      const loaded = await store.docGet(args.path);
      if (!loaded.ok) return loaded;
      const block = loaded.doc.blocks[args.blockId];
      if (!block || !stateFor(block.type).carriesText) return failure("blockId must name a text-bearing block.");
      const verbatimText = block.type === "code" || block.type === "pseudocode";
      const textSpans = verbatimText
        ? (args.markdown.length > 0 ? [{ insert: args.markdown }] : [])
        : inlineToDelta(args.markdown).spans;
      return apply(store, args, [{ type: "updateBlock", blockId: args.blockId, text: textSpans }], ctx, loaded.doc);
    }, { mutating: true, outputSchema: mutationEnvelopeSchema(["patch_id"]) }),
    tool("docs_component_read", "Read the Canvas or Sequence sidecar referenced by a document block, including its hash. Use that hash as expected_component_hash and doc_hash as expected_hash in component action tools.", obj({ ...target, blockId: id }), (args, store) => component(store, args)),
    tool("docs_annotations", "Read annotation requests and discussion attached to a documentation page.", obj(target), (args, store) => store.annotations(args.path)),
    tool("docs_undo", "Undo a patch returned by this connection for this project. Undo refuses when subsequent edits changed the target. Patch history lasts for the local service process lifetime.", obj({ project: str, patch_id: str }), async (args, store) => {
      const patch = patches.get(args.patch_id);
      if (!patch || patch.root !== store.docsRoot) return failure("Patch not found for this project in the current service.", 404);
      for (const file of patch.files) await confined(store.docsRoot, file);
      const result: Record<string, any> = await store.undoPatch(args.patch_id);
      if (!result.ok) return result;
      patches.delete(args.patch_id);
      store.publishChange({ path: patch.path, changedIds: [], patchId: args.patch_id, actor: "undo" });
      const after = await store.docGet(patch.path);
      return buildMutationEnvelope({ hash: after.ok ? after.hash : String(result.hash ?? "undone") });
    }, { mutating: true, outputSchema: mutationEnvelopeSchema([]) }),
  ];
  for (const bundle of ALL_COMPONENTS) for (const action of bundle.actions as readonly ComponentAction[]) {
    const forwarded = "forward" in action;
    if (forwarded && action.forward.authority !== "canvas" && action.forward.authority !== "sequence") continue;
    const name = actionToolName(action.action);
    tools.push(tool(name, `${action.description} Applies immediately to ${action.blockType}. ${forwarded ? "Read docs_component_read first for both revision hashes." : "Use the current docs_read hash."}`,
      // Linked development packages may resolve separate TypeBox declarations;
      // their runtime schemas use the same Symbol.for markers.
      obj({ ...writeTarget, blockId: id, params: action.params as unknown as TSchema, ...(forwarded ? { expected_component_hash: str } : {}) }), async (args, store, ctx) => {
        const op: Extract<DocOp, { type: "componentAction" }> = { type: "componentAction", blockId: args.blockId, action: action.action, params: args.params };
        if (!forwarded) return apply(store, args, [op], ctx);
        const read = await component(store, args);
        if (!read.ok) return read;
        if (action.forward.authority === "sequence") {
          const result: Record<string, any> = await store.forwardSequenceAction(args.path, op, args.expected_hash, args.expected_component_hash);
          // A program or document the sequence diagnostics flag is refused.
          if (!result.ok) return result;
          const { program: _program, svg: _svg, ...rest } = result;
          const image = await renderRegistry.renderBlock(
            { blockId: args.blockId, blockType: "sequence", sidecar: result.sequence },
            renderOpts,
          );
          const images: DocsToolContent[] | undefined = image
            ? [{ type: "text", text: `block: ${args.blockId}` }, { type: "image", data: image.data, mimeType: image.mimeType }]
            : undefined;
          if (read.type === "sequence") markSequenceTouched(ctx.taskId, args.project, read.src);
          const seqErrors = sequenceStructuralFindings(result.sequence, { includeAdvisory: false });
          let judgeBlocking: Issue[] = [];
          let seqCompletedJudgeChecks: Set<string> | undefined;
          if (judgeClient) {
            const page = await store.docGet(args.path);
            if (page.ok) {
              const renderedMap = new Map([[args.blockId, image?.data ?? null]]);
              const judged = await evaluateBlocksWithJudge({
                doc: page.doc,
                blockIds: [args.blockId],
                docsRoot: store.docsRoot,
                bundlePath: normalizeBundlePath(args.path),
                renderedImages: renderedMap,
                sidecars: new Map([[args.blockId, result.sequence]]),
              });
              judgeBlocking = judged.blocking;
              seqCompletedJudgeChecks = judged.completedChecks;
            }
          }
          return componentApplied(store, args.path, args.blockId, read.doc_hash, rest, seqErrors, {
            images,
            extraIssues: judgeBlocking,
            completedJudgeChecks: seqCompletedJudgeChecks,
            taskId: ctx.taskId,
            project: args.project,
          });
        }
        const result: Record<string, any> = await store.forwardCanvasAction(args.path, op, args.expected_hash, args.expected_component_hash);
        if (!result.ok || read.type !== "canvas") return result;
        // Only a saved edit touches the board. docs_check then marks the board touched_by_task.
        if (ctx.taskId && canvasBaseline(ctx, args.project, read.src) === undefined) context.taskCanvasBaselines?.set(ctx.taskId, `${args.project}:${read.src}`, read.canvas);
        const flushedCanvas = pendingJudgeBlocks.recordTouch(pendingScopeKey(ctx.taskId, baselineKey(args.project, args.path)), args.blockId, "canvas");
        let flushedJudgeBlocking: Issue[] = [];
        let flushedCompletedJudgeChecks: Set<string> | undefined;
        if (flushedCanvas.length > 0 && judgeClient) {
          const page = await store.docGet(args.path);
          if (page.ok) {
            const judged = await evaluateBlocksWithJudge({
              doc: page.doc,
              blockIds: flushedCanvas,
              docsRoot: store.docsRoot,
              bundlePath: normalizeBundlePath(args.path),
              loadSidecar: async (flushedId) => {
                const loaded = await component(store, { project: args.project, path: args.path, blockId: flushedId });
                if (!loaded.ok) return undefined;
                return loaded.type === "canvas" ? loaded.canvas : loaded.sequence;
              },
            });
            flushedJudgeBlocking = judged.blocking;
            flushedCompletedJudgeChecks = judged.completedChecks;
          }
        }
        const findings = canvasFindings(result.canvas);
        const canvasImage = await renderRegistry.renderBlock(
          { blockId: args.blockId, blockType: "canvas", sidecar: result.canvas },
          renderOpts,
        );
        const canvasImages: DocsToolContent[] | undefined = canvasImage
          ? [{ type: "text", text: `block: ${args.blockId}` }, { type: "image", data: canvasImage.data, mimeType: canvasImage.mimeType }]
          : undefined;
        return componentApplied(store, args.path, args.blockId, read.doc_hash, result, findings, {
          images: canvasImages,
          extraIssues: flushedJudgeBlocking,
          extraTouchedBlocks: flushedCanvas,
          completedJudgeChecks: flushedCompletedJudgeChecks,
          taskId: ctx.taskId,
          project: args.project,
        });
      }, { mutating: true, outputSchema: mutationEnvelopeSchema(forwarded ? ["component_hash", "patch_id"] : ["patch_id"]) }));
  }
  return tools;
}
