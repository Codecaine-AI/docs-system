import type { Html } from "@effect/ui/html";
import { DOCS_COLORS } from "@codecaine-ai/docs-model";
import type { DocNode, DocView } from "../../effect-ui/view";
import { DocsMdxBlock, type DocsMdxBlockRenderContext, type DocsMdxParsedBlock } from "../base";
import {
  HighlightColorGroup,
  TREE_ICONS,
  TreeGuides,
  TreeHead,
  TreeMark,
  TreeStyle,
  depthStyle,
  elbowGuides,
  treeVars,
  type TreeGuide,
} from "../outline-rows/tree-rows";
import {
  buildFileTree,
  colorAttrs,
  colorScope,
  colorSeams,
  compactFileTree,
  relativeFromPath,
  sortFileTreeNodes,
  type FileTreeEntry,
  type FileTreeNode,
  type TreeColorScope,
} from "./tree-model";

export type { FileTreeChange, FileTreeEntry } from "./tree-model";

type FileTreeData = {
  id?: string;
  entries: FileTreeEntry[];
};

type FileTreeRow = {
  node: FileTreeNode;
  depth: number;
  guides: TreeGuide[];
  /** The row's group color, its own or a colored ancestor's. */
  scope: TreeColorScope;
};

function flattenFileTree(
  nodes: Iterable<FileTreeNode>,
  ancestorsLast: readonly boolean[],
  inherited: TreeColorScope,
  out: FileTreeRow[],
): FileTreeRow[] {
  const sorted = sortFileTreeNodes(nodes);
  for (const [index, node] of sorted.entries()) {
    const last = index === sorted.length - 1;
    const scope = colorScope(node, inherited);
    out.push({ node, depth: ancestorsLast.length, guides: elbowGuides(ancestorsLast, last), scope });
    flattenFileTree(node.children.values(), [...ancestorsLast, last], scope, out);
  }
  return out;
}

function hasChange(rows: readonly FileTreeRow[]): boolean {
  return rows.some((row) => row.node.change !== undefined);
}

/**
 * The file tree's style-rail knobs (`--docs-file-tree-*`, the "File tree"
 * pane; defaults in docs-workbench theme/semantic.css), mapped onto the shared
 * trees row system's `--tr-*` variables. Each fallback equals the knob's
 * light default, so the block renders identically where semantic.css is
 * absent (static export). The file explorer reads the same knobs.
 *
 * Each diff state is ONE rail knob writing three vars: the name ink (`-fg`),
 * the gutter glyph (`-marker`) and the row wash hue (`-tint`). The wash is
 * the tint at `--docs-file-tree-change-tint` percent over the panel — a
 * unitless number multiplied by 1% here, since a rail colour override is an
 * opaque hex and the row has to stay a soft tint.
 */
export const FILE_TREE_VARS = treeVars({
  "--tr-bg": "var(--docs-file-tree-bg,var(--docs-panel,#f8f8f7))",
  "--tr-border": "var(--docs-file-tree-border,var(--docs-rule,#e6e5e3))",
  "--tr-border-width": "var(--docs-file-tree-border-width,1px)",
  "--tr-radius": "var(--docs-file-tree-radius,var(--radius,2px))",
  "--tr-pad-y": "var(--docs-file-tree-pad-y,8px)",
  "--tr-pad-x": "var(--docs-file-tree-pad-x,12px)",
  "--tr-text-size": "var(--docs-file-tree-text-size,13px)",
  "--tr-row": "var(--docs-file-tree-line-height,28px)",
  "--tr-ink": "var(--docs-file-tree-file-fg,var(--docs-ink,#1f1f1f))",
  "--tr-folder-fg": "var(--docs-file-tree-folder-fg,var(--docs-ink,#1f1f1f))",
  "--tr-folder-weight": "var(--docs-file-tree-folder-weight,600)",
  "--tr-file-fg": "var(--docs-file-tree-file-fg,var(--docs-ink,#1f1f1f))",
  "--tr-file-weight": "var(--docs-file-tree-file-weight,400)",
  "--tr-group-weight": "var(--docs-file-tree-group-weight,600)",
  "--tr-note-fg": "var(--docs-file-tree-note-fg,var(--docs-muted,#666562))",
  "--tr-note-size": "var(--docs-file-tree-note-text-size,13.5px)",
  "--tr-guide": "var(--docs-file-tree-guide-fg,var(--docs-muted,#666562))",
  "--tr-muted": "var(--docs-file-tree-muted-fg,var(--docs-muted,#666562))",
  "--tr-added-name": "var(--docs-file-tree-added-fg,var(--docs-diff-add,#26744f))",
  "--tr-added-fg": "var(--docs-file-tree-added-marker,var(--docs-diff-add,#26744f))",
  "--tr-added-bg":
    "color-mix(in srgb,var(--docs-file-tree-added-tint,var(--docs-c-green-solid,#287c55)) calc(var(--docs-file-tree-change-tint,8) * 1%),transparent)",
  "--tr-removed-name": "var(--docs-file-tree-removed-fg,var(--docs-diff-del,#c62121))",
  "--tr-removed-fg": "var(--docs-file-tree-removed-marker,var(--docs-diff-del,#c62121))",
  "--tr-removed-bg":
    "color-mix(in srgb,var(--docs-file-tree-removed-tint,var(--docs-c-red-solid,#e03e3e)) calc(var(--docs-file-tree-change-tint,8) * 1%),transparent)",
  "--tr-modified-name": "var(--docs-file-tree-modified-fg,var(--docs-diff-mod,#805f01))",
  "--tr-modified-fg": "var(--docs-file-tree-modified-marker,var(--docs-diff-mod,#805f01))",
  "--tr-modified-bg":
    "color-mix(in srgb,var(--docs-file-tree-modified-tint,var(--docs-c-yellow-solid,#dfab01)) calc(var(--docs-file-tree-change-tint,8) * 1%),transparent)",
  "--tr-renamed-name": "var(--docs-file-tree-renamed-fg,var(--docs-diff-mod,#805f01))",
  "--tr-renamed-fg": "var(--docs-file-tree-renamed-marker,var(--docs-diff-mod,#805f01))",
  "--tr-renamed-bg":
    "color-mix(in srgb,var(--docs-file-tree-renamed-tint,var(--docs-c-yellow-solid,#dfab01)) calc(var(--docs-file-tree-change-tint,8) * 1%),transparent)",
});

/**
 * File-tree-only rules on top of the shared rows. A note is a one-line label, so it runs to the panel's right edge
 * instead of wrapping at the shared 60ch prose measure; only a note longer
 * than the panel wraps. A `code` span in a note draws in the code font at the
 * note's own muted ink and never breaks, so identifiers and paths stand apart
 * from the note's words without outranking the file names. Semibold folders
 * and muted-ink guides are the File tree knobs' defaults (FILE_TREE_VARS), so
 * the style rail still sets them.
 */
export const FILE_TREE_CSS = `
.docs-tree[data-tree-kind="file-tree"] .docs-tree__note { max-width: none; }
.docs-tree__note-code {
  font-family: var(--tr-mono); font-size: 0.92em;
  color: inherit; white-space: nowrap;
}
`;

/** A note's text with each backtick-quoted run as a code span, the way inline code reads in markdown. */
export const NoteText = <M>(h: Html.H<M>, { note }: { note: string }): DocView<M> => {
  const parts = note.split(/`([^`]+)`/);
  if (parts.length === 1) return note;
  const nodes: Array<DocNode<M>> = [];
  for (const [index, part] of parts.entries()) {
    nodes.push(index % 2 === 1 ? h.code.class("docs-tree__note-code").children(part) : part);
  }
  return nodes;
};

/** The struck old path of a rename, relative to the new name's folder (full path in the title). */
export const RenamedFrom = <M>(h: Html.H<M>, { node }: { node: FileTreeNode }): DocView<M> => {
  if (node.change !== "renamed" || !node.from) return null;
  return [
    h.span.class("docs-tree__from").attr("title", node.from).children(relativeFromPath(node.from, node.path)),
    h.span.class("docs-tree__arrow").attr("aria-hidden", "true").children("→"),
    h.span.class("docs-tree__sr").children(" renamed to "),
  ];
};

const FileTreeRowView = <M>(h: Html.H<M>, { row, diff, seam }: { row: FileTreeRow; diff: boolean; seam: boolean }) => {
  const { node, depth, guides } = row;
  return h.div
    .class("docs-tree__row")
    .attrs({
      role: "listitem",
      "aria-level": String(depth + 1),
      "data-docs-file-tree-entry": node.entryPath,
      "data-docs-file-tree-change": node.change,
      "data-change": node.change,
      ...colorAttrs(row.scope, node.color !== undefined, seam),
    })
    .children(
      diff ? TreeMark(h, { change: node.change }) : null,
      h.span
        .class(node.note ? "docs-tree__path" : "docs-tree__path docs-tree__path--span")
        .style(depthStyle(depth))
        .children(
          TreeGuides(h, { guides }),
          RenamedFrom(h, { node }),
          h.span.class("docs-tree__name").attr("data-dir", node.isDir ? "" : undefined).children(node.name, node.isDir ? "/" : null),
        ),
      node.note ? h.span.class("docs-tree__note").children(NoteText(h, { note: node.note })) : null,
    );
};

export class FileTreeDocsBlock extends DocsMdxBlock<FileTreeData> {
  readonly tag = "FileTree";
  readonly type = "file-tree";
  readonly targetKind = "file-tree";
  readonly label = "File Tree";
  readonly agentDescription =
    "A `tree`-command-style file/module tree with a diff story, rendered from typed props: { entries: Array<{ path: string (\"/\"-separated, no leading \"./\"; a trailing \"/\" marks an explicit directory); note?: string; change?: \"added\"|\"removed\"|\"modified\"|\"renamed\"; from?: string (old path, for renamed); color?: " +
    DOCS_COLORS.map((color) => `"${color}"`).join("|") +
    " }> }. Directories are derived from path prefixes and sort before files (then alphabetical); `note` renders in one aligned muted column after the names, with each `backtick` run in the code font; `change` adds a +/−/~/> gutter glyph and a soft row tint; renamed entries render `from → name` with the old path struck through and shown relative to the new name's folder. Derived directories carry no change state — only explicit entries do. A directory's `color` tints its name and washes its whole subtree (a descendant's own color overrides; a file's color covers its row only); a change tint wins on its row.";

  render<M>(h: Html.H<M>, block: DocsMdxParsedBlock<FileTreeData>, _ctx: DocsMdxBlockRenderContext<M>): DocView<M> {
    const { data } = block;
    const { roots } = buildFileTree(data.entries);
    const rows = flattenFileTree(compactFileTree(roots).values(), [], undefined, []);
    const diff = hasChange(rows);
    const seams = colorSeams(rows.map((row) => row.scope));
    return h.section
      .class("not-prose my-4")
      .attrs({ "data-mdx-block": this.tag, "data-docs-block-type": this.type, "data-source-id": data.id })
      .children(
        TreeStyle(h),
        h.el("style").children(FILE_TREE_CSS),
        // A code surface: paths are machine-checkable, so the tree reads as a
        // code panel (dark in both page modes under Code panels "dark").
        h.figure
          .class("docs-tree")
          .attrs({ "data-tree-kind": "file-tree", "data-code-surface": "true" })
          .style(FILE_TREE_VARS)
          .children(
            TreeHead(h, { icon: TREE_ICONS.folder(h), title: "File tree" }),
            h.div
              .class("docs-tree__rows")
              .attrs({ role: "list", "aria-label": "File tree", "data-diff": diff ? "" : undefined })
              .onMount(HighlightColorGroup())
              .children(
                rows.length === 0
                  ? h.div.class("docs-tree__empty").children("(no entries)")
                  : rows.map((row, index) => FileTreeRowView(h, { row, diff, seam: seams[index] ?? false }).key(row.node.path)),
              ),
          ),
      );
  }
}
