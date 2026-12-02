// The table of the editor page. The structured table's own editable node view
// (components/structured-table/editor-node-view) is still being ported, so the
// table shows through the shared atom node view, over the table's read
// descriptor: the same view node-views.ts gives every atom without an editor.
import { DocStructuredTable } from "../../../editor/core/schema"
import { DocAtomAttrs, makeAtomBlockView } from "../../../editor/views/atom-node-view"
import * as EffectUiNodeView from "../../../editor/views/effect-ui-node-view"
import { descriptors } from "../../structured-table/descriptor"

const TableView = makeAtomBlockView({
  blockTypeOf: (node) => (node === "docStructuredTable" ? "structured-table" : undefined),
  descriptorOf: (type) => descriptors.find((descriptor) => descriptor.type === type) ?? null,
})

export const TABLE_NODES = [
  DocStructuredTable.extend({
    addNodeView() {
      return EffectUiNodeView.make({ name: "docStructuredTable", attrs: DocAtomAttrs, component: TableView })
    },
  }),
]

export const tableBlock = {
  type: "docStructuredTable",
  attrs: {
    blockId: "table",
    blockProps: { title: "Owners", columns: ["Block", "Owner"], rows: [["Callout", "Docs"], ["App embed", "Apps"]] },
    blockText: null,
  },
}
