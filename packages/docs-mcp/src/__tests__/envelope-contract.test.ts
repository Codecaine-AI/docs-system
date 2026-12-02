import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Value } from "@sinclair/typebox/value";
import {
  AgentMutationEnvelopeSchema,
  DocsCheckEnvelopeSchema,
  type DocDocument,
} from "@codecaine-ai/docs-model";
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
      expect(Value.Check(AgentMutationEnvelopeSchema, created.structuredContent)).toBe(true);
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
      expect(Value.Check(AgentMutationEnvelopeSchema, withIssue.structuredContent)).toBe(true);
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
        expect(Value.Check(AgentMutationEnvelopeSchema, res.structuredContent)).toBe(true);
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
      expect(Value.Check(DocsCheckEnvelopeSchema, checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = checked.structuredContent?.advisory as Array<{ check: string; block: string }> | undefined;
      expect(advisory?.some((i) => i.check === "writing.semicolon" && i.block === blockId)).toBe(true);
    } finally {
      rmSync(docsRoot, { recursive: true, force: true });
    }
  });
});
