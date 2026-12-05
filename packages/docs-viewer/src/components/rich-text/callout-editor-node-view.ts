import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { DocTextBlockAttrs } from "../../editor/views/atom-node-view";
import * as EffectUiNodeView from "../../editor/views/effect-ui-node-view";
import { CalloutCard } from "./CalloutDocsBlock";
import { blockPlaceId } from "../../render/descriptor-helpers";

const stringOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * Reuse the approved renderer; ProseMirror owns only the editable body.
 *
 * The body must stay inside ProseMirror's ONE editing host. Wrapping it in a
 * contenteditable="false" frame with a contenteditable="true" island made
 * the island its own editing host: focus left `view.dom` (so
 * `view.hasFocus()` was false and PM stopped syncing the selection), and the
 * node view's stopEvent swallowed every keydown targeting the island, so
 * Enter/Backspace/Tab inside the callout fell through to native
 * contenteditable editing. Only the head row is non-editable furniture.
 * `NodeViewContent` places the node's contentDOM where the renderer puts
 * the body.
 */
export const CalloutEditorNodeView = Html.component({
  name: "CalloutEditorNodeView",
  props: EffectUiNodeView.props(DocTextBlockAttrs),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { attrs, view } = h.props;
    const props = attrs.blockProps ?? {};
    const id = attrs.blockId ?? undefined;
    const optional = (key: string) => {
      const value = stringOf(props[key]);
      return value === undefined ? {} : { [key]: value };
    };
    return EffectUiNodeView.NodeViewWrapper(h)
      .attrs({ id: blockPlaceId(id), "data-doc-type": "callout", "data-block-id": id })
      .children(
        CalloutCard(h, {
          data: {
            ...(id === undefined ? {} : { id }),
            tone: stringOf(props["tone"]) ?? "info",
            ...optional("variant"),
            ...optional("title"),
            ...optional("kind"),
            body: "",
          },
          // The body always shows: the contentDOM goes in it, even before the first character.
          body: EffectUiNodeView.NodeViewContent(h, view),
          nonEditableFurniture: true,
        }),
      );
  },
});
