import { relative } from "node:path";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { withPathLock } from "./path-mutex";

export type SidecarWrite = { path: string; before: Buffer; after: string };

/** Restore only the bytes owned by this write, under the writer's mutex. */
export function rollbackSidecarWrite(docsRoot: string, write: SidecarWrite): Promise<string | undefined> {
  return withPathLock(write.path, () => restoreFileWrite(docsRoot, write, "Sidecar"));
}

/** The caller holds the writer's path lock. */
export async function restoreFileWrite(
  docsRoot: string,
  { path, before, after }: SidecarWrite,
  label: "Sidecar" | "Document",
): Promise<string | undefined> {
  const fs = docsFs(docsRoot);
  const name = relative(docsRoot, path);
  try {
    const current = await fs.readFile(path);
    if (!current.equals(Buffer.from(after))) return `${label} changed since acceptance: ${name}`;
    await fs.atomicWrite(path, before);
  } catch (error) {
    return `Could not restore ${label.toLowerCase()} ${name}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
