import { relative } from "node:path";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { withPathLock } from "./path-mutex";

export type SidecarWrite = { path: string; before: Buffer; after: string };

/** Restore only the bytes owned by this write, under the writer's mutex. */
export function rollbackSidecarWrite(docsRoot: string, { path, before, after }: SidecarWrite): Promise<string | undefined> {
  return withPathLock(path, async () => {
    const fs = docsFs(docsRoot);
    const name = relative(docsRoot, path);
    try {
      const current = await fs.readFile(path);
      if (!current.equals(Buffer.from(after))) return `Sidecar changed since acceptance: ${name}`;
      await fs.atomicWrite(path, before);
    } catch (error) {
      return `Could not restore sidecar ${name}: ${error instanceof Error ? error.message : String(error)}`;
    }
  });
}
