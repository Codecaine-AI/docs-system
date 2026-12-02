import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { exportPages } from "../../pdf-selection";

export type SelectionProps<M> = {
  readonly nodes: ReadonlyArray<DocsTreeNode>;
  readonly selected: ReadonlySet<string>;
  /** The message for a page or folder checkbox the user toggled. */
  readonly toggled: (paths: string[], checked: boolean) => M;
  /** The message for a "Select section" / "Clear section" click. */
  readonly clickedSection: (paths: string[], on: boolean) => M;
};

/** The export page tree: one checkbox per page and folder, folders checked partly while some pages are. */
export const Selection = <M,>(h: Html.H<M>, props: SelectionProps<M>): View.Input<M> => {
  const { nodes, selected, toggled, clickedSection } = props;
  const rows: Array<View.Input<M>> = [];
  for (const node of nodes) {
    if (node.kind === "file") continue;
    const descendants = exportPages([node]).map(page => page.path);
    if (!descendants.length) continue;
    const checked = node.kind === "bundle" ? selected.has(node.path) : descendants.every(path => selected.has(path));
    const partial = node.kind === "dir" && !checked && descendants.some(path => selected.has(path));
    const sectionSelected = descendants.every(path => selected.has(path));
    const paths = node.kind === "bundle" ? [node.path] : descendants;
    rows.push(h.li.key(node.path).children(
      h.div.class("pdf-tree-row").children(
        h.label.attr("title", node.path).children(
          h.input
            .attr("type", "checkbox")
            .checked(checked)
            .prop("indeterminate", partial)
            .on("change", event => toggled(paths, event.checked)),
          node.name,
        ),
        node.kind === "bundle" && descendants.length > 1
          ? h.button
            .attr("type", "button")
            .on("click", () => clickedSection(descendants, !sectionSelected))
            .children(sectionSelected ? "Clear section" : "Select section")
          : null,
      ),
      node.children ? Selection(h, { ...props, nodes: node.children }) : null,
    ));
  }
  return h.ul.class("pdf-tree").children(...rows);
};
