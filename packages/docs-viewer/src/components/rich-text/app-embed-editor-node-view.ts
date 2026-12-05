import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AtomNodeViewProps, atomBlockOf } from "../../editor/views/atom-node-view";
import { NodeViewWrapper } from "../../editor/views/effect-ui-node-view";
import { AppEmbedBlock } from "./AppEmbedDocsBlock";
import { appEmbedBlockProps } from "./app-embed";
import { blockPlaceId } from "../../render/descriptor-helpers";

/** The editor shows the same panel as the read surface, with the host's app resolver and asset URLs from the node-view context. */
export const AppEmbedEditorNodeView = Html.component({
  name: "AppEmbedEditorNodeView",
  props: AtomNodeViewProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { attrs, context } = h.props;
    return NodeViewWrapper(h)
      .attrs({
        id: blockPlaceId(attrs.blockId),
        contenteditable: "false",
        "data-doc-node": "docAppEmbed",
        "data-doc-block-type": "app-embed",
        "data-doc-lane": "wide",
      })
      .class("w-full")
      .children(AppEmbedBlock(h, appEmbedBlockProps(atomBlockOf(attrs, "app-embed"), context)));
  },
});
