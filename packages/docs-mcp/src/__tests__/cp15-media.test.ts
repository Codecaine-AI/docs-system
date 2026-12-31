import { describe, expect, test } from "bun:test";
import { readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp15 · Media Block Checks (image, image-grid, video, app-embed) and Asset Isolation", () => {
  test("gates bad media props and newly referenced missing assets, pushes all 4 XML cards once, and keeps advisory rules non-blocking", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp15-media-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "MediaDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "MediaDemo",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );

    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });

    try {
      const caps = await service.call(workspace, "docs_capabilities", {});
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);

      const created = await service.call(workspace, "docs_create", {
        project: projectId,
        path: "10-media",
        title: "Media Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests media block checks.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // 1) Image pointing at missing file gates on media.asset-missing and pushes <image_card> once.
      const badImg = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "image",
        props: { src: "./assets/images/missing.png", alt: "screenshot" },
        task_id: taskId,
      });
      expect(isAgentMutationEnvelope(badImg.structuredContent)).toBe(true);
      expect(badImg.structuredContent?.ok).toBe(false);
      expect((badImg.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "media.asset-missing",
      );
      expect(badImg.content.some((c) => c.type === "text" && c.text.includes("<image_card>"))).toBe(true);
      const imgBlockId = String(badImg.structuredContent!.blockId);
      hash = String(badImg.structuredContent!.hash);

      // Upload the image asset -> updating the image passes (generic alt stays advisory) and <image_card> does NOT repeat.
      mkdirSync(join(docsDir, "10-media/assets/images"), { recursive: true });
      writeFileSync(join(docsDir, "10-media/assets/images/ok-1.png"), Buffer.from("fake-png"));
      writeFileSync(join(docsDir, "10-media/assets/images/ok-2.png"), Buffer.from("fake-png"));

      const goodImg = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "updateBlock", blockId: imgBlockId, props: { src: "./assets/images/ok-1.png", alt: "screenshot" } }],
      });
      expect(goodImg.structuredContent?.ok).toBe(true);
      expect(goodImg.content.some((c) => c.type === "text" && c.text.includes("<image_card>"))).toBe(false);
      hash = String(goodImg.structuredContent!.hash);

      // 2) Image-grid with 1 bare-src item gates on media.image-grid-min-items + media.image-grid-bundle-src and pushes <image_grid_card>.
      const badGrid = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        parentId: "root",
        index: 2,
        type: "image-grid",
        props: { images: [{ src: "assets/images/ok-1.png", alt: "Panel 1." }] },
        task_id: taskId,
      });
      expect(badGrid.structuredContent?.ok).toBe(false);
      const gridIssues = (badGrid.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(gridIssues).toContain("media.image-grid-min-items");
      expect(gridIssues).toContain("media.image-grid-bundle-src");
      expect(badGrid.content.some((c) => c.type === "text" && c.text.includes("<image_grid_card>"))).toBe(true);
      const gridBlockId = String(badGrid.structuredContent!.blockId);
      hash = String(badGrid.structuredContent!.hash);

      // Query string suffix (?v=2) and directory path (./assets/images) must fail media.asset-missing.
      const badQueryAndDir = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId: gridBlockId,
            props: {
              columns: 2,
              images: [
                { src: "./assets/images/ok-1.png?v=2", alt: "Before layout." },
                { src: "./assets/images", alt: "After layout." },
              ],
            },
          },
        ],
      });
      expect(badQueryAndDir.structuredContent?.ok).toBe(false);
      expect((badQueryAndDir.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "media.asset-missing",
      );
      hash = String(badQueryAndDir.structuredContent!.hash);

      const goodGrid = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId: gridBlockId,
            props: {
              columns: 2,
              images: [
                { src: "./assets/images/ok-1.png", alt: "Before layout." },
                { src: "./assets/images/ok-2.png", alt: "After layout." },
              ],
            },
          },
        ],
      });
      expect(goodGrid.structuredContent?.ok).toBe(true);
      hash = String(goodGrid.structuredContent!.hash);

      // 3) Video with bad URL scheme gates on media.video-url-scheme and pushes <video_card>.
      const badVid = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        parentId: "root",
        index: 3,
        type: "video",
        props: { url: "ftp://example.com/clip.mp4" },
        task_id: taskId,
      });
      expect(badVid.structuredContent?.ok).toBe(false);
      expect((badVid.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "media.video-url-scheme",
      );
      expect(badVid.content.some((c) => c.type === "text" && c.text.includes("<video_card>"))).toBe(true);
      const vidBlockId = String(badVid.structuredContent!.blockId);
      hash = String(badVid.structuredContent!.hash);

      const goodVid = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "updateBlock", blockId: vidBlockId, props: { url: "https://www.youtube.com/watch?v=YE7VzlLtp-4" } }],
      });
      expect(goodVid.structuredContent?.ok).toBe(true);
      hash = String(goodVid.structuredContent!.hash);

      // 4) App-embed with localhost URL and ?params gates on app-missing + params-prefix and pushes <app_embed_card>.
      const badEmbed = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        parentId: "root",
        index: 4,
        type: "app-embed",
        props: { app: "http://localhost:4000", params: "?mode=v4" },
        task_id: taskId,
      });
      expect(badEmbed.structuredContent?.ok).toBe(false);
      const embedIssues = (badEmbed.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(embedIssues).toContain("media.app-embed-app-missing");
      expect(embedIssues).toContain("media.app-embed-params-prefix");
      expect(badEmbed.content.some((c) => c.type === "text" && c.text.includes("<app_embed_card>"))).toBe(true);
      const embedBlockId = String(badEmbed.structuredContent!.blockId);
      hash = String(badEmbed.structuredContent!.hash);

      const goodEmbed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-media",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "updateBlock", blockId: embedBlockId, props: { app: "scene", view: "desk", params: "mode=v4" } }],
      });
      expect(goodEmbed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-media",
        task_id: taskId,
      });
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisory).toContain("media.image-alt-generic");
      expect(advisory).toContain("media.image-grid-label-missing");
      expect(advisory).not.toContain("media.video-title-missing");
      expect(advisory).toContain("media.app-embed-title-missing");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("pre-existing missing asset on an untouched legacy image block never blocks unrelated prose edits or docs_check", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp15-legacy-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(join(docsDir, "10-legacy"), { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyMedia" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyMedia",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(docsDir, "10-legacy/doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-media",
        title: "Legacy Media Page",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "img1", "mock", "clip"] },
          p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Original paragraph." }], children: [] },
          mock: { id: "mock", type: "html", props: { html: "<p>Ready</p>", title: "Old mock", caption: "Old note" }, children: [] },
          clip: { id: "clip", type: "video", props: { url: "https://example.com/v.mp4", title: "Old clip" }, children: [] },
          img1: {
            id: "img1",
            type: "image",
            props: { src: "./assets/images/never-uploaded.png", alt: "Legacy screenshot of the sidebar." },
            children: [],
          },
        },
      }),
    );

    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });
    try {
      const caps = await service.call(workspace, "docs_capabilities", {});
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);
      const read = await service.call(workspace, "docs_read", { project: projectId, path: "10-legacy" });

      const markdown = String(read.structuredContent!.markdown);
      expect(markdown).toContain("```html-embed");
      expect(markdown).toContain("<p>Ready</p>");
      expect(markdown).toContain("https://example.com/v.mp4");
      for (const label of ["Old mock", "Old note", "Old clip"]) expect(markdown).not.toContain(label);

      const edit = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-legacy",
        blockId: "p1",
        expected_hash: String(read.structuredContent!.hash),
        markdown: "Updated prose on the legacy page.",
        task_id: taskId,
      });
      expect(edit.structuredContent?.ok).toBe(true);
      const saved = JSON.parse(readFileSync(join(docsDir, "10-legacy/doc.json"), "utf8"));
      expect(saved.blocks.mock.props).toMatchObject({ title: "Old mock", caption: "Old note" });
      expect(saved.blocks.clip.props.title).toBe("Old clip");

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-legacy",
        task_id: taskId,
      });
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = (checked.structuredContent?.advisory as Array<{ check: string; block: string }>) ?? [];
      expect(advisory.some((a) => a.check === "media.asset-missing" && a.block === "img1")).toBe(true);

      // Adding a new image block with the SAME missing src as untouched legacy img1 must blame the new block, not img1.
      const dupMissing = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-legacy",
        expected_hash: String(edit.structuredContent!.hash),
        parentId: "root",
        index: 0,
        type: "image",
        props: { src: "./assets/images/never-uploaded.png", alt: "Duplicate reference to missing file." },
        task_id: taskId,
      });
      const newBlockId = String(dupMissing.structuredContent!.blockId);
      expect(dupMissing.structuredContent?.ok).toBe(false);
      const dupIssues = (dupMissing.structuredContent?.issues as Array<{ check: string; block: string }>) ?? [];
      expect(dupIssues).toContainEqual(expect.objectContaining({ check: "media.asset-missing", block: newBlockId }));
      expect(dupIssues.some((i) => i.block === "img1")).toBe(false);

      // Referencing ./doc.json (outside served assets/ folders) must fail media.asset-missing even though doc.json exists on disk.
      const docJsonRef = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-legacy",
        expected_hash: String(dupMissing.structuredContent!.hash),
        parentId: "root",
        index: 0,
        type: "image",
        props: { src: "./doc.json", alt: "Attempting to load doc.json as an image." },
        task_id: taskId,
      });
      const docJsonBlockId = String(docJsonRef.structuredContent!.blockId);
      expect(docJsonRef.structuredContent?.ok).toBe(false);
      const docJsonIssues = (docJsonRef.structuredContent?.issues as Array<{ check: string; block: string }>) ?? [];
      expect(docJsonIssues).toContainEqual(expect.objectContaining({ check: "media.asset-missing", block: docJsonBlockId }));
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
