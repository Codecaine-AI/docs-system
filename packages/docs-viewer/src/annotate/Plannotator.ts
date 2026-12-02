/**
 * Plannotator v1 (M2 Checkpoint 5, TG5.3).
 *
 * An annotation surface over a doc's `annotations.json` (annotations are
 * workflow state and live ONLY in the bundle's annotations.json, never
 * inside doc.json/.canvas.json). An annotation marks a spot in the doc and
 * requests a change; agents process them.
 *
 * The panel UI/state is the Effect UI `AnnotationPanel` of
 * `@codecaine-ai/annotations/effect`, rendered here as a child. This module is
 * the docs-shaped wrapper. It keeps the public types (`PlannotatorProps`,
 * `PlannotatorSelection`) and supplies the docs-specific pieces: the
 * `targetKey`/`targetLabel` grouping functions (whose exact strings are a
 * DOM/test contract via `data-plannotator-target` and visible labels) and
 * the dangling-target detection over the doc + canvas index.
 *
 * Callbacks whose Promise the panel awaits (add, resolve, reply, run agent,
 * undo) stay functions in props. The panel asks for them through
 * `AnnotationHost`: each write comes back to this component as a
 * `RequestedWrite` message, so it runs with the latest props (the latest
 * selection and callbacks). The two that return nothing are events:
 * `RequestedClearSelection` (was `onClearSelection`) and
 * `RequestedFocusTarget` (was `onFocusTarget`, enabled by `focusesTargets`).
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import {
  AnnotationHost,
  AnnotationHostError,
  AnnotationPanel,
  HostSlots,
  type AnnotationRow,
} from "@codecaine-ai/annotations/effect";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import {
  detectDanglingTargets,
  type AnnotationIntent,
  type AnnotationTarget,
  type DocAnnotation,
} from "@codecaine-ai/docs-model/annotations-schema";
import { Context, Deferred, Effect, Exit, Layer, Queue, Schema, Stream } from "effect";

/** What's currently selected as an annotation target, before it's submitted. */
export type PlannotatorSelection =
  | { kind: "block"; blockId: string; label?: string }
  | {
      kind: "canvas-object";
      canvasSrc: string;
      objectId?: string;
      connectionId?: string;
      region?: { x: number; y: number; width: number; height: number };
      label?: string;
    }
  | {
      /** See docs-model's text-range target for the offset convention. */
      kind: "text-range";
      blockId: string;
      start: number;
      end: number;
      quote: string;
      label?: string;
    };

type CanvasSets = Record<string, { objectIds: ReadonlySet<string>; connectionIds: ReadonlySet<string> }>;
type AddAnnotation = (input: { target: AnnotationTarget; body: string; intent: AnnotationIntent }) => Promise<void>;
type ResolveAnnotation = (annotationId: string) => Promise<void>;
type AddReply = (annotationId: string, body: string) => Promise<void>;
type RunAgent = (annotationId: string) => Promise<
  | { ok: true; summary: string; patchId: string; changedIds: string[] }
  | { ok: false; detail: string }
>;
type UndoPatch = (
  patchId: string,
  changedIds?: string[],
) => Promise<{ ok: true } | { ok: false; detail: string }>;

// Host data and callbacks compare by identity: keep each one stable across renders.
const byIdentity = <A>(is: (value: unknown) => value is A) => {
  const declared = Schema.declare(is);
  return Schema.overrideToEquivalence<typeof declared>(() => (a, b) => a === b)(declared);
};
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const isFunction = (value: unknown): value is (...args: never) => unknown => typeof value === "function";

const AnnotationList = byIdentity((value: unknown): value is Array<DocAnnotation> => Array.isArray(value));
const DocDocumentData = byIdentity((value: unknown): value is DocDocument => isObject(value));
const CanvasSetsData = byIdentity((value: unknown): value is CanvasSets => isObject(value));
const SelectionData = byIdentity((value: unknown): value is PlannotatorSelection => isObject(value));
const TargetData = byIdentity((value: unknown): value is AnnotationTarget => isObject(value));
const AddAnnotationFn = byIdentity((value: unknown): value is AddAnnotation => isFunction(value));
const ResolveAnnotationFn = byIdentity((value: unknown): value is ResolveAnnotation => isFunction(value));
const AddReplyFn = byIdentity((value: unknown): value is AddReply => isFunction(value));
const RunAgentFn = byIdentity((value: unknown): value is RunAgent => isFunction(value));
const UndoPatchFn = byIdentity((value: unknown): value is UndoPatch => isFunction(value));

export const PlannotatorProps = Schema.Struct({
  /** All annotations for the current doc bundle (raw, unfiltered by status). */
  annotations: AnnotationList,
  /** The doc being annotated, for dangling block-target detection. Null while loading. */
  document: Schema.NullOr(DocDocumentData),
  /**
   * Canvas object/connection id sets keyed by canvas src, for dangling
   * canvas-object-target detection. Pass undefined/null while the index is
   * still LOADING — canvas-target checks are then skipped entirely (see
   * `detectDanglingTargets`). Once loaded, omit entries for srcs that
   * failed to resolve and those annotations surface as dangling.
   */
  canvases: Schema.optional(Schema.NullOr(CanvasSetsData)),
  /** Current pending selection (set by the host in response to a block/canvas-object click). */
  selection: Schema.NullOr(SelectionData),
  /** Submits a new annotation against `selection`. Host performs the actual API call. */
  onAddAnnotation: AddAnnotationFn,
  /** Marks an annotation resolved. Host performs the actual API call. */
  onResolveAnnotation: ResolveAnnotationFn,
  /** Adds a reply to an annotation thread. Optional — omit for read-only threads. */
  onAddReply: Schema.optional(AddReplyFn),
  /** The target buttons emit `RequestedFocusTarget` (was `onFocusTarget`). Off: they are disabled. */
  focusesTargets: Schema.optional(Schema.Boolean),
  /**
   * Kicks off an agent run for an `agent-request` annotation. Host performs
   * the actual API call (runDocAgentRequest). Optional — omit to not render
   * the Run-agent button at all.
   */
  onRunAgent: Schema.optional(RunAgentFn),
  /**
   * Undoes a previously-applied agent patch. Host performs the actual API
   * call (undoDocPatch). Optional — omit to not render the Undo button at
   * all. `changedIds` is the run's recorded `agentRun.changedIds`, passed
   * back so the host can flash the reverted targets.
   */
  onUndoPatch: Schema.optional(UndoPatchFn),
  isSubmitting: Schema.optional(Schema.Boolean),
  className: Schema.optional(Schema.String),
  /**
   * Render the inline composer for the pending selection (AnnotationPanel
   * passthrough). Hosts using the anchored composer popover pass false — the
   * panel then renders the annotation list only.
   */
  showComposer: Schema.optional(Schema.Boolean),
  /** Empty-list text (AnnotationPanel passthrough). */
  emptyState: Schema.optional(Schema.String),
});
export type PlannotatorProps = typeof PlannotatorProps.Type;

/** What the panel asks of the host. */
export const PlannotatorEvents = UiSchema.TaggedEnum({
  /** Clear the pending selection (e.g. composer cancel). */
  RequestedClearSelection: {},
  /** Jump the viewer to an annotation's target (scroll to block / focus canvas object). */
  RequestedFocusTarget: { target: TargetData },
});
export type PlannotatorEvents = typeof PlannotatorEvents.Type;

/** One write the panel asked the host for. */
export const PlannotatorWrite = UiSchema.TaggedEnum({
  AddAnnotation: { body: Schema.String, intent: Schema.String },
  ResolveAnnotation: { annotationId: Schema.String },
  RunAgent: { annotationId: Schema.String },
  UndoPatch: { patchId: Schema.String, changedIds: Schema.optionalKey(Schema.Array(Schema.String)) },
  AddReply: { annotationId: Schema.String, body: Schema.String },
});
export type PlannotatorWrite = typeof PlannotatorWrite.Type;

export const PlannotatorMessage = UiSchema.TaggedEnum({
  RequestedClearSelection: {},
  /** A group label asks to focus the target of this annotation. */
  RequestedFocusAnnotation: { annotationId: Schema.String },
  /** The panel waits on write `id`: run it with the latest props. */
  RequestedWrite: { id: Schema.Number, write: PlannotatorWrite },
});
export type PlannotatorMessage = typeof PlannotatorMessage.Type;

/** Collapse whitespace + truncate — the text-range label's quote form. */
function quoteLabelText(quote: string): string {
  const normalized = quote.replace(/\s+/g, " ").trim();
  return normalized.length > 40 ? `${normalized.slice(0, 39)}…` : normalized;
}

// NOTE: these strings are a compat contract (data-plannotator-target attrs and
// visible labels) and intentionally differ from docsAnnotationSchema's adapter
// key/label format — do not swap them for the schema's targetKey/targetLabel.
// (text-range is new with the anchored-composer UX and matches the schema's
// format — it has no divergent historical contract.)
function targetKey(target: AnnotationTarget): string {
  if (target.kind === "block") return `block:${target.blockId}`;
  if (target.kind === "text-range") {
    return `text-range:${target.blockId}:${target.start}-${target.end}`;
  }
  if (target.objectId) return `canvas-object:${target.canvasSrc}:obj:${target.objectId}`;
  if (target.connectionId) return `canvas-object:${target.canvasSrc}:conn:${target.connectionId}`;
  if (target.region) {
    return `canvas-object:${target.canvasSrc}:region:${target.region.x},${target.region.y}`;
  }
  return `canvas-object:${target.canvasSrc}`;
}

function targetLabel(target: AnnotationTarget): string {
  if (target.kind === "block") return `Block ${target.blockId}`;
  if (target.kind === "text-range") return `Text "${quoteLabelText(target.quote)}"`;
  if (target.objectId) return `Canvas object ${target.objectId}`;
  if (target.connectionId) return `Canvas connection ${target.connectionId}`;
  if (target.region) return `Canvas region @ (${target.region.x}, ${target.region.y})`;
  return `Canvas ${target.canvasSrc}`;
}

function selectionToTarget(selection: PlannotatorSelection): AnnotationTarget {
  if (selection.kind === "block") return { kind: "block", blockId: selection.blockId };
  if (selection.kind === "text-range") {
    return {
      kind: "text-range",
      blockId: selection.blockId,
      start: selection.start,
      end: selection.end,
      quote: selection.quote,
    };
  }
  return definedFields({
    kind: "canvas-object" as const,
    canvasSrc: selection.canvasSrc,
    objectId: selection.objectId,
    connectionId: selection.connectionId,
    region: selection.region,
  });
}

type DefinedFields<T> =
  & { [K in keyof T as undefined extends T[K] ? never : K]: T[K] }
  & { [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined> };

/** The object without its undefined fields, as an optional field must be left out. */
function definedFields<T extends object>(value: T): DefinedFields<T> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) if (field !== undefined) out[key] = field;
  return out as DefinedFields<T>;
}


/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

interface PanelRows {
  readonly document: DocDocument | null;
  readonly canvases: CanvasSets | null | undefined;
  readonly rows: ReadonlyArray<AnnotationRow>;
}

// The rows of the last (document, canvases) for each annotation list: a new
// selection renders again without detecting the dangling targets again.
const rowsCache = new WeakMap<ReadonlyArray<DocAnnotation>, PanelRows>();

/** Each annotation as the panel shows it: its target's key and label, and its dangling reason. */
function panelRows(props: PlannotatorProps): ReadonlyArray<AnnotationRow> {
  const cached = rowsCache.get(props.annotations);
  if (cached && cached.document === props.document && cached.canvases === props.canvases) return cached.rows;
  const dangling = new Map(
    detectDanglingTargets({ schemaVersion: 1, annotations: props.annotations }, props.document, props.canvases)
      .map((entry) => [entry.annotationId, entry.reason]),
  );
  const rows = props.annotations.map((annotation): AnnotationRow => {
    const reason = dangling.get(annotation.id);
    return {
      id: annotation.id,
      targetKey: targetKey(annotation.target),
      targetLabel: targetLabel(annotation.target),
      body: annotation.body,
      intent: annotation.intent,
      author: annotation.author,
      status: annotation.status,
      createdAt: annotation.createdAt,
      ...(annotation.agentRun === undefined ? {} : { agentRun: annotation.agentRun }),
      ...(annotation.replies === undefined ? {} : { replies: annotation.replies }),
      ...(reason === undefined ? {} : { danglingReason: reason }),
    };
  });
  rowsCache.set(props.annotations, { document: props.document, canvases: props.canvases, rows });
  return rows;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

/**
 * The writes the panel waits on, for one Plannotator. `AnnotationHost` puts
 * each write here and waits; the Plannotator receives it as `RequestedWrite`
 * and runs it with its latest props through `PerformWrite`, which settles it.
 */
class PlannotatorWrites extends Context.Service<
  PlannotatorWrites,
  {
    readonly requests: Queue.Queue<{ readonly id: number; readonly write: PlannotatorWrite }>;
    readonly ask: (write: PlannotatorWrite) => Effect.Effect<unknown, AnnotationHostError>;
    readonly settle: (id: number, exit: Exit.Exit<unknown, AnnotationHostError>) => Effect.Effect<void>;
  }
>()("docs-viewer/PlannotatorWrites") {
  static readonly layer = Layer.effect(
    this,
    Effect.gen(function* () {
      const requests = yield* Queue.unbounded<{ readonly id: number; readonly write: PlannotatorWrite }>();
      const pending = new Map<number, Deferred.Deferred<unknown, AnnotationHostError>>();
      let next = 0;
      return {
        requests,
        ask: (write) =>
          Effect.suspend(() => {
            const id = next++;
            return Deferred.make<unknown, AnnotationHostError>().pipe(
              Effect.tap((deferred) => Effect.sync(() => pending.set(id, deferred))),
              Effect.tap(() => Queue.offer(requests, { id, write })),
              Effect.flatMap(Deferred.await),
              Effect.ensuring(Effect.sync(() => pending.delete(id))),
            );
          }),
        settle: (id, exit) =>
          Effect.suspend(() => {
            const deferred = pending.get(id);
            pending.delete(id);
            return deferred === undefined ? Effect.void : Deferred.done(deferred, exit).pipe(Effect.asVoid);
          }),
      };
    }),
  );
}

/** The host's Promise call for one write, made from the latest props. */
type WriteCall = () => Promise<unknown>;
const WriteCallFn = byIdentity((value: unknown): value is WriteCall => isFunction(value));

/**
 * Runs one write's Promise call and settles the panel's wait with its result.
 * It yields once first, so the work the host queued during the call (such as
 * a message to itself) runs before the panel reacts, as with the React panel.
 */
class PerformWrite extends Command.Service<PerformWrite>()("docs-viewer/PerformWrite", {
  args: { id: Schema.Number, call: WriteCallFn },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const writes = yield* PlannotatorWrites;
      return ({ id, call }) =>
        Effect.tryPromise({ try: call, catch: (cause) => new AnnotationHostError({ cause }) }).pipe(
          Effect.exit,
          Effect.tap(() => Effect.yieldNow),
          Effect.flatMap((exit) => writes.settle(id, exit)),
        );
    }),
  );
}

const missing = (name: string): WriteCall => () => Promise.reject(new Error(`The host has no ${name}.`));

/** The Promise call for `write`, from the host's latest props. */
function writeCall(props: PlannotatorProps, write: PlannotatorWrite): WriteCall {
  switch (write._tag) {
    case "AddAnnotation": {
      const { selection, onAddAnnotation } = props;
      if (selection === null) return missing("selection");
      // The panel's intents come from its default note/agent-request
      // options, so the wide engine string is the narrow docs union.
      const input = { target: selectionToTarget(selection), body: write.body, intent: write.intent as AnnotationIntent };
      return () => onAddAnnotation(input);
    }
    case "ResolveAnnotation":
      return () => props.onResolveAnnotation(write.annotationId);
    case "RunAgent": {
      const { onRunAgent } = props;
      return onRunAgent === undefined ? missing("agent runner") : () => onRunAgent(write.annotationId);
    }
    case "UndoPatch": {
      const { onUndoPatch } = props;
      const changedIds = write.changedIds === undefined ? undefined : [...write.changedIds];
      return onUndoPatch === undefined ? missing("undo") : () => onUndoPatch(write.patchId, changedIds);
    }
    case "AddReply": {
      const { onAddReply } = props;
      return onAddReply === undefined ? missing("reply") : () => onAddReply(write.annotationId, write.body);
    }
  }
}

/** The panel's host: each write goes back to the Plannotator, which runs it. */
const PlannotatorAnnotationHost = Layer.effect(
  AnnotationHost,
  Effect.gen(function* () {
    const writes = yield* PlannotatorWrites;
    return {
      addAnnotation: ({ body, intent }) => writes.ask(PlannotatorWrite.AddAnnotation({ body, intent })).pipe(Effect.asVoid),
      resolveAnnotation: (annotationId) => writes.ask(PlannotatorWrite.ResolveAnnotation({ annotationId })).pipe(Effect.asVoid),
      runAgent: (annotationId) =>
        writes.ask(PlannotatorWrite.RunAgent({ annotationId })) as Effect.Effect<RunAgentOutcome, AnnotationHostError>,
      undoPatch: (patchId, changedIds) =>
        writes.ask(
          PlannotatorWrite.UndoPatch(changedIds === undefined ? { patchId } : { patchId, changedIds }),
        ) as Effect.Effect<UndoPatchOutcome, AnnotationHostError>,
      addReply: (annotationId, body) => writes.ask(PlannotatorWrite.AddReply({ annotationId, body })).pipe(Effect.asVoid),
    };
  }),
);

type RunAgentOutcome = Awaited<ReturnType<RunAgent>>;
type UndoPatchOutcome = Awaited<ReturnType<UndoPatch>>;

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

const PlannotatorDef = Html.component({
  name: "Plannotator",
  props: PlannotatorProps,
  model: Schema.Null,
  message: PlannotatorMessage,
  events: PlannotatorEvents,
  restore: false,
});

/** The panel's props: the docs annotations as rows, and which optional callbacks exist. */
const panelProps = (props: PlannotatorProps) =>
  definedFields({
    annotations: panelRows(props),
    selection: props.selection === null
      ? null
      : { label: props.selection.label ?? targetLabel(selectionToTarget(props.selection)) },
    canFocusTarget: props.focusesTargets === true,
    canRunAgent: props.onRunAgent !== undefined,
    canUndoPatch: props.onUndoPatch !== undefined,
    canReply: props.onAddReply !== undefined,
    isSubmitting: props.isSubmitting,
    className: props.className,
    showComposer: props.showComposer,
    emptyState: props.emptyState,
  });

export const PlannotatorNoDeps = PlannotatorDef.make({
  init: () => null,
  update: {
    RequestedClearSelection: ($) => $.emit(PlannotatorEvents.RequestedClearSelection()),
    RequestedFocusAnnotation: ($, { annotationId }) => {
      const annotation = $.props.annotations.find((each) => each.id === annotationId);
      return annotation === undefined || $.props.focusesTargets !== true
        ? $.model
        : $.emit(PlannotatorEvents.RequestedFocusTarget({ target: annotation.target }));
    },
    RequestedWrite: ($, { id, write }) =>
      $.run(PerformWrite.make({ id, call: writeCall($.props, write) }).pipe(Command.asNoop)),
  },
  subscriptions: () => [
    Subscription.make("writes", null, () =>
      Stream.unwrap(
        PlannotatorWrites.use(({ requests }) =>
          Effect.succeed(Stream.fromQueue(requests).pipe(Stream.map(({ id, write }) => PlannotatorMessage.RequestedWrite({ id, write })))),
        ),
      )),
  ],
  // One `display: contents` element, so the panel's own root
  // (`data-plannotator="root"`) lays out as the host's child.
  view: (h) =>
    h.div
      .attr("data-plannotator-host", "")
      .style({ display: "contents" })
      .children(
        AnnotationPanel(h, {
          props: panelProps(h.props),
          onEmit: {
            RequestedClearSelection: () => PlannotatorMessage.RequestedClearSelection(),
            RequestedFocusTarget: ({ annotationId }) => PlannotatorMessage.RequestedFocusAnnotation({ annotationId }),
          },
        }),
      ),
});

/**
 * The annotation panel, with the writes of each instance its own.
 *
 *   Plannotator(h, { props, onEmit: { RequestedClearSelection: () => Message.ClearedSelection() } })
 */
export const Plannotator = PlannotatorNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(PlannotatorAnnotationHost, PerformWrite.layer, HostSlots.none).pipe(
      Layer.provideMerge(PlannotatorWrites.layer),
    ),
    { local: true },
  ),
);

export default Plannotator;
