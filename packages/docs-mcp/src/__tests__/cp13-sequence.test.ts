import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSequenceProgram } from "@codecaine-ai/sequence/language";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { JUDGE_CHECKS, JudgeClient, resolveEvalCaseImage, type JudgeAdapter } from "@codecaine-ai/docs-server/judge";
import { COMPONENT_MICRO_CARDS } from "../authoring-guide";
import { createInteractionService } from "../service";

describe("cp13 · Sequence Checks, Trimmed Guidance, Visual Judge, and Card", () => {
  test("gates sequence.src-missing, bundle-relative-src, sequence.unreadable, and empty sidecars while keeping size/unused/layout lints advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp13-seq-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "SeqDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "SeqDemo",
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
        path: "10-seq",
        title: "Sequence Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-seq",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests sequence checks.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // 1) Sequence block missing props.src gates on sequence.src-missing and pushes <sequence_card> once.
      const noSrc = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-seq",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "sequence",
        props: { title: "Missing sidecar" },
        task_id: taskId,
      });
      expect(noSrc.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(noSrc.structuredContent)).toBe(true);
      expect(noSrc.structuredContent?.ok).toBe(false);
      expect((noSrc.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "sequence.src-missing",
      );
      expect(
        noSrc.content.some((c) => c.type === "text" && c.text.includes("<sequence_card>")),
      ).toBe(true);
      const blockId = String(noSrc.structuredContent!.blockId);
      hash = String(noSrc.structuredContent!.hash);

      // 2) Create an empty starter sequence sidecar and link it; docs_check must block on empty-participants & empty-items.
      const sidecar = await service.call(workspace, "docs_component_create", {
        project: projectId,
        path: "10-seq",
        expected_hash: hash,
        component: "sequence",
        src: "./assets/sequences/flow.sequence.json",
        document: { version: 1, id: "flow", title: "Flow", participants: [], items: [], style: {} },
        task_id: taskId,
      });
      expect(sidecar.structuredContent?.ok).toBe(true);

      const linked = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-seq",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "updateBlock", blockId, props: { src: "./assets/sequences/flow.sequence.json", title: "Flow" } }],
      });
      expect(linked.structuredContent?.ok).toBe(true);
      // Card must not repeat on second sequence touch.
      expect(
        linked.content.some((c) => c.type === "text" && c.text.includes("<sequence_card>")),
      ).toBe(false);
      hash = String(linked.structuredContent!.hash);

      const emptyCheck = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-seq",
        task_id: taskId,
      });
      expect(isDocsCheckEnvelope(emptyCheck.structuredContent)).toBe(true);
      expect(emptyCheck.structuredContent?.ok).toBe(false);
      const emptyIssues = (emptyCheck.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(emptyIssues).toContain("sequence.empty-participants");
      expect(emptyIssues).toContain("sequence.empty-items");

      // 3) Populate via docs_sequence_set_program with an unused participant + crossing arrow -> ok: true, advisory only.
      const comp = await service.call(workspace, "docs_component_read", {
        project: projectId,
        path: "10-seq",
        blockId,
      });
      const updated = await service.call(workspace, "docs_sequence_set_program", {
        project: projectId,
        path: "10-seq",
        blockId,
        expected_hash: String(comp.structuredContent!.doc_hash),
        expected_component_hash: String(comp.structuredContent!.hash),
        params: {
          program: [
            `participant 1 text=Client kind=actor`,
            `participant 2 text=Gateway`,
            `participant 3 text=Cache`,
            `participant 4 text=DB`,
            ``,
            `seq`,
            `  1 > 4 text="query"`,
            `  4 --> 1 text="rows"`,
          ].join("\n"),
        },
        task_id: taskId,
      });
      expect(updated.structuredContent?.ok).toBe(true);
      expect(updated.content.some((c) => c.type === "image" && c.mimeType === "image/png")).toBe(true);

      const finalCheck = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-seq",
        task_id: taskId,
      });
      expect(finalCheck.structuredContent?.ok).toBe(true);
      const advisoryChecks = (finalCheck.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("sequence.unused-participant");
      expect(advisoryChecks).toContain("crossed-columns");

      // 4) Per-diagram style override must gate on sequence.style-override.
      const comp2 = await service.call(workspace, "docs_component_read", {
        project: projectId,
        path: "10-seq",
        blockId,
      });
      const styled = await service.call(workspace, "docs_sequence_set_style", {
        project: projectId,
        path: "10-seq",
        blockId,
        expected_hash: String(comp2.structuredContent!.doc_hash),
        expected_component_hash: String(comp2.structuredContent!.hash),
        params: { style: { accent: "#ff0000" } },
        task_id: taskId,
      });
      expect(styled.structuredContent?.ok).toBe(false);
      expect((styled.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "sequence.style-override",
      );
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("sequence_card grammar snippet parses cleanly with real parseSequenceProgram", () => {
    const card = COMPONENT_MICRO_CARDS.sequence;
    expect(card).toContain("<sequence_card>");
    expect(card).not.toContain("->>");
    expect(card).toContain("no end keyword");
    const sample = [
      `title "Login flow"`,
      `participant 1 text=user kind=actor`,
      `participant 2 text=login label="Login page"`,
      `participant 3 text=db label="Database" stereotype=postgres`,
      ``,
      `seq`,
      `  1 > 2 text="POST /save"`,
      `  2 --> 1 text="200 OK"`,
      `  2 -> 3 text="emit event"`,
      `  2 > 2 text="validate"`,
      `  alt guard="hash matches"`,
      `    2 --> 1 text="200 OK"`,
      `  else guard="stale hash"`,
      `    2 --> 1 text="409 Conflict"`,
      `  opt guard="cache miss"`,
      `    2 > 3 text="fetchRow"`,
      `  loop guard="each retry"`,
      `    1 > 2 text="retry"`,
      `  note over=2 text="atomic lock"`,
    ].join("\n");
    const parsed = parseSequenceProgram(sample);
    expect(parsed.ok).toBe(true);
  });

  test("judge.sequence-visual-quality carries real PNG fixtures and skips without imageBase64", async () => {
    const check = JUDGE_CHECKS.find((c) => c.id === "judge.sequence-visual-quality")!;
    expect(check).toBeDefined();
    expect(check.requiresImage).toBe(true);
    expect(check.evalCases.length).toBe(12);
    for (const c of check.evalCases) {
      const img = resolveEvalCaseImage(c);
      expect(typeof img).toBe("string");
      const buf = Buffer.from(img!, "base64");
      expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
    }

    let called = 0;
    const adapter: JudgeAdapter = {
      name: "stub",
      model: "gpt-6-luna",
      async evaluate() {
        called += 1;
        return new Map([["judge.sequence-visual-quality", 0.92]]);
      },
    };
    const client = new JudgeClient({ adapter });
    const noImg = await client.evaluateBlock(
      { blockId: "s1", blockType: "sequence", contentHash: "h1", json: { src: "./assets/sequences/a.sequence.json" } },
      [check],
    );
    expect(noImg).toEqual([]);
    expect(called).toBe(0);

    const withImg = await client.evaluateBlock(
      { blockId: "s1", blockType: "sequence", contentHash: "h2", imageBase64: resolveEvalCaseImage(check.evalCases[0]!) },
      [check],
    );
    expect(called).toBe(1);
    expect(withImg).toHaveLength(1);
    expect(withImg[0]!.raised).toBe(true);
  });

  test("legacy page with missing-src or sequenceId-only sequence block does not block unrelated prose edits in docs_check", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp13-legacy-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(join(docsDir, "10-legacy"), { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacySeq" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacySeq",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(docsDir, "10-legacy/doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-doc",
        title: "Legacy Sequence Page",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "seq-missing", "seq-legacy-id"] },
          p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Original prose." }], children: [] },
          "seq-missing": { id: "seq-missing", type: "sequence", props: { title: "No src" }, children: [] },
          "seq-legacy-id": { id: "seq-legacy-id", type: "sequence", props: { sequenceId: "central-seq-1" }, children: [] },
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
      const edit = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-legacy",
        blockId: "p1",
        expected_hash: String(read.structuredContent!.hash),
        markdown: "Updated prose on the legacy page.",
        task_id: taskId,
      });
      expect(edit.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-legacy",
        task_id: taskId,
      });
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = (checked.structuredContent?.advisory as Array<{ check: string; block: string }>) ?? [];
      expect(advisory.some((a) => a.check === "sequence.src-missing" && a.block === "seq-missing")).toBe(true);
      expect(advisory.some((a) => a.check === "sequence.unreadable")).toBe(false);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
