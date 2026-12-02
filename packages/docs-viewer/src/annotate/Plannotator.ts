/**
 * Plannotator v1 (M2 Checkpoint 5, TG5.3).
 *
 * An annotation surface over a doc's `annotations.json` (annotations are
 * workflow state and live ONLY in the bundle's annotations.json, never
 * inside doc.json/.canvas.json). An annotation marks a spot in the doc and
 * requests a change; agents process them.
 *
 * The panel UI/state lives in `@codecaine-ai/annotations/react`
 * (`AnnotationPanel`), which stays React: a Mount hosts it in one
 * `display: contents` element (annotation-panel.react.tsx). This module is
 * the docs-shaped wrapper. It keeps the public types (`PlannotatorProps`,
 * `PlannotatorSelection`) and supplies the docs-specific pieces: the
 * `targetKey`/`targetLabel` grouping functions (whose exact strings are a
 * DOM/test contract via `data-plannotator-target` and visible labels) and
 * the dangling-target detection over the doc + canvas index.
 *
 * Callbacks whose Promise the panel awaits (add, resolve, reply, run agent,
 * undo) stay functions in props. The two that return nothing are events:
 * `RequestedClearSelection` (was `onClearSelection`) and
 * `RequestedFocusTarget` (was `onFocusTarget`, enabled by `focusesTargets`).
 */
import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import {
  detectDanglingTargets,
  type AnnotationIntent,
  type AnnotationTarget,
  type DocAnnotation,
} from "@codecaine-ai/docs-model/annotations-schema";
import { Effect, Queue, Schema, Stream } from "effect";
import { renderAnnotationPanel, type DocsAnnotationPanelProps } from "./annotation-panel.react";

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

export const PlannotatorMessage = UiSchema.TaggedEnum({
  RequestedClearSelection: {},
  RequestedFocusTarget: { target: TargetData },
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

/**
 * Hosts the React AnnotationPanel in the element and renders it again on each
 * change of its args. The panel's clear and focus requests come back as
 * messages. The dangling reasons and the panel selection are derived again
 * only when their inputs change.
 */
export const RenderAnnotationPanel = Mount.makeStream(
  "RenderAnnotationPanel",
  { args: PlannotatorProps },
  (node: HTMLElement, args, changes) =>
    Stream.callback<PlannotatorMessage>(Effect.fnUntraced(function*(queue) {
      const onClearSelection = () => Queue.offerUnsafe(queue, PlannotatorMessage.RequestedClearSelection());
      const onFocusTarget = (target: AnnotationTarget) =>
        Queue.offerUnsafe(queue, PlannotatorMessage.RequestedFocusTarget({ target }));
      let dangling: { key: ReadonlyArray<unknown>; value: ReadonlyMap<string, string> } | null = null;
      let selection: { key: PlannotatorSelection | null; value: DocsAnnotationPanelProps["selection"] } | null = null;
      const panelProps = (props: PlannotatorProps): DocsAnnotationPanelProps => {
        const danglingKey = [props.annotations, props.document, props.canvases];
        if (dangling === null || dangling.key.some((input, index) => input !== danglingKey[index])) {
          const entries = detectDanglingTargets({ schemaVersion: 1, annotations: props.annotations }, props.document, props.canvases);
          dangling = { key: danglingKey, value: new Map(entries.map((entry) => [entry.annotationId, entry.reason])) };
        }
        if (selection === null || selection.key !== props.selection) {
          const value = props.selection
            ? definedFields({ target: selectionToTarget(props.selection), label: props.selection.label })
            : null;
          selection = { key: props.selection, value };
        }
        const panelSelection = selection.value;
        const danglingReasons = dangling.value;
        return definedFields({
          annotations: props.annotations,
          selection: panelSelection,
          targetKey,
          targetLabel,
          danglingReasons,
          onClearSelection,
          // The panel's intents come from its default note/agent-request
          // options, so the wide engine string is the narrow docs union.
          onAddAnnotation: ({ target, body, intent }: Parameters<DocsAnnotationPanelProps["onAddAnnotation"]>[0]) =>
            props.onAddAnnotation({ target, body, intent: intent as AnnotationIntent }),
          onResolveAnnotation: props.onResolveAnnotation,
          onAddReply: props.onAddReply,
          onFocusTarget: props.focusesTargets === true ? onFocusTarget : undefined,
          onRunAgent: props.onRunAgent,
          onUndoPatch: props.onUndoPatch,
          isSubmitting: props.isSubmitting,
          className: props.className,
          showComposer: props.showComposer,
          emptyState: props.emptyState,
        });
      };
      const panel = yield* Effect.acquireRelease(
        Effect.sync(() => renderAnnotationPanel(node, panelProps(args))),
        (panel) => Effect.sync(() => panel.unmount()),
      );
      yield* Stream.runForEach(Stream.drop(changes, 1), (next) => Effect.sync(() => panel.update(panelProps(next)))).pipe(
        Effect.forkScoped,
      );
    })),
);

/**
 * The annotation panel. Its one element is a `display: contents` host for the
 * React panel, so the panel's own root (`data-plannotator="root"`) lays out as
 * the host's child.
 *
 *   Plannotator(h, { props, onEmit: { RequestedClearSelection: () => Message.ClearedSelection() } })
 */
export const Plannotator = Html.component({
  name: "Plannotator",
  props: PlannotatorProps,
  model: Schema.Null,
  message: PlannotatorMessage,
  events: PlannotatorEvents,
  restore: false,
}).make({
  init: () => null,
  update: {
    RequestedClearSelection: ($) => $.emit(PlannotatorEvents.RequestedClearSelection()),
    RequestedFocusTarget: ($, { target }) => $.emit(PlannotatorEvents.RequestedFocusTarget({ target })),
  },
  view: (h) =>
    h.div
      .attr("data-plannotator-host", "")
      .style({ display: "contents" })
      .onMount(RenderAnnotationPanel(h.props)),
});

export default Plannotator;
