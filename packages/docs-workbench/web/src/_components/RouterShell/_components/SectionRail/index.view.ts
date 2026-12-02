// generated from web/src/_components/RouterShell/_components/SectionRail/index.tsx@6b40696ed8670399160038d97ab8d5b550c7655952126a277eb7fbb2ac042579
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { Icon } from "#components/Icon"
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export type SectionRailProps = {
  tree: DocsTreeNode[];
  selectedPath: string | null;
};

function containsPath(node: DocsTreeNode, path: string | null): boolean {
  if (!path) return false;
  if (node.path === path) return true;
  return node.children?.some((child) => containsPath(child, path)) ?? false;
}

function landingPath(node: DocsTreeNode): string | null {
  if (node.kind === "bundle") return node.path;
  for (const child of node.children ?? []) {
    const nested = landingPath(child);
    if (nested) return nested;
  }
  return null;
}

export const SectionRail = <M>(h: Html.H<M>, { tree, selectedPath }: SectionRailProps) => {
  const rows = tree.flatMap((node) => {
    const href = landingPath(node);
    return href ? [{ node, href }] : [];
  });
  if (rows.length === 0) return null;
  return (
    h.nav.class("ds-nav").attr("aria-label", "Docs sections").children(viewChild(rows.map(({ node, href }) => {
        const current = node.path === selectedPath;
        const active = !current && containsPath(node, selectedPath);
        return (
          h.a.key(String(node.path)).class("ds-nav-item").attr("href", viewAttr(`#/${href}`)).attr("title", viewAttr(node.name)).attr("aria-current", viewAria(current ? "page" : undefined) as Html.Attributes["aria-current"]).attr("data-active", viewAria(active ? "true" : undefined)).attr("data-docs-rail-path", viewAria(node.path)).children(h.span.class("ds-nav-icon").attr("aria-hidden", "true").children(viewChild((node.children?.length ?? 0) > 0 ? Icon(h, "folder", { class: "size-6" }) : Icon(h, "file-text", { class: "size-6" }))), h.span.class("ds-nav-label").children(viewChild(node.name)))
        );
      })))
  );
}
