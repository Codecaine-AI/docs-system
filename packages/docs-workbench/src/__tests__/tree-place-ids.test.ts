import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPlaceIds } from "@codecaine-ai/design-system/place";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { walkDocsDir } from "@codecaine-ai/docs-server";
import { DocBlockRenderer } from "@codecaine-ai/docs-viewer/doc-block-renderer";

import { componentHtml, mountComponent, type Mounted } from "../../../docs-viewer/src/effect-ui/testing/mount";
import { Sidebar, type SidebarProps } from "../../web/src/_components/RouterShell/_components/Sidebar";

// A screen capture names what a person pointed at by the nearest `kind:value` id.
// A sidebar row that opens a doc and that doc's page must name the same doc.

const page: DocDocument = {
  schemaVersion: 1,
  id: "doc_0042",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] } as DocBlock,
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Words" }], children: [] },
  },
};

let root: string | undefined;
let mounted: Mounted<SidebarProps, unknown> | undefined;

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

describe("tree row place ids", () => {
  it("a bundle row names the doc its page names, and a bundle with no doc id names nothing", async () => {
    root = await mkdtemp(join(tmpdir(), "tree-place-ids-"));
    await mkdir(join(root, "guide"));
    await writeFile(join(root, "guide", "doc.json"), JSON.stringify(page));
    await mkdir(join(root, "loose"));
    await writeFile(join(root, "loose", "doc.json"), JSON.stringify({ ...page, id: undefined }));

    mounted = await mountComponent(Sidebar, { tree: await walkDocsDir(root), selectedPath: null });
    const rowId = (path: string) => mounted!.container.querySelector(`a[data-docs-tree-path="${path}"]`)?.id;

    const host = document.createElement("div");
    host.innerHTML = await componentHtml(DocBlockRenderer, { document: page });
    const pageId = host.querySelector("[data-doc-root]")?.id;

    expect([rowId("guide"), pageId]).toEqual(["doc:doc_0042", "doc:doc_0042"]);
    expect(rowId("loose")).toBe("");
    expect(checkPlaceIds(mounted.container)).toEqual([]);
  });
});
