import { relative } from "node:path";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { withPathLock } from "./path-mutex";
import { recordDocFileVersion } from "./doc-history";

// TODO(port:S-STRUCT) SidecarWrite stays a TypeScript type: it uses the type Buffer, which has no Schema here.
export type SidecarWrite = { path: string; before: Buffer; after: string };

/** Restore only the bytes owned by this write, under the writer's mutex. */
export function rollbackSidecarWrite(docsRoot: string, write: SidecarWrite): Promise<string | undefined> {
  return withPathLock(write.path, () => restoreFileWrite(docsRoot, write, "Sidecar"));
}

// TODO(port:A-FN): restoreFileWrite: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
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
    // A doc.json put back is a save too: its version goes to the page history first.
    await recordDocFileVersion(docsRoot, path, before, { previous: current });
    await fs.atomicWrite(path, before);
  } catch (error) {
    return `Could not restore ${label.toLowerCase()} ${name}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
