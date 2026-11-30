import { expect, test } from "bun:test";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBacklinksDb, upsertForSource } from "@codecaine-ai/docs-index/backlinks";
import { createDocsStore } from "../store";

test("backlinks recover after the index directory becomes available", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-backlinks-retry-"));
  const indexPath = join(root, ".index");
  try {
    await writeFile(indexPath, "temporarily blocks index creation");
    const store = createDocsStore(root);
    await expect(store.backlinks("guide")).rejects.toThrow();

    await unlink(indexPath);
    const db = await openBacklinksDb(root);
    try {
      upsertForSource(db, "intro/doc.json", [
        { sourceBlockId: "link", targetKind: "doc", targetPath: "guide" },
      ]);
    } finally {
      db.close();
    }

    await expect(store.backlinks("guide")).resolves.toMatchObject([{ sourcePath: "intro/doc.json" }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
