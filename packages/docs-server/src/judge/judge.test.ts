import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readChartSpec, type DocDocument } from "@codecaine-ai/docs-model";
import { chartRasterSvg } from "../render-registry";
import { CHART_FIXTURE_SPECS } from "./fixtures/chart/specs";
import {
  JUDGE_CHECKS,
  JudgeClient,
  OpenAIJudgeAdapter,
  PendingBlockTracker,
  buildJudgeBlockInput,
  evaluateCheck,
  type JudgeAdapter,
  type JudgeCheck,
} from "./index";

describe("Decisions Judge and Eval Harness (cp3)", () => {
  test("every JudgeCheck in JUDGE_CHECKS has version, hysteresis, and tune + held-out evalCases", () => {
    expect(JUDGE_CHECKS.length).toBeGreaterThan(0);
    for (const check of JUDGE_CHECKS) {
      expect(check.version).toBeGreaterThanOrEqual(1);
      expect(check.threshold).toBeGreaterThan(check.clearBelow);
      expect(check.evalCases.length).toBeGreaterThan(0);
      expect(check.evalCases.some((c) => c.split === "tune")).toBe(true);
      expect(check.evalCases.some((c) => c.split === "held-out")).toBe(true);
    }
  });

  test("caches verdicts by (contentHash, version, model) and enforces threshold/clearBelow hysteresis", async () => {
    let calls = 0;
    let nextProb = 0.9;
    const adapter: JudgeAdapter = {
      name: "mock",
      model: "gpt-6-luna",
      async evaluate({ checks }) {
        calls++;
        return new Map(checks.map((c) => [c.id, nextProb]));
      },
    };
    const check: JudgeCheck = { ...JUDGE_CHECKS[0]!, mode: "gate", threshold: 0.85, clearBelow: 0.65 };
    const client = new JudgeClient({ adapter });

    // 1. First call: prob 0.90 >= 0.85 -> raised
    const v1 = await client.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h1", text: "Passive." },
      [check],
    );
    expect(calls).toBe(1);
    expect(v1[0]!.raised).toBe(true);
    expect(v1[0]!.cached).toBe(false);

    // 2. Same contentHash -> cache hit, 0 new adapter calls
    const v2 = await client.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h1", text: "Passive." },
      [check],
    );
    expect(calls).toBe(1);
    expect(v2[0]!.cached).toBe(true);
    expect(v2[0]!.raised).toBe(true);

    // 3. New contentHash with prob 0.72 (between clearBelow 0.65 and threshold 0.85) -> stays raised (hysteresis)
    nextProb = 0.72;
    const v3 = await client.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h2", text: "Still passive." },
      [check],
    );
    expect(calls).toBe(2);
    expect(v3[0]!.raised).toBe(true);

    // 4. New contentHash with prob 0.50 (< clearBelow 0.65) -> clears
    nextProb = 0.5;
    const v4 = await client.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h3", text: "Active." },
      [check],
    );
    expect(calls).toBe(3);
    expect(v4[0]!.raised).toBe(false);
  });

  test("drift demotion moves a gated check to advise when agreement drops", () => {
    const adapter: JudgeAdapter = { name: "mock", model: "gpt-6-luna", async evaluate() { return new Map(); } };
    const client = new JudgeClient({ adapter });
    const check: JudgeCheck = { ...JUDGE_CHECKS[0]!, mode: "gate", minAgreement: 0.85 };

    expect(client.effectiveMode(check)).toBe("gate");
    expect(client.checkDrift(check, 0.72)).toBe(true);
    expect(client.effectiveMode(check)).toBe("advise");
    expect(client.checkDrift(check, 0.90)).toBe(false);
    expect(client.effectiveMode(check)).toBe("gate");
  });

  test("PendingBlockTracker defers part-built canvas blocks across 10 writes until another block or flushAll", () => {
    const tracker = new PendingBlockTracker();
    for (let i = 0; i < 10; i++) {
      expect(tracker.recordTouch("task-1", "canvas-1", "canvas")).toEqual([]);
    }
    expect(tracker.isPending("task-1", "canvas-1")).toBe(true);
    // Moving to another block releases canvas-1
    expect(tracker.recordTouch("task-1", "p-1", "paragraph")).toEqual(["canvas-1"]);
    expect(tracker.isPending("task-1", "canvas-1")).toBe(false);

    // flushAll (docs_check) releases pending canvas blocks
    tracker.recordTouch("task-1", "canvas-2", "canvas");
    expect(tracker.flushAll("task-1")).toEqual(["canvas-2"]);
    expect(tracker.flushAll("task-1")).toEqual([]);
  });

  test("fails open when OPENAI_API_KEY is unset or adapter throws", async () => {
    const logs: string[] = [];
    const noKey = new OpenAIJudgeAdapter({ apiKey: "" });
    expect(noKey.available).toBe(false);
    const clientNoKey = new JudgeClient({ adapter: noKey, logger: (m) => logs.push(m) });
    const vNoKey = await clientNoKey.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h1", text: "Hello." },
      JUDGE_CHECKS,
    );
    expect(vNoKey).toEqual([]);

    const broken: JudgeAdapter = {
      name: "broken",
      model: "gpt-6-luna",
      async evaluate() {
        throw new Error("network down");
      },
    };
    const clientBroken = new JudgeClient({ adapter: broken, logger: (m) => logs.push(m) });
    const vBroken = await clientBroken.evaluateBlock(
      { blockId: "b1", blockType: "paragraph", contentHash: "h1", text: "Hello." },
      JUDGE_CHECKS,
    );
    expect(vBroken).toEqual([]);
    expect(logs.some((m) => m.includes("fail-open") && m.includes("network down"))).toBe(true);
  });

  test("evaluateCheck sweeps tune thresholds and reports held-out agreement", async () => {
    const check = JUDGE_CHECKS[0]!;
    const adapter: JudgeAdapter = {
      name: "mock",
      model: "gpt-6-luna",
      async evaluate({ block }) {
        const c = check.evalCases.find((x) => x.id === block.blockId)!;
        return new Map([[check.id, c.label ? 0.92 : 0.12]]);
      },
    };
    const report = await evaluateCheck(check, adapter);
    expect(report.tuneAgreement).toBe(1);
    expect(report.heldOutAgreement).toBe(1);
    expect(report.meetsBar).toBe(true);
  });

  test("evaluateCheck sends each diagram-readable case its own fixture PNG as its own block type", async () => {
    const check = JUDGE_CHECKS.find((c) => c.id === "judge.diagram-readable")!;
    const seen = new Map<string, { blockType: string; image: string | undefined }>();
    const adapter: JudgeAdapter = {
      name: "mock",
      model: "gpt-6-luna",
      async evaluate({ block }) {
        seen.set(block.blockId, { blockType: block.blockType, image: block.imageBase64 });
        return new Map([[check.id, 0]]);
      },
    };
    await evaluateCheck(check, adapter);
    const sent = check.evalCases.map((c) => [c.id, seen.get(c.id)?.blockType, seen.get(c.id)?.image]);
    const expected = check.evalCases.map((c) => [
      c.id,
      c.id.startsWith("drc-") ? "chart" : "canvas",
      readFileSync(join(import.meta.dir, `fixtures/${c.id.startsWith("drc-") ? "chart" : "canvas"}/${c.id}.png`)).toString("base64"),
    ]);
    expect(sent).toEqual(expected);
    // No two cases share one image.
    expect(new Set(sent.map(([, , image]) => image)).size).toBe(check.evalCases.length);
    // The writing-lints standard: each split holds at least 4 issue and 4 clean cases, here for both canvas and chart.
    for (const split of ["tune", "held-out"] as const) {
      const cases = check.evalCases.filter((c) => c.split === split);
      const shape = {
        split,
        issues: Math.min(cases.filter((c) => c.label).length, 4),
        clean: Math.min(cases.filter((c) => !c.label).length, 4),
        types: [...new Set(cases.map((c) => c.blockType))].sort(),
      };
      expect(shape).toEqual({ split, issues: 4, clean: 4, types: ["canvas", "chart"] });
    }
  });

  test("evaluateCheck refuses an image check whose case has no image, before it scores any case", async () => {
    const check: JudgeCheck = {
      ...JUDGE_CHECKS.find((c) => c.id === "judge.diagram-readable")!,
      evalCases: [
        { id: "with-image", split: "tune", label: false, imageBase64: "iVBORw0KGgo=" },
        { id: "no-image", split: "held-out", label: true, note: "Note only" },
      ],
    };
    let calls = 0;
    const adapter: JudgeAdapter = {
      name: "mock",
      model: "gpt-6-luna",
      async evaluate() {
        calls++;
        return new Map([[check.id, 0]]);
      },
    };
    await expect(evaluateCheck(check, adapter)).rejects.toThrow("eval case no-image has none");
    expect(calls).toBe(0);
  });

  test("buildJudgeBlockInput attaches surrounding sibling prose to structured-table and invalidates contentHash on prose edits", () => {
    const makeDoc = (beforeText: string): DocDocument => ({
      schemaVersion: 1,
      id: "d1",
      title: "Table Context",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1", "tbl", "p2"] },
        p1: { id: "p1", type: "paragraph", text: [{ insert: beforeText }], props: {}, children: [] },
        tbl: {
          id: "tbl",
          type: "structured-table",
          props: { columns: ["Status", "Meaning"], rows: [["200", "OK"], ["409", "Conflict"]] },
          children: [],
        },
        p2: { id: "p2", type: "paragraph", text: [{ insert: "Follow-up summary." }], props: {}, children: [] },
      },
    });

    const inputA = buildJudgeBlockInput(makeDoc("Status 200 means OK and 409 means Conflict."), "tbl")!;
    const inputB = buildJudgeBlockInput(makeDoc("Each response returns one HTTP status."), "tbl")!;

    expect(inputA.text).toContain("Status 200 means OK");
    expect(inputA.text).toContain("Follow-up summary.");
    expect(inputA.json).toEqual({ columns: ["Status", "Meaning"], rows: [["200", "OK"], ["409", "Conflict"]] });
    expect(inputA.contentHash).not.toBe(inputB.contentHash);
  });

  test("requiresImage checks skip when imageBase64 is absent and run when imageBase64 is provided", async () => {
    let calls = 0;
    const adapter: JudgeAdapter = {
      name: "mock",
      model: "gpt-6-luna",
      async evaluate({ checks }) {
        calls++;
        return new Map(checks.map((c) => [c.id, 0.91]));
      },
    };
    const client = new JudgeClient({ adapter });
    const htmlChecks = JUDGE_CHECKS.filter((c) => c.id === "judge.html-visual-quality");

    const withoutImg = await client.evaluateBlock(
      { blockId: "h1", blockType: "html", contentHash: "no-img", json: { title: "Mock" } },
      htmlChecks,
    );
    expect(withoutImg).toEqual([]);
    expect(calls).toBe(0);

    const withImg = await client.evaluateBlock(
      { blockId: "h1", blockType: "html", contentHash: "with-img", imageBase64: "iVBORw0KGgo=", json: { title: "Mock" } },
      htmlChecks,
    );
    expect(withImg).toHaveLength(1);
    expect(withImg[0]!.raised).toBe(true);
    expect(calls).toBe(1);
  });

  test("buildJudgeBlockInput attaches sibling list bullets for list-item blocks so shape-in-prose sees multi-bullet runs", () => {
    const makeListDoc = (thirdBullet: string): DocDocument => ({
      schemaVersion: 1,
      id: "d-list",
      title: "List Context",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["li1", "li2", "li3"] },
        li1: { id: "li1", type: "list-item", text: [{ insert: "id (string): record identifier." }], props: {}, children: [] },
        li2: { id: "li2", type: "list-item", text: [{ insert: "phase (enum): align, plan, run." }], props: {}, children: [] },
        li3: { id: "li3", type: "list-item", text: [{ insert: thirdBullet }], props: {}, children: [] },
      },
    });
    const inputA = buildJudgeBlockInput(makeListDoc("status (enum): active or paused."), "li1")!;
    const inputB = buildJudgeBlockInput(makeListDoc("createdAt (string): ISO timestamp."), "li1")!;
    expect(inputA.text).toContain("phase (enum): align, plan, run.");
    expect(inputA.text).toContain("status (enum): active or paused.");
    expect(inputA.contentHash).not.toBe(inputB.contentHash);
  });

  test("each chart fixture is the current render of its spec, so a renderer change cannot leave a stale fixture", () => {
    for (const [id, spec] of Object.entries(CHART_FIXTURE_SPECS)) {
      const read = readChartSpec(spec);
      if (!read.ok) throw new Error(`${id}: ${JSON.stringify(read.issues)}`);
      const stored = readFileSync(join(import.meta.dir, `fixtures/chart/${id}.svg`), "utf8");
      expect([id, chartRasterSvg(read.spec) === stored]).toEqual([id, true]);
    }
    const cases = JUDGE_CHECKS.find((c) => c.id === "judge.diagram-readable")!.evalCases.filter((c) => c.id.startsWith("drc-")).map((c) => c.id).sort();
    expect(Object.keys(CHART_FIXTURE_SPECS).sort()).toEqual(cases);
  });
});
