import { Html } from "@effect/ui/html";
import type { DeltaSpan, DocBlock, DocBlockType } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect";
import type { DocBlockDescriptor, DocBlockRenderContext } from "../../render/block-registry";
import { docBlockLaneName, docBlockLayoutClasses } from "../../render/block-layout";
import { isDeltaSpanArray, isRecord } from "../core/node-helpers";
import * as EffectUiNodeView from "./effect-ui-node-view";
import type { DocEditorNodeViewContextValue } from "./node-view-context";

// The attrs of the docs editor's block nodes, as Schemas, and the props and
// events of their node components. A block's node component imports these, so
// this module imports no block and no descriptor.

// The attrs keep their identity through decode: a node component compares
// `blockProps` by reference, as the React views did.
const BlockProps = Schema.declare((value: unknown): value is Record<string, unknown> => isRecord(value));
const BlockText = Schema.declare((value: unknown): value is DeltaSpan[] => isDeltaSpanArray(value));

/** The attrs every block node carries (node-helpers.ts `blockAttrs`). */
const blockNodeFields = {
  blockId: Schema.NullOr(Schema.String),
  blockProps: Schema.NullOr(BlockProps),
};

/** The attrs of an atom block node (`atomBlockNode`): the block's id, its props and its text. */
export const DocAtomAttrs = Schema.Struct({ ...blockNodeFields, blockText: Schema.NullOr(BlockText) });
export type DocAtomAttrs = typeof DocAtomAttrs.Type;

/** The attrs of a text block node with a node view of its own, such as the callout. */
export const DocTextBlockAttrs = Schema.Struct(blockNodeFields);
export type DocTextBlockAttrs = typeof DocTextBlockAttrs.Type;

/** The attrs of the code block node. */
export const DocCodeBlockAttrs = Schema.Struct({ ...blockNodeFields, language: Schema.NullOr(Schema.String) });
export type DocCodeBlockAttrs = typeof DocCodeBlockAttrs.Type;

/** The props of an atom block's node component. */
export const AtomNodeViewProps = EffectUiNodeView.props(DocAtomAttrs);
export type AtomNodeViewProps = typeof AtomNodeViewProps.Type;

/** The events of an atom block's node component. */
export const AtomNodeViewEvents = EffectUiNodeView.events(DocAtomAttrs);

/**
 * The `DocBlock` an atom node stands for, as a descriptor's `render` expects
 * it. `blockText` rides the atom node as a plain attr (see schema.ts), so
 * body-parsing descriptors render their real component in edit mode too, not
 * the invalid-body placeholder.
 */
export const atomBlockOf = (attrs: DocAtomAttrs, type: DocBlockType): DocBlock => ({
  id: attrs.blockId ?? "",
  type,
  props: attrs.blockProps ?? {},
  ...(attrs.blockText && attrs.blockText.length > 0 ? { text: attrs.blockText } : {}),
  children: [],
});

// The render context of an atom block: these blocks have no rich-text
// children to recurse into, so `renderText` and `renderChildren` render
// nothing and `renderMarkdown` renders the text as it is. The host's canvas,
// sequence, asset and app-embed wiring comes from the node-view context. One
// context object per host value, so a render allocates nothing.
const atomContexts = new WeakMap<DocEditorNodeViewContextValue, DocBlockRenderContext>();
const atomContextOf = (context: DocEditorNodeViewContextValue): DocBlockRenderContext => {
  const known = atomContexts.get(context);
  if (known !== undefined) return known;
  const made: DocBlockRenderContext = {
    renderText: () => null,
    renderChildren: () => null,
    renderMarkdown: (_h, markdown) => markdown,
    renderCanvas: context.renderCanvas,
    renderSequence: context.renderSequence,
    resolveAssetSrc: context.resolveAssetSrc,
    appEmbeds: context.appEmbeds,
    colorScheme: context.colorScheme,
    interactiveCharts: context.interactiveCharts,
  };
  atomContexts.set(context, made);
  return made;
};

/**
 * The node component of the structured/atomic block types that have no editor
 * of their own (divider, image, video, canvas, file-tree, interaction-surface,
 * state-shape and the rest). Rather than reimplementing each block type's
 * presentation, it rebuilds the minimal `DocBlock` the block-registry
 * descriptor's `render` expects from the node's attrs and calls it: the SAME
 * descriptors the read renderer uses, so an atom block looks identical
 * whether the doc is in view or edit mode.
 *
 * `blockTypeOf` maps a ProseMirror node name to its block type, and
 * `descriptorOf` finds the block type's descriptor. node-views.ts binds both
 * to the editor schema and the block registry.
 */
export const makeAtomBlockView = (lookup: {
  readonly blockTypeOf: (node: string) => DocBlockType | undefined;
  readonly descriptorOf: (type: string) => DocBlockDescriptor | null;
}) =>
  Html.component({
    name: "AtomBlockView",
    props: AtomNodeViewProps,
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => {
      const { attrs, node, context } = h.props;
      const blockType = lookup.blockTypeOf(node);
      const descriptor = blockType ? lookup.descriptorOf(blockType) : null;
      if (!descriptor || !blockType) {
        return EffectUiNodeView.NodeViewWrapper(h).attr("data-doc-node", node).children(
          h.div
            .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-3 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground")
            .children(`Unknown block type: ${node}`),
        );
      }
      // Same page lane the read surface gives this block type (block-layout.ts):
      // the wrapper IS the lane element here, so a wide state-shape or canvas
      // stays wide when the doc is in edit mode. `data-doc-lane`
      // also opts the node out of the editor's text-measure fallback rule (see
      // `.docs-editor-prosemirror > *:not([data-doc-lane])`).
      return EffectUiNodeView.NodeViewWrapper(h)
        .attrs({
          "data-doc-node": node,
          "data-doc-lane": docBlockLaneName(descriptor.layout),
          "data-doc-block-type": blockType,
          contenteditable: "false",
        })
        .class(docBlockLayoutClasses(descriptor.layout))
        .children(descriptor.render(h, atomBlockOf(attrs, blockType), atomContextOf(context)));
    },
  });
