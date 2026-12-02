import { Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Schema, Stream } from "effect";
import { TreeNode } from "./_components/TreeNode";
import { branchesHolding } from "./utils";

/**
 * Left docs-tree navigation — ported from Spectre's DocsFileTree
 * interactions: folders expand/collapse with chevrons, bundle docs are
 * selectable leaves (hash links, so the exported static site deep-links
 * without any server rewrite rules) that grow their own chevron when they
 * nest other docs. Legacy markdown files (kind "file") are listed but
 * inert — the standalone viewer renders doc.json bundles only.
 *
 * Every branch starts collapsed except the ancestors of the open doc, so a
 * fresh load shows just the path to where you are. Navigating to a doc inside
 * a collapsed branch reveals it; branches the reader opened or closed by hand
 * keep their state otherwise. Double-clicking a row tidies the tree the same
 * way around that row: everything collapses except its ancestors and the row
 * itself.
 */

/** The docs tree as the server sends it. It is JSON already, so it crosses as it is. */
export const DocsTreeData = Schema.declare(
  (value: unknown): value is Array<DocsTreeNode> => Array.isArray(value),
);

export const SidebarProps = Schema.Struct({
  tree: DocsTreeData,
  selectedPath: Schema.NullOr(Schema.String),
});
export type SidebarProps = typeof SidebarProps.Type;

const SidebarModel = Schema.Struct({
  /** The open branches, by path. A path that is missing is closed. */
  open: Schema.Record(Schema.String, Schema.Boolean),
});
type SidebarModel = typeof SidebarModel.Type;

export const SidebarMessage = UiSchema.TaggedEnum({
  ClickedToggle: { path: Schema.String },
  DoubleClickedRow: { path: Schema.String },
  /** The open doc changed (and once on mount): reveal its branch. */
  ChangedSelectedPath: { path: Schema.NullOr(Schema.String) },
});
export type SidebarMessage = typeof SidebarMessage.Type;

const SidebarDef = Html.component({
  name: "Sidebar",
  props: SidebarProps,
  model: SidebarModel,
  message: SidebarMessage,
});

export const Sidebar = SidebarDef.make({
  init: ($) => ({ open: branchesHolding($.props.tree, $.props.selectedPath) }),
  update: {
    ClickedToggle: ($, { path }) => $.evolve({ open: (open) => ({ ...open, [path]: !open[path] }) }),
    // Keyed on the double-click alone, so a refetched tree never re-collapses
    // the reader's later expansions.
    DoubleClickedRow: ($, { path }) => $.evolve({ open: branchesHolding($.props.tree, path) }),
    ChangedSelectedPath: ($, { path }) => $.evolve({ open: (open) => ({ ...open, ...branchesHolding($.props.tree, path) }) }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("selectedPath", props.selectedPath, (path) =>
      Stream.make(SidebarMessage.ChangedSelectedPath({ path }))),
  ],
  view: (h, model) =>
    h.nav
      .attrs({ class: "flex h-full min-h-0 flex-col overflow-y-auto py-2 pr-1", "aria-label": "Docs tree" })
      .style({
        fontFamily: "var(--docs-sidebar-font, inherit)",
        fontSize: "var(--docs-sidebar-font-size, var(--ds-font-size-ui-lg))",
        color: "var(--docs-sidebar-item-fg, var(--foreground))",
      })
      .children(
        h.props.tree.map((node) =>
          TreeNode(h, {
            key: node.path,
            node,
            depth: 0,
            selectedPath: h.props.selectedPath,
            open: model.open,
            onToggle: (path) => SidebarMessage.ClickedToggle({ path }),
            onFocus: (path) => SidebarMessage.DoubleClickedRow({ path }),
          })
        ),
      ),
});
