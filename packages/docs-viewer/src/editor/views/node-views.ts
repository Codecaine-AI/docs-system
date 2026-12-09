import type { Node } from "@tiptap/core";
import { getDocBlockDescriptor } from "../../render/block-registry";
import {
  DocCanvas,
  DocCodeBlock,
  DocDivider,
  DocFileTree,
  DocImage,
  DocImageGrid,
  DocInteractionSurface,
  DocSequence,
  DocStateShape,
  DocStructuredTable,
  DocVideo,
  DocHtml,
  DocAppEmbed,
  DocProcessOutline,
  DocStack,
  DocCallStack,
  DocComponentTree,
  DocPseudocode,
  DocFileExplorer,
  DocChart,
  DocWorkflowTree,
  NODE_TYPE_TO_BLOCK_TYPE,
} from "../core/schema";
import { CodeBlockNodeView } from "../../components/code/editor-node-view";
import { ImageGridEditorNodeView } from "../../components/rich-text/image-grid-editor-node-view";
import { HtmlEditorNodeView } from "../../components/rich-text/html-editor-node-view";
import { AppEmbedEditorNodeView } from "../../components/rich-text/app-embed-editor-node-view";
import { ProcessOutlineNodeView } from "../../components/process-outline/editor-node-view";
import { StructuredTableNodeView } from "../../components/structured-table/editor-node-view";
import { DocAtomAttrs, DocCodeBlockAttrs, makeAtomBlockView } from "./atom-node-view";
import * as EffectUiNodeView from "./effect-ui-node-view";

/** The shared node component of the atom blocks, over the editor schema and the block registry. */
const AtomBlockView = makeAtomBlockView({
  blockTypeOf: (node) => NODE_TYPE_TO_BLOCK_TYPE[node],
  descriptorOf: getDocBlockDescriptor,
});

type NodeComponent = Parameters<typeof EffectUiNodeView.make>[0]["component"];

/** An atom node with its node view: the shared `AtomBlockView`, or the block's own node component. */
const atomWithView = (node: Node, component: NodeComponent = AtomBlockView) =>
  node.extend({
    addNodeView() {
      return EffectUiNodeView.make({ name: node.name, attrs: DocAtomAttrs, component });
    },
  });

const DocDividerWithView = atomWithView(DocDivider);
const DocImageWithView = atomWithView(DocImage);
const DocImageGridWithView = atomWithView(DocImageGrid, ImageGridEditorNodeView);
const DocHtmlWithView = atomWithView(DocHtml, HtmlEditorNodeView);
const DocAppEmbedWithView = atomWithView(DocAppEmbed, AppEmbedEditorNodeView);
const DocVideoWithView = atomWithView(DocVideo);
const DocCanvasWithView = atomWithView(DocCanvas);
const DocSequenceWithView = atomWithView(DocSequence);
const DocFileTreeWithView = atomWithView(DocFileTree);

// The structured table swaps in its own editable node view (in-place cell
// editing; see components/structured-table/editor-node-view.ts) instead of
// the read-only AtomBlockView the other atoms share.
const DocStructuredTableWithView = atomWithView(DocStructuredTable, StructuredTableNodeView);
const DocInteractionSurfaceWithView = atomWithView(DocInteractionSurface);
const DocStateShapeWithView = atomWithView(DocStateShape);

// The process outline swaps in its own editable node view (bullet-list-style
// hand editing of the step tree; see
// components/process-outline/editor-node-view.ts) instead of the read-only
// AtomBlockView the other atoms share.
export const DocProcessOutlineWithView = atomWithView(DocProcessOutline, ProcessOutlineNodeView);
const DocStackWithView = atomWithView(DocStack);
const DocCallStackWithView = atomWithView(DocCallStack);
const DocComponentTreeWithView = atomWithView(DocComponentTree);
const DocPseudocodeWithView = atomWithView(DocPseudocode);
const DocFileExplorerWithView = atomWithView(DocFileExplorer);
const DocChartWithView = atomWithView(DocChart);
const DocWorkflowTreeWithView = atomWithView(DocWorkflowTree);

/** All atom node definitions WITH their NodeView wiring attached — the extension list DocEditor actually registers. */
export const ATOM_BLOCK_NODES_WITH_VIEWS = [
  DocDividerWithView,
  DocImageWithView,
  DocImageGridWithView,
  DocVideoWithView,
  DocHtmlWithView,
  DocAppEmbedWithView,
  DocCanvasWithView,
  DocSequenceWithView,
  DocFileTreeWithView,
  DocStructuredTableWithView,
  DocInteractionSurfaceWithView,
  DocStateShapeWithView,
  DocProcessOutlineWithView,
  DocStackWithView,
  DocCallStackWithView,
  DocComponentTreeWithView,
  DocPseudocodeWithView,
  DocFileExplorerWithView,
  DocChartWithView,
  DocWorkflowTreeWithView,
];

/**
 * The one TEXT block with a node view here: `docCodeBlock` keeps its editable
 * flat-text content (`NodeViewContent`) and gains the code component's
 * language picker (components/code/editor-node-view.ts). DocEditor
 * registers this INSTEAD of the plain DocCodeBlock from TEXT_BLOCK_NODES.
 */
export const DocCodeBlockWithView = DocCodeBlock.extend({
  addNodeView() {
    return EffectUiNodeView.make({
      name: DocCodeBlock.name,
      attrs: DocCodeBlockAttrs,
      component: CodeBlockNodeView,
      content: true,
    });
  },
});
