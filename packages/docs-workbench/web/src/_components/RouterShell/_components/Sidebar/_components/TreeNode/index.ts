import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { docPlaceId } from "@codecaine-ai/docs-viewer/place-ids";
import { cn } from "@codecaine-ai/docs-viewer/ui/cn";
import { ChevronDownIcon, ChevronRightIcon, FileTextIcon } from "../../../../../../../../../docs-viewer/src/effect-ui/icons";
import { FolderIcon, PlainIcon } from "../../../../../../_lib/icons";
import { containsPath } from "../../utils";

/** One node of a view (never a list): what TreeNode and its children block return. */
type TreeView<M> = Exclude<View.Input<M>, ReadonlyArray<unknown>>;

export type TreeNodeOptions<M> = {
  /** The row's key: the node's path. */
  readonly key: string;
  readonly node: DocsTreeNode;
  readonly depth: number;
  readonly selectedPath: string | null;
  /** The branches the reader has open, by path. */
  readonly open: Readonly<Record<string, boolean>>;
  readonly onToggle: (path: string) => M;
  /** A double-click on a row: tidy the tree around it. */
  readonly onFocus: (path: string) => M;
};

const rowStyle = (depth: number) => ({
  paddingLeft: `${depth * 12 + 8}px`,
  paddingTop: "var(--docs-sidebar-item-py, var(--ds-space-1))",
  paddingBottom: "var(--docs-sidebar-item-py, var(--ds-space-1))",
});

/** Full-width children keep guide offsets aligned with row padding. */
const Children = <M>(h: Html.H<M>, options: TreeNodeOptions<M>): TreeView<M> =>
  h.div.class("relative").children(
    h.span
      .attrs({
        "aria-hidden": "true",
        "data-docs-tree-guide": "true",
        class: "pointer-events-none absolute inset-y-0",
      })
      .style({
        left: `calc(${options.depth * 12 + 14}px - var(--docs-sidebar-guide-width, var(--ds-border-width-hairline)) / 2)`,
        width: "var(--docs-sidebar-guide-width, var(--ds-border-width-hairline))",
        background: "var(--docs-sidebar-guide-color, var(--border))",
        opacity: "var(--docs-sidebar-guide-opacity, 0.6)",
        display: "var(--docs-sidebar-guide-display, block)",
        zIndex: "1",
      }),
    (options.node.children ?? []).map((child) => TreeNode(h, { ...options, key: child.path, node: child, depth: options.depth + 1 })),
  );

/**
 * One row of the docs tree and, while open, its children, keyed by its path. A folder toggles
 * on click; a bundle doc is a hash link that grows its own chevron when it
 * nests other docs; a legacy markdown file is listed but inert.
 */
export const TreeNode = <M>(h: Html.H<M>, options: TreeNodeOptions<M>): TreeView<M> => {
  const { node, depth, selectedPath } = options;
  const open = options.open[node.path] === true;
  const hasChildren = (node.children?.length ?? 0) > 0;

  if (node.kind === "dir") {
    return h.div.key(options.key).children(
      h.button
        .attrs({
          type: "button",
          "data-docs-tree-kind": "dir",
          "data-docs-tree-path": node.path,
          // Shell rule 7: rows above the current page are active, not current.
          "data-active": containsPath(node, selectedPath) ? "true" : undefined,
          class: "flex w-full select-none items-center gap-1 pr-2 text-left hover:bg-muted/50",
          "aria-expanded": open ? "true" : "false",
        })
        .style(rowStyle(depth))
        .on("click", options.onToggle(node.path))
        .on("dblclick", options.onFocus(node.path))
        .children(
          open ? PlainIcon(ChevronDownIcon(h, { class: "h-3 w-3 shrink-0" })) : PlainIcon(ChevronRightIcon(h, { class: "h-3 w-3 shrink-0" })),
          PlainIcon(FolderIcon(h, { class: "h-3.5 w-3.5 shrink-0 text-muted-foreground" })),
          h.span.class("truncate").children(node.name),
        ),
      open && hasChildren && Children(h, options),
    );
  }

  if (node.kind === "bundle") {
    const isSelected = selectedPath === node.path;
    return h.div.key(options.key).children(
      h.div
        .class(cn("flex w-full select-none items-center gap-1 pr-2 hover:bg-muted/50", isSelected && "bg-muted font-medium"))
        .style(rowStyle(depth))
        .on("dblclick", options.onFocus(node.path))
        .children(
          hasChildren
            ? h.button
              .attrs({
                type: "button",
                "aria-label": `Toggle ${node.name} children`,
                "aria-expanded": open ? "true" : "false",
                // A 24px hit area around the 12px chevron: the padding reaches
                // into the row's left padding and the gap, and the negative
                // margins keep the row's layout as it was.
                class: "-my-1.5 -ml-2 -mr-1 flex shrink-0 items-center py-1.5 pl-2 pr-1",
              })
              .on("click", options.onToggle(node.path))
              .children(open ? PlainIcon(ChevronDownIcon(h, { class: "h-3 w-3" })) : PlainIcon(ChevronRightIcon(h, { class: "h-3 w-3" })))
            : h.span.class("w-3 shrink-0"),
          // The link opens the doc page, so it names the doc as the page root does: `doc:<id>`.
          h.a
            .attrs({
              id: docPlaceId(node.docId),
              href: `#/${node.path}`,
              "data-docs-tree-kind": "bundle",
              "data-docs-tree-path": node.path,
              "aria-current": isSelected ? "page" : undefined,
              "data-active": !isSelected && containsPath(node, selectedPath) ? "true" : undefined,
              class: "flex min-w-0 flex-1 items-center gap-1 text-left no-underline",
              title: node.path,
            })
            .children(
              PlainIcon(FileTextIcon(h, { class: "h-3.5 w-3.5 shrink-0 text-muted-foreground" })),
              h.span.class("truncate").children(node.name),
            ),
        ),
      open && hasChildren && Children(h, options),
    );
  }

  return h.div
    .key(options.key)
    .attrs({
      "data-docs-tree-kind": "file",
      "data-docs-tree-path": node.path,
      class: "flex select-none items-center gap-1 truncate pr-2 opacity-60",
      title: `${node.path} (legacy markdown file — not renderable standalone)`,
    })
    .style(rowStyle(depth))
    .on("dblclick", options.onFocus(node.path))
    .children(
      h.span.class("w-3 shrink-0"),
      PlainIcon(FileTextIcon(h, { class: "h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-50" })),
      h.span.class("truncate").children(node.name),
    );
};
