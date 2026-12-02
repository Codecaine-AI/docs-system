import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RenderRegistry,
  createDefaultRenderRegistry,
} from "@codecaine-ai/docs-server/render-registry";
import { createDocsTools } from "../tools";
import { LazyChromiumRenderer } from "../chromium-renderer";

describe("RenderRegistry (cp2)", () => {
  test("fails open on renderer error and budget overrun, logging the reason", async () => {
    const logs: string[] = [];
    const registry = new RenderRegistry();
    registry.register("broken", async () => {
      throw new Error("boom");
    });
    registry.register("slow", async () => {
      await new Promise((r) => setTimeout(r, 200));
      return { data: "abc", mimeType: "image/png", width: 10, height: 10 };
    });

    const errResult = await registry.renderBlock(
      { blockId: "b1", blockType: "broken" },
      { budgetMs: 50, logger: (m) => logs.push(m) },
    );
    expect(errResult).toBeNull();
    expect(logs.some((m) => m.includes("b1") && m.includes("boom"))).toBe(true);

    const slowResult = await registry.renderBlock(
      { blockId: "b2", blockType: "slow" },
      { budgetMs: 30, logger: (m) => logs.push(m) },
    );
    expect(slowResult).toBeNull();
    expect(logs.some((m) => m.includes("b2") && m.includes("budget exceeded"))).toBe(true);
  });

  test("renders sequence, canvas, html, and overflowing table to PNGs; skips normal text", async () => {
    const docsRoot = mkdtempSync(join(tmpdir(), "docs-render-registry-"));
    const sampleDir = process.env.CP2_SAMPLE_DIR;
    if (sampleDir) mkdirSync(sampleDir, { recursive: true });
    const chromium = new LazyChromiumRenderer({ idleMs: 5_000 });
    try {
      const registry = createDefaultRenderRegistry();
      registry.register("html", async (input) => {
        const block = input.doc?.blocks[input.blockId];
        return block ? chromium.renderBlockPreview(block) : null;
      });
      registry.register("structured-table", async (input) => {
        if (!input.issues?.some((i) => i.block === input.blockId && i.check.startsWith("layout."))) {
          return null;
        }
        const block = input.doc?.blocks[input.blockId];
        return block ? chromium.renderBlockPreview(block) : null;
      });

      const tools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        renderRegistry: registry,
        renderBudgetMs: 10_000,
      });
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx = { taskId: "task-cp2" };

      const created = await byName.get("docs_create")!.execute(
        { project: "p", path: "10-visuals", title: "Visuals", expected_absent: true },
        ctx,
      );
      let hash = String(created.structuredContent!.hash);

      // 1. Normal text write: fast, no image
      const t0 = performance.now();
      const textRes = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          parentId: "root",
          index: 0,
          type: "paragraph",
          markdown: "Short opening paragraph.",
        },
        ctx,
      );
      const textMs = performance.now() - t0;
      expect(textRes.content.filter((c) => c.type === "image")).toHaveLength(0);
      expect(textMs).toBeLessThan(500);
      hash = String(textRes.structuredContent!.hash);

      // 2. HTML block write: returns PNG after "block: <id>" text item
      const htmlRes = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          parentId: "root",
          index: 1,
          type: "html",
          props: {
            html: `<div style="padding:16px;background:#161922;color:#e6eaf2;border:1px solid #34d399;border-radius:8px;font-family:sans-serif"><b>HTML Block Sample</b><p style="margin:6px 0 0;color:#9aa4b8">Rendered by lazy Chromium in cp2.</p></div>`,
          },
        },
        ctx,
      );
      const htmlImg = htmlRes.content.find((c) => c.type === "image");
      expect(htmlImg).toBeDefined();
      expect(htmlRes.content.some((c) => c.type === "text" && c.text.startsWith("block: "))).toBe(true);
      expect(JSON.stringify(htmlRes.structuredContent)).not.toContain("iVBOR");
      if (sampleDir && htmlImg && htmlImg.type === "image") {
        writeFileSync(join(sampleDir, "html-block.png"), Buffer.from(htmlImg.data, "base64"));
      }
      hash = String(htmlRes.structuredContent!.hash);

      // 3. Overflowing structured-table: triggers layout.table-fit and returns PNG
      const tableRes = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          parentId: "root",
          index: 2,
          type: "structured-table",
          props: {
            title: "Wide Overflowing Table",
            columns: ["EndpointPath", "Method", "AuthHeader", "RateLimitPolicy", "ResponseEnvelope", "RetryStrategy", "OwnerTeam"],
            rows: [[
              "/v2/workspaces/{workspaceId}/projects/{projectId}/documents/{docPath}/revisions",
              "POST",
              "Authorization: Bearer <token>",
              "1000 req/min burst 200",
              "AgentMutationEnvelope<ContinuationTokens>",
              "Exponential backoff 200ms..5s",
              "Core Docs Platform",
            ]],
          },
        },
        ctx,
      );
      const tableImg = tableRes.content.find((c) => c.type === "image");
      expect(tableImg).toBeDefined();
      if (sampleDir && tableImg && tableImg.type === "image") {
        writeFileSync(join(sampleDir, "overflow-table.png"), Buffer.from(tableImg.data, "base64"));
      }
      hash = String(tableRes.structuredContent!.hash);

      // 4. Canvas sidecar + edit: returns PNG via static SVG + resvg
      const canvasCreate = await byName.get("docs_component_create")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          component: "canvas",
          src: "./assets/canvases/arch.canvas.json",
          document: {
            schemaVersion: 1,
            id: "arch",
            mode: "diagram",
            objects: [
              { id: "a", type: "process", text: "Write Tool", geometry: { x: 48, y: 48, width: 192, height: 80 } },
              { id: "b", type: "process", text: "Rules Gate", geometry: { x: 300, y: 48, width: 192, height: 80 } },
            ],
            connections: [],
            links: [],
            annotations: [],
          },
        },
        ctx,
      );
      expect(canvasCreate.isError).toBeUndefined();
      const canvasCompHash = String(canvasCreate.structuredContent!.component_hash);
      const canvasInsert = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          parentId: "root",
          index: 3,
          type: "canvas",
          props: { src: "./assets/canvases/arch.canvas.json" },
        },
        ctx,
      );
      hash = String(canvasInsert.structuredContent!.hash);
      const canvasBlockId = String(canvasInsert.structuredContent!.blockId);
      const canvasRead = await byName.get("docs_component_read")!.execute(
        { project: "p", path: "10-visuals", blockId: canvasBlockId },
        ctx,
      );
      const canvasEdit = await byName.get("docs_canvas_add_object")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: String(canvasRead.structuredContent!.doc_hash),
          expected_component_hash: String(canvasRead.structuredContent!.hash),
          blockId: canvasBlockId,
          params: {
            object: { id: "c", type: "process", text: "Envelope", geometry: { x: 552, y: 48, width: 192, height: 80 } },
          },
        },
        ctx,
      );
      const canvasImg = canvasEdit.content.find((c) => c.type === "image");
      expect(canvasImg).toBeDefined();
      if (sampleDir && canvasImg && canvasImg.type === "image") {
        writeFileSync(join(sampleDir, "canvas-block.png"), Buffer.from(canvasImg.data, "base64"));
      }

      // 5. Sequence sidecar + edit: returns PNG via resvg
      const seqCreate = await byName.get("docs_component_create")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          component: "sequence",
          src: "./assets/sequences/flow.sequence.json",
          document: {
            version: 1,
            id: "flow",
            title: "Write Flow",
            style: {},
            participants: [
              { id: "agent", name: "Agent", kind: "actor" },
              { id: "gate", name: "Gate", kind: "participant" },
            ],
            items: [{ kind: "message", id: "m1", from: "agent", to: "gate", line: "sync", text: "write" }],
          },
        },
        ctx,
      );
      expect(seqCreate.isError).toBeUndefined();
      const seqCompHash = String(seqCreate.structuredContent!.component_hash);
      const seqInsert = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: hash,
          parentId: "root",
          index: 4,
          type: "sequence",
          props: { src: "./assets/sequences/flow.sequence.json" },
        },
        ctx,
      );
      hash = String(seqInsert.structuredContent!.hash);
      const seqBlockId = String(seqInsert.structuredContent!.blockId);
      const seqRead = await byName.get("docs_component_read")!.execute(
        { project: "p", path: "10-visuals", blockId: seqBlockId },
        ctx,
      );
      const seqEdit = await byName.get("docs_sequence_set_program")!.execute(
        {
          project: "p",
          path: "10-visuals",
          expected_hash: String(seqRead.structuredContent!.doc_hash),
          expected_component_hash: String(seqRead.structuredContent!.hash),
          blockId: seqBlockId,
          params: {
            program: "participant 1 text=Agent kind=actor\nparticipant 2 text=Gate kind=participant\n\nseq\n  1 > 2 text=docs_apply_ops\n  2 --> 1 text=AgentMutationEnvelope\n",
          },
        },
        ctx,
      );
      const seqImg = seqEdit.content.find((c) => c.type === "image");
      expect(seqImg).toBeDefined();
      if (sampleDir && seqImg && seqImg.type === "image") {
        writeFileSync(join(sampleDir, "sequence-block.png"), Buffer.from(seqImg.data, "base64"));
      }
    } finally {
      await chromium.close();
      rmSync(docsRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
