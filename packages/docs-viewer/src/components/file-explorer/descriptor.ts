import { DOCS_COLOR_LIST } from "@codecaine-ai/docs-model";
import { CODE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { InvalidBlockPlaceholder, STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";
import type { FileTreeEntry } from "../file-tree/tree-model";
import { FileExplorer } from "./FileExplorer";

const LABEL = "File Explorer";

/** Entries with a string path; buildFileTree tolerates the optional fields itself. */
function explorerEntries(raw: unknown): FileTreeEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is FileTreeEntry =>
      !!entry && typeof entry === "object" && typeof (entry as { path?: unknown }).path === "string",
  );
}

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "file-explorer",
    targetKind: "file-explorer",
    label: LABEL,
    agentDescription:
      "An IDE-style file explorer rendered from typed props: { entries: { path; note?; change?: \"added\" | \"removed\" | \"modified\" | \"renamed\"; from?; color?: " +
      DOCS_COLOR_LIST +
      " }[]; title?; maxRows? }. Folders derive from path prefixes, sort first, collapse on click, and compact single-child chains; a changed entry gets a +/\u2212/~/> gutter glyph and a soft row tint (no letter badge), a key under the rows names each glyph present, a folder whose files are all added (or all removed) shows that change too, a note wraps in one aligned muted column, and a renamed entry shows its old path struck, relative to its new folder. A folder's color tints and fills the icons of its whole subtree (names keep their ink) (a descendant's own color overrides; a file's color covers its row only); a change tint wins on its row. Folder rows and the fold toggle from the keyboard. A head with the family tile and the title shows only when title is set. The list folds past maxRows rows (default 24) behind a Show N more rows toggle, and never to hide fewer than 4 rows. A group color also runs as a strip down the left edge of its rows.",
    patchOps: STRUCTURAL_OPS,
    // Path rows + a note column read at the code measure (block-layout.ts).
    layout: CODE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      if (!Array.isArray(block.props.entries)) return InvalidBlockPlaceholder(h, block, ctx, LABEL);
      const maxRows = block.props.maxRows;
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        // The explorer keeps which folders are collapsed, so it is a child keyed by the block.
        FileExplorer(h, {
          key: block.id,
          props: {
            id: block.id,
            entries: explorerEntries(block.props.entries),
            title: stringProp(block, "title")?.trim() || undefined,
            maxRows: typeof maxRows === "number" && Number.isInteger(maxRows) && maxRows > 0 ? maxRows : undefined,
          },
        }),
        ctx.renderChildren(h, block),
      );
    },
  },
];
