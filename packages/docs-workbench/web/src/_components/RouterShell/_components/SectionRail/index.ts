import type { Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { FileTextIcon } from "../../../../../../../docs-viewer/src/effect-ui/icons";
import { FolderIcon, PlainIcon } from "../../../../_lib/icons";
import { containsPath } from "../Sidebar/utils";

export type SectionRailProps = {
  readonly tree: ReadonlyArray<DocsTreeNode>;
  readonly selectedPath: string | null;
};

/** The first readable doc at or under a node: a bundle itself, else its first bundle descendant. */
function landingPath(node: DocsTreeNode): string | null {
  if (node.kind === "bundle") return node.path;
  for (const child of node.children ?? []) {
    const nested = landingPath(child);
    if (nested) return nested;
  }
  return null;
}

/**
 * The collapsed sidebar's icon rail for a docs tree (layout.md rules 2, 3, 7).
 * The tree is deep and its rows have no icons of their own, so the rail shows
 * the tree's top level only: one row per section, a folder for a section with
 * children and a page for a single doc. A row links to its section's doc (or,
 * for a plain folder, to the first doc inside it), carries its name as a
 * native tooltip, and the section that holds the open doc takes the fill.
 * Legacy markdown files are inert in the tree and are left out here.
 */
export const SectionRail = <M>(h: Html.H<M>, { tree, selectedPath }: SectionRailProps) => {
  const rows = tree.flatMap((node) => {
    const href = landingPath(node);
    return href ? [{ node, href }] : [];
  });
  if (rows.length === 0) return null;
  return h.nav.attrs({ class: "ds-nav", "aria-label": "Docs sections" }).children(
    rows.map(({ node, href }) => {
      const current = node.path === selectedPath;
      const active = !current && containsPath(node, selectedPath);
      return h.a
        .key(node.path)
        .attrs({
          class: "ds-nav-item",
          href: `#/${href}`,
          title: node.name,
          "aria-current": current ? "page" : undefined,
          "data-active": active ? "true" : undefined,
          "data-docs-rail-path": node.path,
        })
        .children(
          h.span
            .attrs({ class: "ds-nav-icon", "aria-hidden": "true" })
            .children(PlainIcon((node.children?.length ?? 0) > 0 ? FolderIcon(h) : FileTextIcon(h))),
          h.span.class("ds-nav-label").children(node.name),
        );
    }),
  );
};
