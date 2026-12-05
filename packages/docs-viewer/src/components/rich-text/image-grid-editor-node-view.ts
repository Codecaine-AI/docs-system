import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AtomNodeViewEvents, AtomNodeViewProps } from "../../editor/views/atom-node-view";
import { NodeViewWrapper } from "../../editor/views/effect-ui-node-view";
import { ImageGrid, type ImageGridItem, type ImageGridProps } from "./image-grid";
import { blockPlaceId } from "../../render/descriptor-helpers";

const FIELDS = ["heading", "src", "alt", "caption"] as const;
type Field = (typeof FIELDS)[number];
const FIELD_LABEL: Record<Field, string> = { heading: "Heading", src: "Image path", alt: "Alt text", caption: "Caption" };

const ImageGridEditorMessage = UiSchema.TaggedEnum({
  ChangedColumns: { value: Schema.String },
  UpdatedImageField: { index: Schema.Number, field: Schema.Literals(FIELDS), value: Schema.String },
  ClickedMoveImage: { index: Schema.Number, offset: Schema.Number },
  ClickedRemoveImage: { index: Schema.Number },
  UpdatedNewSrc: { value: Schema.String },
  ClickedAddImage: {},
});

const imagesOf = (blockProps: Record<string, unknown>): ImageGridItem[] =>
  (blockProps["images"] ?? []) as ImageGridItem[];

/**
 * The image grid in the editor: the read surface's grid, and while the
 * editor is editable a disclosure of authoring controls (columns, each
 * image's fields, order, remove, add). Every change writes the node's
 * `blockProps` in one transaction.
 */
export const ImageGridEditorNodeView = Html.component({
  name: "ImageGridEditorNodeView",
  props: AtomNodeViewProps,
  model: Schema.Struct({ newSrc: Schema.String }),
  message: ImageGridEditorMessage,
  events: AtomNodeViewEvents,
}).make({
  init: () => ({ newSrc: "" }),
  update: ($, message) => {
    const blockProps = $.props.attrs.blockProps ?? {};
    const images = imagesOf(blockProps);
    const write = (patch: Record<string, unknown>) =>
      AtomNodeViewEvents.RequestedAttrs({ attrs: { ...$.props.attrs, blockProps: { ...blockProps, ...patch } } });
    return ImageGridEditorMessage.match(message, {
      ChangedColumns: ({ value }) => $.emit(write({ columns: value === "auto" ? "auto" : Number(value) })),
      UpdatedImageField: ({ index, field, value }) =>
        field === "src" && !value.trim()
          ? $.model
          : $.emit(write({ images: images.map((item, i) => (i === index ? { ...item, [field]: value } : item)) })),
      ClickedMoveImage: ({ index, offset }) => {
        const next = [...images];
        [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
        return $.emit(write({ images: next }));
      },
      ClickedRemoveImage: ({ index }) => $.emit(write({ images: images.filter((_, i) => i !== index) })),
      UpdatedNewSrc: ({ value }) => $.evolve({ newSrc: value }),
      ClickedAddImage: () =>
        $.model.newSrc.trim()
          ? $.evolve({ newSrc: "" }).emit(write({ images: [...images, { src: $.model.newSrc.trim(), alt: "" }] }))
          : $.model,
    });
  },
  view: (h, { newSrc }) => {
    const props = h.props.attrs.blockProps ?? {};
    const images = imagesOf(props);
    const columns = props["columns"] as ImageGridProps["columns"];
    const M = ImageGridEditorMessage;
    return NodeViewWrapper(h)
      .attrs({
        id: blockPlaceId(h.props.attrs.blockId),
        contenteditable: "false",
        "data-doc-node": "docImageGrid",
        "data-doc-block-type": "image-grid",
        "data-doc-lane": "wide",
      })
      .class("w-full")
      .children(
        ImageGrid(h, { images, columns, resolveAssetSrc: h.props.context.resolveAssetSrc }),
        h.props.editable
          ? h.details.class("rounded-[var(--radius)] border p-3 text-[length:var(--ds-font-size-ui-lg)]").children(
            h.summary.class("cursor-pointer").children("Edit image grid"),
            h.label.class("mt-3 block").children(
              "Columns ",
              h.select
                .attr("aria-label", "Grid columns")
                .value(String(columns ?? "auto"))
                .on("change", ({ value }) => M.ChangedColumns({ value }))
                .children(
                  h.option.key("auto").attr("value", "auto").children("Auto"),
                  [1, 2, 3, 4].map((n) => h.option.key(String(n)).attr("value", String(n)).children(String(n))),
                ),
            ),
            images.map((image, index) =>
              h.fieldset.key(String(index)).class("mt-3 rounded border p-2").children(
                h.legend.children(`Image ${index + 1}`),
                FIELDS.map((field) =>
                  h.label.key(field).class("block").children(
                    FIELD_LABEL[field],
                    h.input
                      .class("block w-full rounded border bg-background p-1")
                      .value(image[field] ?? "")
                      .on("input", ({ value }) => M.UpdatedImageField({ index, field, value })),
                  )
                ),
                h.div.class("mt-2 flex gap-3").children(
                  h.button
                    .attrs({ type: "button", "aria-label": `Move image ${index + 1} earlier` })
                    .disabled(index === 0)
                    .on("click", M.ClickedMoveImage({ index, offset: -1 }))
                    .children("Move earlier"),
                  h.button
                    .attrs({ type: "button", "aria-label": `Move image ${index + 1} later` })
                    .disabled(index === images.length - 1)
                    .on("click", M.ClickedMoveImage({ index, offset: 1 }))
                    .children("Move later"),
                  h.button
                    .attrs({ type: "button", "aria-label": `Remove image ${index + 1}` })
                    .on("click", M.ClickedRemoveImage({ index }))
                    .children("Remove"),
                ),
              )
            ),
            h.label.class("mt-3 block").children(
              "New image path",
              h.input
                .attrs({ class: "block w-full rounded border bg-background p-1", placeholder: "./assets/images/example.png" })
                .value(newSrc)
                .on("input", ({ value }) => M.UpdatedNewSrc({ value })),
            ),
            h.button
              .attrs({ class: "mt-2", type: "button" })
              .disabled(!newSrc.trim())
              .on("click", M.ClickedAddImage())
              .children("Add image"),
            h.p
              .class("mt-2 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground")
              .children("Use an uploaded image's bundle path. Headings appear above images; captions appear below. Columns reduce automatically in narrow panes."),
          )
          : null,
      );
  },
});
