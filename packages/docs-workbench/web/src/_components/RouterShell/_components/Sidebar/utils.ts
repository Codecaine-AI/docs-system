import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";

export function containsPath(node: DocsTreeNode, path: string | null): boolean {
  if (!path) return false;
  if (node.path === path) return true;
  return node.children?.some((child) => containsPath(child, path)) ?? false;
}

/** The paths of every node at or above `path`: the branches that hold it. */
export function branchesHolding(nodes: ReadonlyArray<DocsTreeNode>, path: string | null): Record<string, true> {
  const holding: Record<string, true> = {};
  const visit = (node: DocsTreeNode) => {
    if (!containsPath(node, path)) return;
    holding[node.path] = true;
    node.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return holding;
}
