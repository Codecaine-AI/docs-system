import { Data, Effect } from "effect";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";

export function exportPages(tree: DocsTreeNode[]): DocsTreeNode[] {
  return tree.flatMap(node => [...(node.kind === "bundle" ? [node] : []), ...exportPages(node.children ?? [])]);
}

/** A tree page path is not a safe ZIP entry name. */
export class InvalidPdfEntryPath extends Data.TaggedError("InvalidPdfEntryPath")<{ readonly message: string }> {}

/** Keep canonical paths, including numbered folder names, in ZIP archives. */
export const pdfEntryPathEffect = (path: string): Effect.Effect<string, InvalidPdfEntryPath> =>
  !path || path.startsWith("/") || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..") || /[\x00-\x1f]/.test(path)
    ? Effect.fail(new InvalidPdfEntryPath({ message: "Invalid page path for PDF export." }))
    : Effect.succeed(`${path}.pdf`);

/** Sync facade of pdfEntryPathEffect; throws InvalidPdfEntryPath. */
export function pdfEntryPath(path: string): string {
  return Effect.runSync(pdfEntryPathEffect(path));
}
