import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  isAgentMutationEnvelope,
  isDocsCheckEnvelope,
  type DocDocument,
} from "@codecaine-ai/docs-model";
import { JUDGE_CHECKS, JudgeClient, type JudgeAdapter, type JudgeBlockInput, type JudgeCheck } from "@codecaine-ai/docs-server/judge";
import { RenderRegistry } from "@codecaine-ai/docs-server/render-registry";
import { createDocsTools, type TaskBaselines } from "../tools";
import { createInteractionService } from "../service";

function memoryBaselines<T = DocDocument | null>(): TaskBaselines<T> {
  const map = new Map<string, T>();
  return {
    get: (taskId, key) => map.get(`${taskId}::${key}`),
    set: (taskId, key, doc) => { map.set(`${taskId}::${key}`, doc); },
  };
}

describe("AgentMutationEnvelope contract", () => {
  test("every mutating tool declares outputSchema and service.listTools forwards it", () => {
    const tools = createDocsTools({
      resolveProject: async () => ({ id: "p", docsRoot: tmpdir() }),
    });
    const mutating = tools.filter((t) => t.mutating);
    expect(mutating.length).toBeGreaterThan(10);
    for (const tool of mutating) {
      expect(tool.outputSchema).toBeDefined();
    }
    const checkTool = tools.find((t) => t.name === "docs_check");
    expect(checkTool?.outputSchema).toBeDefined();

    const service = createInteractionService({ watchFs: false, judgmentEngine: null, managed: true, env: { CODECAINE_DOCS_BUILD: "test" } });
    const listed = service.listTools();
    for (const tool of mutating) {
      const entry = listed.find((t) => t.name === tool.name) as { outputSchema?: unknown } | undefined;
      expect(entry?.outputSchema).toBeDefined();
    }
    const listedCheck = listed.find((t) => t.name === "docs_check") as { outputSchema?: unknown } | undefined;
    expect(listedCheck?.outputSchema).toBeDefined();
  });

  test("clean write, saved-with-issues, stale-hash refusal, 3-tries stop rule, and docs_check advisory", async () => {
    const docsRoot = mkdtempSync(join(tmpdir(), "docs-envelope-contract-"));
    try {
      const baselines = memoryBaselines();
      const tools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        taskBaselines: baselines,
        judgmentEngine: undefined,
      });
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx = { taskId: "task-1" };

      // 1. Clean create
      const created = await byName.get("docs_create")!.execute(
        { project: "p", path: "10-intro", title: "Intro", expected_absent: true },
        ctx,
      );
      expect(created.isError).toBeUndefined();
      expect(created.structuredContent?.ok).toBe(true);
      expect(created.structuredContent?.issues).toBeUndefined();
      expect(isAgentMutationEnvelope(created.structuredContent)).toBe(true);
      const hash1 = String(created.structuredContent!.hash);

      // 2. Saved-with-issues: write a semicolon (gated STE rule writing.semicolon)
      const withIssue = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-intro",
          expected_hash: hash1,
          parentId: "root",
          index: 0,
          type: "paragraph",
          markdown: "First sentence; second sentence.",
        },
        ctx,
      );
      expect(withIssue.isError).toBeUndefined();
      expect(withIssue.structuredContent?.ok).toBe(false);
      expect(Array.isArray(withIssue.structuredContent?.issues)).toBe(true);
      expect(isAgentMutationEnvelope(withIssue.structuredContent)).toBe(true);
      const hash2 = String(withIssue.structuredContent!.hash);
      const blockId = String(withIssue.structuredContent!.blockId);
      expect(hash2).not.toBe(hash1);

      // 3. Stale-hash refusal sets isError: true and saves nothing
      const refused = await byName.get("docs_write_text")!.execute(
        {
          project: "p",
          path: "10-intro",
          expected_hash: hash1,
          blockId,
          markdown: "Should fail.",
        },
        ctx,
      );
      expect(refused.isError).toBe(true);
      expect(refused.structuredContent?.ok).toBe(false);

      // 4. 3-tries stop rule: 2 more writes leaving the same semicolon open -> write 4 suppresses it
      const texts = [
        "",
        "",
        "Read the file; save the file.",
        "Read the page; save the page.",
        "Read the list; save the list.",
      ];
      let currentHash = hash2;
      for (let attempt = 2; attempt <= 4; attempt++) {
        const res = await byName.get("docs_write_text")!.execute(
          {
            project: "p",
            path: "10-intro",
            expected_hash: currentHash,
            blockId,
            markdown: texts[attempt]!,
          },
          ctx,
        );
        expect(res.isError).toBeUndefined();
        expect(isAgentMutationEnvelope(res.structuredContent)).toBe(true);
        currentHash = String(res.structuredContent!.hash);
        if (attempt <= 3) {
          expect(res.structuredContent?.ok).toBe(false);
        } else {
          // 4th write: suppressed from write reply so ok becomes true
          expect(res.structuredContent?.ok).toBe(true);
          expect(res.structuredContent?.issues).toBeUndefined();
        }
      }

      // 5. docs_check lists the suppressed issue in advisory, not blocking issues
      const checked = await byName.get("docs_check")!.execute(
        { project: "p", path: "10-intro" },
        ctx,
      );
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = checked.structuredContent?.advisory as Array<{ check: string; block: string }> | undefined;
      expect(advisory?.some((i) => i.check === "writing.semicolon" && i.block === blockId)).toBe(true);
    } finally {
      rmSync(docsRoot, { recursive: true, force: true });
    }
  });

  test("MCP client that calls listTools() accepts structured refusals on stale writes without -32602", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-mcp-schema-refusal-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(join(docsDir, "page"), { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "RefusalCheck" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({ schemaVersion: 1, id: "root", title: "RefusalCheck", root: "root", blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } } }),
    );
    writeFileSync(
      join(docsDir, "page/doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "page",
        title: "Page",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
          p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: "Initial." }] },
        },
      }),
    );

    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      judgeClient: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });
    const server = new Server({ name: "docs-test", version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: service.listTools() as any }));
    server.setRequestHandler(CallToolRequestSchema, async (req) => service.call(workspace, req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>) as any);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "schema-qa", version: "1.0.0" });
    try {
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
      // Populate client outputSchema validator cache.
      const listed = await client.listTools();
      expect(listed.tools.some((t) => t.name === "docs_write_text" && t.outputSchema)).toBe(true);

      const caps = (await client.callTool({ name: "docs_capabilities", arguments: {} })).structuredContent as any;
      const project = caps.projects[0].id as string;
      const begun = (await client.callTool({ name: "docs_begin", arguments: {} })).structuredContent as any;

      // Stale hash refusal must return isError: true with structuredContent, NOT throw MCP -32602.
      const stale = await client.callTool({
        name: "docs_write_text",
        arguments: {
          task_id: begun.task_id,
          project,
          path: "page",
          blockId: "p",
          expected_hash: "stale-hash-value",
          markdown: "Should refuse.",
        },
      });
      expect(stale.isError).toBe(true);
      expect((stale.structuredContent as any)?.ok).toBe(false);
      expect(typeof (stale.structuredContent as any)?.detail).toBe("string");

      // Missing-task refusal on docs_check must also validate cleanly.
      const badCheck = await client.callTool({
        name: "docs_check",
        arguments: { project, path: "page", task_id: "unknown-task" },
      });
      expect(badCheck.isError).toBe(true);
      expect((badCheck.structuredContent as any)?.ok).toBe(false);
    } finally {
      await client.close();
      await server.close();
      service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("JudgeClient runs on writes and docs_check with rendered PNGs for visual checks and shape-in-prose", async () => {
    const docsRoot = mkdtempSync(join(tmpdir(), "docs-judge-wiring-"));
    try {
      const seenCalls: Array<{ blockId: string; blockType: string; checks: string[]; hasImage: boolean }> = [];
      const fakeAdapter: JudgeAdapter = {
        name: "fake",
        model: "fake-judge",
        async evaluate(input: { block: JudgeBlockInput; checks: readonly JudgeCheck[] }) {
          seenCalls.push({
            blockId: input.block.blockId,
            blockType: input.block.blockType,
            checks: input.checks.map((c) => c.id),
            hasImage: Boolean(input.block.imageBase64),
          });
          const out = new Map<string, number>();
          for (const c of input.checks) out.set(c.id, 0.92);
          return out;
        },
      };
      const fakeRenderRegistry = new RenderRegistry();
      fakeRenderRegistry.register("html", async () => ({
        data: Buffer.from("fake-png-bytes").toString("base64"),
        mimeType: "image/png",
        width: 100,
        height: 50,
      }));
      const gatedShapeCheck: JudgeCheck = {
        ...JUDGE_CHECKS.find((c) => c.id === "judge.shape-in-prose")!,
        mode: "gate",
      };
      const htmlVisualCheck = JUDGE_CHECKS.find((c) => c.id === "judge.html-visual-quality")!;
      const baselines = memoryBaselines();
      const tools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        taskBaselines: baselines,
        renderRegistry: fakeRenderRegistry,
        judgeClient: new JudgeClient({ adapter: fakeAdapter }),
        judgeChecks: [gatedShapeCheck, htmlVisualCheck],
      });
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx = { taskId: "task-judge" };

      const created = await byName.get("docs_create")!.execute(
        { project: "p", path: "10-judged", title: "Judged", expected_absent: true },
        ctx,
      );
      let hash = String(created.structuredContent!.hash);

      // 1. Insert prose block: gated shape-in-prose raises blocking issue on write.
      const proseWrite = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-judged",
          expected_hash: hash,
          parentId: "root",
          index: 0,
          type: "paragraph",
          markdown: "Step one calls the parser, step two checks rules, and step three writes the file.",
        },
        ctx,
      );
      expect(proseWrite.structuredContent?.ok).toBe(false);
      expect((proseWrite.structuredContent?.issues as Array<{ check: string }>).some((i) => i.check === "judge.shape-in-prose")).toBe(true);
      hash = String(proseWrite.structuredContent!.hash);

      // 2. Insert HTML block: rendered PNG is passed to judge.html-visual-quality, reported in docs_check advisory.
      const htmlWrite = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-judged",
          expected_hash: hash,
          parentId: "root",
          index: 1,
          type: "html",
          props: { title: "Preview Card", html: '<svg width="100" height="40"><rect width="100" height="40" fill="#222"/></svg>' },
        },
        ctx,
      );
      const htmlBlockId = String(htmlWrite.structuredContent!.blockId);
      expect(seenCalls.some((c) => c.blockId === htmlBlockId && c.checks.includes("judge.html-visual-quality") && c.hasImage)).toBe(true);

      const checked = await byName.get("docs_check")!.execute({ project: "p", path: "10-judged" }, ctx);
      const advisory = (checked.structuredContent?.advisory as Array<{ check: string; block: string }>) ?? [];
      expect(advisory.some((a) => a.check === "judge.html-visual-quality" && a.block === htmlBlockId)).toBe(true);

      // 3. Persistent gated Judge finding suppresses after 3 failed writes (single TryTracker pass, no reset ping-pong).
      const pBlockId = String(proseWrite.structuredContent!.blockId);
      let curHash = String(htmlWrite.structuredContent!.hash);
      for (let attempt = 2; attempt <= 4; attempt++) {
        const res = await byName.get("docs_write_text")!.execute(
          {
            project: "p",
            path: "10-judged",
            expected_hash: curHash,
            blockId: pBlockId,
            markdown: `Draft ${attempt} says step one parses, step two validates, and step three saves.`,
          },
          ctx,
        );
        curHash = String(res.structuredContent!.hash);
        if (attempt <= 3) {
          expect(res.structuredContent?.ok).toBe(false);
        } else {
          expect(res.structuredContent?.ok).toBe(true);
          expect(res.structuredContent?.issues).toBeUndefined();
        }
      }
      const checkedAfterSuppress = await byName.get("docs_check")!.execute({ project: "p", path: "10-judged" }, ctx);
      expect(checkedAfterSuppress.structuredContent?.ok).toBe(true);
      const suppressedAdv = (checkedAfterSuppress.structuredContent?.advisory as Array<{ check: string; block: string }>) ?? [];
      expect(suppressedAdv.some((a) => a.check === "judge.shape-in-prose" && a.block === pBlockId)).toBe(true);

      // 4. Editing a Canvas block defers judgment, and writing another block on the SAME page flushes it WITH its rendered sidecar PNG.
      const canvasCheck: JudgeCheck = {
        ...JUDGE_CHECKS.find((c) => c.id === "judge.diagram-readable")!,
        mode: "gate",
      };
      const canvasRenderReg = new RenderRegistry();
      canvasRenderReg.register("canvas", async (input) => (
        input.sidecar
          ? { data: Buffer.from("fake-canvas-png").toString("base64"), mimeType: "image/png", width: 200, height: 100 }
          : null
      ));
      const canvasCalls: Array<{ blockId: string; blockType: string; hasImage: boolean }> = [];
      const canvasTools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        taskBaselines: memoryBaselines(),
        renderRegistry: canvasRenderReg,
        judgeClient: new JudgeClient({
          adapter: {
            name: "fake-canvas",
            model: "fake",
            async evaluate(input) {
              canvasCalls.push({
                blockId: input.block.blockId,
                blockType: input.block.blockType,
                hasImage: Boolean(input.block.imageBase64),
              });
              return new Map(input.checks.map((c) => [c.id, 0.95]));
            },
          },
        }),
        judgeChecks: [canvasCheck],
      });
      const cByName = new Map(canvasTools.map((t) => [t.name, t]));
      const cCtx = { taskId: "task-canvas-flush" };
      const cPage = await cByName.get("docs_create")!.execute(
        { project: "p", path: "20-canvas", title: "Canvas Page", expected_absent: true },
        cCtx,
      );
      let cHash = String(cPage.structuredContent!.hash);
      const cSidecar = await cByName.get("docs_component_create")!.execute(
        {
          project: "p",
          path: "20-canvas",
          expected_hash: cHash,
          component: "canvas",
          src: "./assets/canvases/map.canvas.json",
          document: {
            schemaVersion: 1,
            id: "map",
            mode: "diagram",
            objects: [{ id: "a", type: "process", text: "Node A", geometry: { x: 48, y: 48, width: 160, height: 64 } }],
            connections: [],
            links: [],
            annotations: [],
          },
        },
        cCtx,
      );
      const cIns = await cByName.get("docs_insert")!.execute(
        { project: "p", path: "20-canvas", expected_hash: cHash, parentId: "root", index: 0, type: "canvas", props: { src: "./assets/canvases/map.canvas.json" } },
        cCtx,
      );
      const canvasBlockId = String(cIns.structuredContent!.blockId);
      cHash = String(cIns.structuredContent!.hash);
      // Canvas block is part-built: not judged yet.
      expect(canvasCalls.filter((c) => c.blockId === canvasBlockId)).toHaveLength(0);
      // Edit another block on the same page -> flushes canvasBlockId with sidecar loaded and PNG rendered.
      const nextBlock = await cByName.get("docs_insert")!.execute(
        { project: "p", path: "20-canvas", expected_hash: cHash, parentId: "root", index: 1, type: "paragraph", markdown: "Next paragraph." },
        cCtx,
      );
      expect(canvasCalls.some((c) => c.blockId === canvasBlockId && c.blockType === "canvas" && c.hasImage)).toBe(true);
      expect(nextBlock.structuredContent?.ok).toBe(false);
      expect((nextBlock.structuredContent?.issues as Array<{ check: string; block: string }>).some((i) => i.check === "judge.diagram-readable" && i.block === canvasBlockId)).toBe(true);
    } finally {
      rmSync(docsRoot, { recursive: true, force: true });
    }
  });

  test("shared judgeBatchDeadlineMs caps slow multi-block judgment and still returns the saved envelope", async () => {
    const docsRoot = mkdtempSync(join(tmpdir(), "docs-judge-deadline-"));
    try {
      const slowAdapter: JudgeAdapter = {
        name: "slow",
        model: "slow",
        async evaluate(input) {
          await new Promise((r) => setTimeout(r, 250));
          return new Map(input.checks.map((c) => [c.id, 0.95]));
        },
      };
      const tools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        taskBaselines: memoryBaselines(),
        judgeClient: new JudgeClient({ adapter: slowAdapter }),
        judgeChecks: [JUDGE_CHECKS.find((c) => c.id === "judge.shape-in-prose")!],
        judgeBatchDeadlineMs: 120,
      });
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx = { taskId: "task-deadline" };
      const created = await byName.get("docs_create")!.execute(
        { project: "p", path: "10-batch", title: "Batch", expected_absent: true },
        ctx,
      );
      const ops = Array.from({ length: 12 }, (_, i) => ({
        type: "insertBlock" as const,
        blockId: `p-${i}`,
        parentId: "root",
        index: i,
        blockType: "paragraph" as const,
        props: {},
        text: [{ insert: `Paragraph ${i} saved cleanly.` }],
      }));
      const t0 = performance.now();
      const res = await byName.get("docs_apply_ops")!.execute(
        { project: "p", path: "10-batch", expected_hash: String(created.structuredContent!.hash), ops },
        ctx,
      );
      const elapsed = performance.now() - t0;
      expect(res.isError).toBeUndefined();
      expect(typeof res.structuredContent?.hash).toBe("string");
      expect(elapsed).toBeLessThan(500);
    } finally {
      rmSync(docsRoot, { recursive: true, force: true });
    }
  });

  test("bundled managed-runtime starts cleanly and bundled RenderRegistry renders Sequence and Canvas PNGs", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "docs-bundled-runtime-"));
    const packageRoot = join(import.meta.dir, "../..");
    try {
      // 1. Build single-file managed-runtime.ts exactly like supervisor.ts does.
      const builtRuntime = await Bun.build({
        entrypoints: [join(packageRoot, "src/managed-runtime.ts")],
        outdir: join(outDir, "runtime"),
        target: "bun",
        format: "esm",
        packages: "bundle",
        define: { __DOCS_RUNTIME_SOURCES__: JSON.stringify([]) },
      });
      expect(builtRuntime.success).toBe(true);
      const runtimeFile = builtRuntime.outputs[0]!.path;
      const registryPath = join(outDir, "projects.json");
      writeFileSync(registryPath, JSON.stringify({ projects: [] }));

      const proc = Bun.spawn([process.execPath, runtimeFile], {
        env: {
          ...process.env,
          CODECAINE_DOCS_RUNTIME_TOKEN: "bundle-test-token",
          CODECAINE_DOCS_REGISTRY: registryPath,
          CODECAINE_DOCS_BUILD: "bundle-test",
          CODECAINE_DOCS_PACKAGE_ROOT: packageRoot,
          CODECAINE_DOCS_JUDGMENT: "off",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      try {
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let readyLine: any;
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline && !readyLine) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (const line of buffer.split("\n")) {
            if (line.trim().startsWith("{")) {
              try {
                const parsed = JSON.parse(line);
                if (parsed.ready) readyLine = parsed;
              } catch { /* wait for full line */ }
            }
          }
        }
        reader.releaseLock();
        expect(readyLine?.ready).toBe(true);
      } finally {
        proc.kill();
        await proc.exited;
      }

      // 2. Build a single-file bundle that renders Sequence + Canvas PNGs via createDefaultRenderRegistry.
      const entryFile = join(outDir, "render-entry.ts");
      writeFileSync(
        entryFile,
        `
        import { createDefaultRenderRegistry } from ${JSON.stringify(join(packageRoot, "../docs-server/src/render-registry.ts"))};
        const reg = createDefaultRenderRegistry();
        const seqPng = await reg.renderBlock({
          blockId: "s1",
          blockType: "sequence",
          sidecar: {
            version: 1,
            id: "s1",
            title: "Bundled",
            style: {},
            participants: [{ id: "a", name: "A", kind: "actor" }, { id: "b", name: "B", kind: "participant" }],
            items: [{ kind: "message", id: "m1", from: "a", to: "b", line: "sync", text: "ping" }],
          },
        }, { budgetMs: 5000 });
        const canvasPng = await reg.renderBlock({
          blockId: "c1",
          blockType: "canvas",
          sidecar: {
            schemaVersion: 1,
            id: "c1",
            mode: "diagram",
            objects: [{ id: "n1", type: "process", text: "Bundled", geometry: { x: 40, y: 40, width: 160, height: 64 } }],
            connections: [],
            links: [],
            annotations: [],
          },
        }, { budgetMs: 5000 });
        console.log(JSON.stringify({ seqOk: Boolean(seqPng?.data), canvasOk: Boolean(canvasPng?.data) }));
        `,
      );
      const builtRender = await Bun.build({
        entrypoints: [entryFile],
        outdir: join(outDir, "render-bundle"),
        target: "bun",
        format: "esm",
        packages: "bundle",
      });
      expect(builtRender.success).toBe(true);
      const renderProc = Bun.spawn([process.execPath, builtRender.outputs[0]!.path], {
        env: { ...process.env, CODECAINE_DOCS_PACKAGE_ROOT: packageRoot },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(renderProc.stdout).text(),
        new Response(renderProc.stderr).text(),
        renderProc.exited,
      ]);
      expect(exitCode, stderr).toBe(0);
      expect(JSON.parse(stdout.trim())).toEqual({ seqOk: true, canvasOk: true });
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 30_000);
});
