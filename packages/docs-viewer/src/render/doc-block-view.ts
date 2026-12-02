import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect";
import { Fragment, flatView, type DocNode, type DocView } from "../effect-ui/view";
import type { AppEmbedHost, DocBlockDescriptor, DocBlockRenderContext } from "./block-registry";
import { docBlockLaneName, docBlockLayoutClasses } from "./block-layout";
import { resolveBundleCanvasSrc, resolveBundleSequenceSrc } from "./bundle-src";
import { DeltaSpans } from "./delta-spans";
import { CanvasEmbedUnavailable, SequenceEmbedUnavailable } from "./embed-unavailable";
import { MarkdownContent } from "./markdown";

// The read renderer, without the block registry: this module imports no block,
// so a test draws a page through a lookup of its own. DocBlockRenderer.ts binds
// it to the registry of block-registry.ts.

export type DocBlockSaveResult =
  | {
      ok: true;
      /**
       * The post-save document as the backend now has it, when the host has
       * it on hand (e.g. `/api/ops` echoes the applied doc). DocEditor uses
       * it two ways: as the exact diff baseline for the next save, and — when
       * the host passes the SAME object back down as the `document` prop — as
       * the identity token that tells the reseed effect "this is our own save
       * reflected back, don't reset the cursor by re-seeding content".
       */
      doc?: DocDocument;
      normalization?: { ops: DocOp[]; message: string };
    }
  | { ok: false; stale: boolean; message: string };

/** A canvas object the reader selected: the embedding block's canonical `src` and the object's id. */
const CanvasObject = { canvasSrc: Schema.String, objectId: Schema.String };

export const DocBlockRendererMessage = UiSchema.TaggedEnum({ SelectedCanvasObject: CanvasObject });
export type DocBlockRendererMessage = typeof DocBlockRendererMessage.Type;

/**
 * `SelectedCanvasObject` reports a click on a canvas object, for Plannotator
 * targeting: the host builds a `{ kind: "canvas-object", canvasSrc, objectId }`
 * selection from it.
 */
export const DocBlockRendererEvents = UiSchema.TaggedEnum({ SelectedCanvasObject: CanvasObject });

/** What the renderer hands the host's canvas renderer: the block's input, with `src` made bundle-canonical. */
export type DocCanvasEmbed = {
  projectId: string | null | undefined;
  documentPath: string | null | undefined;
  id: string;
  canvasId: string | undefined;
  /** Canvas sidecar src, already bundle-canonicalized. It is also the `canvasSrc` of `SelectedCanvasObject`. */
  src: string | undefined;
  title: string | undefined;
  /** Named container to crop the embedded viewer to (D4 view-cropping). */
  view: string | undefined;
};

/** What the renderer hands the host's sequence renderer (mirrors `DocCanvasEmbed`). */
export type DocSequenceEmbed = {
  projectId: string | null | undefined;
  documentPath: string | null | undefined;
  id: string;
  sequenceId: string | undefined;
  src: string | undefined;
  title: string | undefined;
};

type H = Html.H<DocBlockRendererMessage>;

/**
 * The host's side of the read renderer: what a React host gave through props
 * and `DocsClientProvider`. The values are functions and objects, so the
 * `host` prop compares by identity: keep one object while nothing in it
 * changes.
 */
export type DocBlockRendererHost = {
  /**
   * Draws a canvas embed. Omit it and a canvas block shows the neutral
   * "Canvas embed unavailable" card. To report a selected canvas object, map
   * the embed's event to `DocBlockRendererMessage.SelectedCanvasObject`.
   */
  renderCanvas?: ((h: H, embed: DocCanvasEmbed) => DocView<DocBlockRendererMessage>) | undefined;
  /** Draws a sequence embed. Omit it and a sequence block shows the neutral "Sequence embed unavailable" card. */
  renderSequence?: ((h: H, embed: DocSequenceEmbed) => DocView<DocBlockRendererMessage>) | undefined;
  /** Resolves `image` and `video` block `src` props to a fetchable URL. Omit it to keep the raw `src`. */
  resolveAssetSrc?: ((src: string) => string) | undefined;
  /** Resolves `app-embed` references to URLs. Omit it and app embeds render their unavailable state. */
  appEmbeds?: AppEmbedHost | undefined;
  /** The page's color scheme; static pages leave it out (light). */
  colorScheme?: "light" | "dark" | undefined;
};

// A validated doc.json document. It is JSON data already, and the renderer
// reads its blocks by reference, so the Schema checks the shape of the top
// level and keeps the value as it is.
const DocDocumentData = Schema.declare(
  (value: unknown): value is DocDocument =>
    typeof value === "object" && value !== null &&
    typeof (value as DocDocument).id === "string" &&
    typeof (value as DocDocument).root === "string" &&
    typeof (value as DocDocument).blocks === "object" && (value as DocDocument).blocks !== null,
);

const DocBlockRendererHostData = Schema.declare(
  (value: unknown): value is DocBlockRendererHost => typeof value === "object" && value !== null,
);

/**
 * The doc.json read surface: walks a validated DocDocument from its root and
 * renders every block through the block registry (D28). The root block is
 * the page container — its own wrapper is skipped, its children are the page.
 */
export const DocBlockRendererProps = Schema.Struct({
  document: DocDocumentData,
  /** Wiring for the host's canvas and sequence embeds. */
  projectId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  documentPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /**
   * The bundle's docs-root-relative folder path (CP5 bundle-aware tree).
   * When set, bundle-relative canvas srcs (`./assets/...`) canonicalize via
   * `resolveBundleCanvasSrc` to root-relative form — served by
   * `/docs/canvas-by-src` from the bundle's OWN assets copy, which survives
   * twin retirement. The canonical form is also what `SelectedCanvasObject`
   * reports as `canvasSrc`, so annotation targets stay unambiguous across docs.
   */
  bundlePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  host: Schema.optionalKey(DocBlockRendererHostData),
});
export type DocBlockRendererProps = typeof DocBlockRendererProps.Type;

const UnknownBlockTypeBlock = (h: H, block: DocBlock) =>
  h.section
    .key(block.id)
    .class("not-prose my-4 rounded-[var(--radius)] border border-dashed bg-muted/30 p-3")
    .attrs({ "data-doc-block": "unknown", "data-block-id": block.id })
    .children(
      h.div
        .class("font-display text-[length:var(--ds-font-size-ui-2xs)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground")
        .children(`Unknown block type: ${block.type}`),
    );

/** Finds a block type's descriptor, as `getDocBlockDescriptor` does. */
export type DocBlockLookup = (type: string) => DocBlockDescriptor | null;

/**
 * The page's lanes: one element per top-level block. Top-level blocks (the
 * root's direct children) are the ones that claim a page lane — the host
 * shell hands us the full padded page width and each block type's `layout`
 * declaration decides how much of it to take and whether to sit on the left
 * rail or center (block-layout.ts). Nested blocks deliberately do NOT get
 * their own lane: they inherit the lane of the top-level ancestor they render
 * inside, so e.g. a paragraph inside a callout stays in the callout rather
 * than escaping to the page measure.
 */
const DocBlockLanes = (h: H, lookup: DocBlockLookup): Array<DocNode<DocBlockRendererMessage>> => {
  const { document: doc, projectId, documentPath, bundlePath, host } = h.props as DocBlockRendererProps;
  const root = doc.blocks[doc.root];
  if (!root) return [];
  const renderCanvas = host?.renderCanvas;
  const renderSequence = host?.renderSequence;
  // One ctx per render of the page: `ctx.renderChildren` and `Block` are mutually recursive.
  const ctx: DocBlockRenderContext<DocBlockRendererMessage> = {
    renderText: DeltaSpans,
    renderChildren: (inner, parent) => {
      const views: Array<DocView<DocBlockRendererMessage>> = [];
      for (const childId of parent.children) views.push(Block(inner, childId));
      return flatView(...views);
    },
    renderMarkdown: MarkdownContent,
    renderCanvas: (inner, input) => {
      const src = input.src ? resolveBundleCanvasSrc(bundlePath, input.src) : undefined;
      if (!renderCanvas) return CanvasEmbedUnavailable(inner, { title: input.title, src });
      return renderCanvas(inner, {
        projectId,
        documentPath,
        id: input.id,
        canvasId: input.canvasId,
        src,
        title: input.title,
        view: input.view,
      });
    },
    renderSequence: (inner, input) => {
      const src = input.src ? resolveBundleSequenceSrc(bundlePath, input.src) : undefined;
      if (!renderSequence) return SequenceEmbedUnavailable(inner, { title: input.title, src });
      return renderSequence(inner, {
        projectId,
        documentPath,
        id: input.id,
        sequenceId: input.sequenceId,
        src,
        title: input.title,
      });
    },
    resolveAssetSrc: host?.resolveAssetSrc,
    appEmbeds: host?.appEmbeds,
    colorScheme: host?.colorScheme,
  };
  const Block = (inner: H, blockId: string): DocView<DocBlockRendererMessage> => {
    const block = doc.blocks[blockId];
    if (!block) return null;
    const descriptor = lookup(block.type);
    if (!descriptor) return UnknownBlockTypeBlock(inner, block);
    return descriptor.render(inner, block, ctx);
  };
  const lanes: Array<DocNode<DocBlockRendererMessage>> = [];
  for (const blockId of root.children) {
    const block = doc.blocks[blockId];
    if (!block) continue;
    const layout = lookup(block.type)?.layout;
    lanes.push(
      h.div
        .key(blockId)
        .attrs({ "data-doc-lane": docBlockLaneName(layout), "data-doc-block-type": block.type })
        .class(docBlockLayoutClasses(layout))
        .children(Block(h, blockId)),
    );
  }
  return lanes;
};

const DocBlockRendererDef = Html.component({
  name: "DocBlockRenderer",
  props: DocBlockRendererProps,
  model: Schema.Null,
  message: DocBlockRendererMessage,
  events: DocBlockRendererEvents,
});

const DocBlockRendererContentDef = Html.component({
  name: "DocBlockRendererContent",
  props: DocBlockRendererProps,
  model: Schema.Null,
  message: DocBlockRendererMessage,
  events: DocBlockRendererEvents,
});

/**
 * The read renderer over a block lookup: `<div data-doc-id data-doc-root>` with
 * the page's lanes inside.
 */
export const makeDocBlockRenderer = (lookup: DocBlockLookup) =>
  DocBlockRendererDef.make({
    init: () => null,
    update: {
      SelectedCanvasObject: ($, selected) => $.emit(DocBlockRendererEvents.SelectedCanvasObject(selected)),
    },
    view: (h) => {
      const doc = h.props.document;
      // A document with no root block renders no page.
      if (!doc.blocks[doc.root]) return h.text("");
      return h.div
        .attrs({ "data-doc-id": doc.id, "data-doc-root": doc.root })
        .children(DocBlockLanes(h, lookup));
    },
  });

/**
 * The page's lanes with no element around them, for a host that renders the
 * `<div data-doc-id data-doc-root>` itself: the React mount entry
 * (DocBlockRenderer.react.tsx) mounts this inside that element.
 */
export const makeDocBlockRendererContent = (lookup: DocBlockLookup) =>
  DocBlockRendererContentDef.make({
    init: () => null,
    update: {
      SelectedCanvasObject: ($, selected) => $.emit(DocBlockRendererEvents.SelectedCanvasObject(selected)),
    },
    view: (h) => Fragment(h, { slots: { children: DocBlockLanes(h, lookup) } }),
  });
