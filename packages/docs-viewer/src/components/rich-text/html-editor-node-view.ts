import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AtomNodeViewProps } from "../../editor/views/atom-node-view";
import { NodeViewWrapper } from "../../editor/views/effect-ui-node-view";
import { HtmlBlock } from "./html";
import { blockPlaceId } from "../../render/descriptor-helpers";

/** The editor shows the read surface's HTML panel, with its own Expand viewer. */
export const HtmlEditorNodeView = Html.component({
  name: "HtmlEditorNodeView",
  props: AtomNodeViewProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const props = h.props.attrs.blockProps ?? {};
    return NodeViewWrapper(h)
      .attrs({ id: blockPlaceId(h.props.attrs.blockId), contenteditable: "false", "data-doc-node": "docHtml", "data-doc-block-type": "html", "data-doc-lane": "wide" })
      .class("w-full")
      .children(
        HtmlBlock(h, {
          props: {
            html: typeof props["html"] === "string" ? props["html"] : "",
            title: typeof props["title"] === "string" ? props["title"] : undefined,
            caption: typeof props["caption"] === "string" ? props["caption"] : undefined,
            height: typeof props["height"] === "number" ? props["height"] : undefined,
            allowScripts: props["allowScripts"] === true,
            colorScheme: h.props.context?.colorScheme,
          },
        }),
      );
  },
});
