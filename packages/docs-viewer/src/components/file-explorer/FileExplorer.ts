import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { DocNode, DocView } from "../../effect-ui/view";
import { FILE_TREE_VARS, RenamedFrom } from "../file-tree/FileTreeDocsBlock";
import {
  buildFileTree,
  colorAttrs,
  colorScope,
  colorSeams,
  sortFileTreeNodes,
  type FileTreeChange,
  type FileTreeEntry,
  type FileTreeNode,
  type TreeColorScope,
} from "../file-tree/tree-model";
import {
  HighlightColorGroup,
  TREE_CHANGE_GLYPH,
  TREE_ICONS,
  TreeGuides,
  TreeHead,
  TreeMark,
  TreeStyle,
  depthStyle,
  pipeGuides,
} from "../outline-rows/tree-rows";

/** Rows shown before the explorer folds when the block sets no `maxRows`. */
export const DEFAULT_EXPLORER_MAX_ROWS = 24;
/**
 * The fewest rows a fold hides. A list that runs only this many rows past
 * its limit shows whole, because a fold that hides a row or two saves no
 * space and can hide a changed file the writer meant to show.
 */
export const MIN_FOLDED_ROWS = 4;

type ExplorerRow = {
  /** Path of the row's last node: the React key and the collapse key. */
  key: string;
  depth: number;
  /** One segment, or a compacted single-child folder chain. */
  names: string[];
  node: FileTreeNode;
  /** The row's group color, its own or a colored ancestor's. */
  scope: TreeColorScope;
  /** The row's first node sets the color itself (the band's head). */
  head: boolean;
};

/**
 * A folder chain compacts while the folder carries no note/change of its own
 * and holds exactly one child that is itself a folder without its own color
 * (a color source always starts its own row).
 */
function compactChain(node: FileTreeNode): { names: string[]; last: FileTreeNode } {
  const names = [node.name];
  let last = node;
  while (!last.change && !last.note && last.children.size === 1) {
    const only = last.children.values().next().value as FileTreeNode;
    if (!only.isDir || only.color) break;
    names.push(only.name);
    last = only;
  }
  return { names, last };
}

/** The visible rows, top to bottom: folders first, chains compacted, collapsed folders closed. */
function explorerRows(
  nodes: Iterable<FileTreeNode>,
  depth: number,
  inherited: TreeColorScope,
  collapsed: ReadonlySet<string>,
  out: ExplorerRow[],
): ExplorerRow[] {
  for (const node of sortFileTreeNodes(nodes)) {
    const { names, last } = node.isDir ? compactChain(node) : { names: [node.name], last: node };
    // Only a chain's first node can carry a color (compactChain stops before
    // a colored folder), so the first node's scope is the whole row's.
    const scope = colorScope(node, inherited);
    out.push({ key: last.path, depth, names, node: last, scope, head: node.color !== undefined });
    if (last.isDir && !collapsed.has(last.path)) {
      explorerRows(last.children.values(), depth + 1, scope, collapsed, out);
    }
  }
  return out;
}

/**
 * The change marks under a folder, at any depth: each file's change (or none),
 * and each sub-folder's own change when it has one.
 */
function* marksUnder(node: FileTreeNode): Generator<FileTreeChange | undefined> {
  for (const child of node.children.values()) {
    if (child.isDir) {
      if (child.change) yield child.change;
      yield* marksUnder(child);
    } else yield child.change;
  }
}

/**
 * The change a row shows: its own, or for a folder with none, "added" or
 * "removed" when every file under it, and every sub-folder that sets its own
 * change, carries that one change. A new folder of new files is itself new, so
 * its row never reads as a pre-existing band between added rows.
 */
export function rowChange(node: FileTreeNode): FileTreeChange | undefined {
  if (node.change || !node.isDir) return node.change;
  let shared: FileTreeChange | undefined;
  for (const mark of marksUnder(node)) {
    if (mark !== "added" && mark !== "removed") return undefined;
    if (shared && shared !== mark) return undefined;
    shared = mark;
  }
  return shared;
}

/**
 * A note's text with each `backticked` span set as code, so identifiers in a
 * note read in the code face. An unpaired backtick stays literal text.
 */
export const NoteSpans = <M>(h: Html.H<M>, note: string): DocView<M> => {
  const parts = note.split("`");
  if (parts.length < 3) return note;
  const closed = parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), `${parts.at(-2)}\`${parts.at(-1)}`];
  const nodes: Array<DocNode<M>> = [];
  for (const [index, part] of closed.entries()) {
    nodes.push(index % 2 === 1 ? h.code.class("docs-explorer__code").children(part) : part);
  }
  return nodes;
};

/** The change kinds in legend order. */
const LEGEND_ORDER: readonly FileTreeChange[] = ["added", "modified", "renamed", "removed"];

/** Every change kind the tree holds, so the key and the gutter belong to the whole tree. */
function changesIn(nodes: Iterable<FileTreeNode>, found: Set<FileTreeChange>): Set<FileTreeChange> {
  for (const node of nodes) {
    if (node.change) found.add(node.change);
    changesIn(node.children.values(), found);
  }
  return found;
}

/**
 * The key under the rows: each change kind the tree holds, as its gutter
 * glyph and its word, so the glyphs read without color or prior knowledge.
 */
const ChangeLegend = <M>(h: Html.H<M>, { changes }: { changes: ReadonlySet<FileTreeChange> }) =>
  h.div.class("docs-explorer__legend").attr("aria-hidden", "true").children(
    LEGEND_ORDER.filter((change) => changes.has(change)).map((change) =>
      h.span
        .key(change)
        .class("docs-explorer__key")
        .attr("data-change", change)
        .children(h.span.class("docs-explorer__glyph").children(TREE_CHANGE_GLYPH[change]), change)
    ),
  );

/**
 * The explorer's own rules over the shared row sheet, scoped to its kind.
 * A group color marks the icons of its band, and names keep the neutral ink,
 * so a colored name never reads as a change.
 */
const EXPLORER_CSS = `
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-color-head]:not([data-change]) .docs-tree__name { color: var(--tr-file-fg); }
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-color-head]:not([data-change]) .docs-tree__name[data-dir] { color: var(--tr-folder-fg); }
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-color] .docs-tree__icon { color: var(--tr-grp); }
/* a group color also runs as a strip down the left edge of its rows, apart from the change signal */
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-color]::before {
  content: ""; position: absolute; top: 0; bottom: 0; left: 0;
  width: var(--ds-border-width-rail); background: var(--tr-grp);
}
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-color]:not([data-change]) .docs-tree__icon svg { fill: color-mix(in srgb, currentColor 35%, transparent); }
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-change] .docs-tree__icon { color: var(--tr-chg); }
/* a changed name mixes its change hue with the row ink, so it reads clearly over its own tint */
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__row[data-change] .docs-tree__name { color: color-mix(in srgb, var(--tr-chg-name) 55%, var(--tr-ink)); }
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__name[data-dir] { font-weight: var(--ds-font-weight-semibold); }
/* a wrapped note balances its lines, so no word sits alone on the last one */
.docs-tree[data-tree-kind="file-explorer"] .docs-tree__note {
  text-wrap: pretty;
  padding-left: var(--ds-space-4);
  /* notes sit nearer the name ink than the shared muted note color, so they hold up on the dark panel */
  color: color-mix(in srgb, var(--tr-note-fg, #666562) 75%, var(--tr-ink, #1f1f1f));
}
.docs-explorer__code {
  font: var(--ds-font-weight-regular) 0.92em var(--tr-mono);
  color: inherit;
  background: none; border: 0; padding: 0;
}
.docs-explorer__legend {
  display: flex; flex-wrap: wrap; gap: var(--ds-space-1) var(--ds-space-4);
  padding: var(--ds-space-1-5) var(--tr-pad-x, 12px);
  border-top: var(--tr-border-width, 1px) solid var(--docs-rule-soft, #efeeec);
  font: var(--ds-font-weight-regular) var(--ds-font-size-ui-xs) / var(--ds-line-height-tight) var(--tr-mono);
  color: var(--tr-muted, #666562);
}
.docs-explorer__key { display: inline-flex; align-items: baseline; gap: var(--ds-space-1-5); }
.docs-explorer__glyph { font-weight: var(--ds-font-weight-medium); }
.docs-explorer__key[data-change="added"] .docs-explorer__glyph { color: var(--tr-added-fg); }
.docs-explorer__key[data-change="removed"] .docs-explorer__glyph { color: var(--tr-removed-fg); }
.docs-explorer__key[data-change="modified"] .docs-explorer__glyph { color: var(--tr-modified-fg); }
.docs-explorer__key[data-change="renamed"] .docs-explorer__glyph { color: var(--tr-renamed-fg); }
`;

const Entries = Schema.declare((value: unknown): value is ReadonlyArray<FileTreeEntry> => Array.isArray(value));

const FileExplorerProps = Schema.Struct({
  /** The block id, the section's `data-source-id`. */
  id: Schema.String,
  entries: Entries,
  title: Schema.UndefinedOr(Schema.String),
  maxRows: Schema.UndefinedOr(Schema.Number),
});

const FileExplorerMessage = UiSchema.TaggedEnum({
  ToggledFolder: { path: Schema.String },
  ClickedFoldToggle: {},
});
const Message = FileExplorerMessage;

/** One row: gutter glyph, guides, twisty, icon, name or compacted chain, and note. */
const ExplorerRowView = (
  h: Html.H<typeof Message.Type>,
  { row, diff, seam, open }: { row: ExplorerRow; diff: boolean; seam: boolean; open: boolean },
) => {
  const { node, names } = row;
  const change = rowChange(node);
  // An empty folder has nothing to fold, so it gets no twisty and no toggle.
  const foldable = node.isDir && node.children.size > 0;
  const element = h.div
    .class("docs-tree__row")
    .attrs({
      role: "treeitem",
      "aria-level": String(row.depth + 1),
      "data-docs-file-tree-entry": node.entryPath ?? (node.isDir ? `${node.path}/` : node.path),
      "data-docs-file-tree-change": node.change,
      "data-change": change,
      ...colorAttrs(row.scope, row.head, seam),
    })
    .children(
      diff ? TreeMark(h, { change }) : null,
      h.span
        .class(node.note ? "docs-tree__path" : "docs-tree__path docs-tree__path--span")
        .style(depthStyle(row.depth))
        .children(
          TreeGuides(h, { guides: pipeGuides(row.depth) }),
          h.span
            .class("docs-tree__twisty")
            .attr("aria-hidden", "true")
            .children(foldable ? (open ? TREE_ICONS.chevronDown(h) : TREE_ICONS.chevronRight(h)) : null),
          h.span.class("docs-tree__icon").attr("aria-hidden", "true").children(node.isDir ? TREE_ICONS.folder(h) : TREE_ICONS.file(h)),
          RenamedFrom(h, { node }),
          h.span
            .class("docs-tree__name")
            .attrs({ "data-dir": node.isDir ? "" : undefined, "data-docs-file-tree-name": "" })
            .children(
              names.map((name, index) =>
                h.span.key(`${index}-${name}`).children(index > 0 ? h.span.class("docs-tree__sep").children("/") : null, name)
              ),
            ),
        ),
      node.note ? h.span.class("docs-tree__note").children(NoteSpans(h, node.note)) : null,
    );
  if (!foldable) return element;
  return element
    .attrs({ tabindex: "0", "aria-expanded": open ? "true" : "false" })
    .on("click", Message.ToggledFolder({ path: node.path }))
    .on("keydown", ({ key }) => (key === "Enter" || key === " " ? Message.ToggledFolder({ path: node.path }) : undefined), {
      preventDefault: true,
    });
};

/**
 * IDE-explorer rows on the shared trees row system: one row per file or
 * folder (single-child folder chains compacted), collapsible folders, the
 * diff gutter glyph + row tint as the change signal, a colored folder's band
 * over its subtree, and wrapped notes in one aligned column. A head shows
 * only when a title is set (family tile + title). Past `maxRows` visible rows
 * the list folds behind one quiet "Show all" row. Reads the file tree's
 * `--docs-file-tree-*` knobs. Its Model holds which folders the reader
 * collapsed and whether the fold is open.
 */
export const FileExplorer = Html.component({
  name: "FileExplorer",
  props: FileExplorerProps,
  model: Schema.Struct({ collapsed: Schema.Array(Schema.String), expanded: Schema.Boolean }),
  message: FileExplorerMessage,
}).make({
  init: () => ({ collapsed: [], expanded: false }),
  update: {
    ToggledFolder: ($, { path }) =>
      $.evolve({
        collapsed: (collapsed) => (collapsed.includes(path) ? collapsed.filter((item) => item !== path) : [...collapsed, path]),
      }),
    ClickedFoldToggle: ($) => $.evolve({ expanded: (expanded) => !expanded }),
  },
  view: (h, model) => {
    const { id, entries, title, maxRows } = h.props;
    const { roots } = buildFileTree([...entries]);
    const collapsed = new Set(model.collapsed);
    const limit = maxRows && maxRows > 0 ? maxRows : DEFAULT_EXPLORER_MAX_ROWS;
    const rows = explorerRows(roots.values(), 0, undefined, collapsed, []);
    const folds = rows.length - limit >= MIN_FOLDED_ROWS;
    const visible = folds && !model.expanded ? rows.slice(0, limit) : rows;
    const seams = colorSeams(visible.map((row) => row.scope));
    // The gutter belongs to the whole tree, so folding never shifts the rows.
    const changes = changesIn(roots.values(), new Set());
    const diff = changes.size > 0;
    return h.section.class("not-prose my-4").attrs({ "data-docs-block-type": "file-explorer", "data-source-id": id }).children(
      TreeStyle(h),
      h.el("style").children(EXPLORER_CSS),
      h.figure
        .class("docs-tree")
        .attrs({ "data-tree-kind": "file-explorer", "data-docs-file-explorer": "", "data-code-surface": "true" })
        .style(FILE_TREE_VARS)
        .children(
          title ? TreeHead(h, { icon: TREE_ICONS.folder(h), title }) : null,
          h.div
            .class("docs-tree__rows")
            .attrs({ role: "tree", "aria-label": title ?? "Files", "data-diff": diff ? "" : undefined })
            .onMount(HighlightColorGroup())
            .children(
              rows.length === 0
                ? h.div.class("docs-tree__empty").children("(no entries)")
                : visible.map((row, index) =>
                  ExplorerRowView(h, { row, diff, seam: seams[index] ?? false, open: !collapsed.has(row.node.path) }).key(row.key)
                ),
            ),
          folds
            ? h.button
              .attrs({ type: "button", class: "docs-tree__more", "data-diff": diff ? "" : undefined, "aria-expanded": model.expanded ? "true" : "false" })
              .on("click", Message.ClickedFoldToggle())
              .children(
                model.expanded ? TREE_ICONS.chevronUp(h) : TREE_ICONS.chevronDown(h),
                h.span.children(
                  model.expanded
                    ? `Show first ${limit} rows`
                    : `Show ${rows.length - limit} more ${rows.length - limit === 1 ? "row" : "rows"}`,
                ),
              )
            : null,
          diff ? ChangeLegend(h, { changes }) : null,
        ),
    );
  },
});
