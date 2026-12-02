import { describe, expect, test } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { componentHtml } from "../../../../docs-viewer/src/effect-ui/testing/mount";
import { PlaygroundFrame, PlaygroundShell } from "./Playground";

const doc: DocDocument = {
  schemaVersion: 1,
  id: "p",
  title: "P",
  root: "root",
  blocks: {
    root: { id: "root", type: "page", props: {}, children: ["a"] },
    a: { id: "a", type: "paragraph", props: {}, text: [{ insert: "Hello block" }], children: [] },
  },
} as unknown as DocDocument;

describe("Playground", () => {
  test("scene: the shell shows the light and dark frames side by side", async () => {
    const html = await componentHtml(PlaygroundShell, { type: "file-tree", docPath: "a/b", lightSrc: "about:blank?theme=light", darkSrc: "about:blank?theme=dark" });
    expect(html).toContain('<iframe title="light" src="about:blank?theme=light"');
    expect(html).toContain('<iframe title="dark" src="about:blank?theme=dark"');
    expect(html).toContain("<b");
    expect(html).toContain("file-tree</b> · a/b");
  });

  test("scene: a frame draws the doc's blocks at the frame width, or says the doc is missing", async () => {
    const html = await componentHtml(PlaygroundFrame, { document: doc, docPath: "a/b", frameMax: 900 });
    expect(html).toContain("max-width:900px");
    expect(html).toContain("Hello block");
    const missing = await componentHtml(PlaygroundFrame, { document: null, docPath: "a/b", frameMax: "none" });
    expect(missing).toContain("No doc.json at docs/a/b");
  });
});
