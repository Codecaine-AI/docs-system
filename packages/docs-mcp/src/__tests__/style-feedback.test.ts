import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { createDocsTools, type DocsTool, type DocsToolCallContext } from "../tools";
import { ruleApplies, type JudgedFinding, type JudgmentEngine } from "../lint-feedback";

const dense = (word: string) => `${Array(121).fill(word).join(" ")}.`;
const fixture: DocDocument = {
  schemaVersion: 1, id: "style", title: "Release", root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["intro", "legacy", "body"] },
    intro: { id: "intro", type: "paragraph", props: {}, children: [], text: [{ insert: "This page describes the release process." }] },
    legacy: { id: "legacy", type: "paragraph", props: {}, children: [], text: [{ insert: dense("old") }] },
    body: { id: "body", type: "paragraph", props: {}, children: [], text: [{ insert: "Initial text." }] },
  },
};
let temp: string;
let tools: DocsTool[];
const pinned = new Map<string, DocDocument | null>();
const task: DocsToolCallContext = { taskId: "task-1" };
async function call(name: string, args: Record<string, unknown>, ctx?: DocsToolCallContext) {
  const tool = tools.find((entry) => entry.name === name)!;
  return (await tool.execute({ project: "a", ...args }, ctx)).structuredContent as Record<string, any>;
}
const hash = async () => (await call("docs_read", { path: "page" })).hash as string;
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "docs-mcp-style-"));
  await mkdir(join(temp, "page"), { recursive: true });
  await writeFile(join(temp, "page/doc.json"), serializeDocDocument(fixture));
  pinned.clear();
  tools = createDocsTools({
    resolveProject: async (id) => ({ id, docsRoot: temp }),
    taskBaselines: { get: (taskId, key) => pinned.get(`${taskId}|${key}`), set: (taskId, key, doc) => { pinned.set(`${taskId}|${key}`, doc); } },
  });
});
afterEach(async () => {
  // The store indexes backlinks best-effort after each write.
  await Bun.sleep(30);
  await rm(temp, { recursive: true, force: true });
});

describe("style feedback on writes", () => {
  test("a read identifies new-text blockers without failing a fresh task on inherited text", async () => {
    const markdown = "Check the thread on the screw before you tighten the nut by hand. ".repeat(5).trim();
    const saved = await call("docs_write_text", { path: "page", blockId: "body", expected_hash: await hash(), markdown }, task);
    const issue = expect.objectContaining({ check: "ste.paragraph-length", block: "body" });
    expect(saved.issues).toContainEqual(issue);
    const read = await call("docs_read", { path: "page" });
    expect(read.hash).toBe(saved.hash);
    expect(read.lint.findings).toContainEqual(expect.objectContaining({
      ruleId: "ste.paragraph-length", blockId: "body", severity: "warning", blocks_if_introduced: true,
    }));
    expect(read.lint.findings).not.toContainEqual(expect.objectContaining({ ruleId: "ste.replacement", message: expect.stringContaining("session") }));
    expect(read.lint.blocking).toEqual([]);
    expect((await call("docs_check", { path: "page" }, task)).issues).toContainEqual(issue);
    const inherited = await call("docs_check", { path: "page" }, { taskId: "reader" });
    expect(inherited.ok).toBe(true);
    expect(inherited.advisory).toContainEqual(issue);
  });

  test("read reports the page word count and meaningful qualifiers as advice", async () => {
    await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [
      { type: "insertBlock", blockId: "items", parentId: "root", index: 3, blockType: "list-item", props: {},
        text: [{ insert: "Tighten until just snug. " + "Check the drawing. ".repeat(270) }] },
    ] }, task);
    const { lint } = await call("docs_read", { path: "page" });
    for (const ruleId of ["page.total-prose", "ste.filler"]) {
      const matches = lint.findings.filter((f: { ruleId: string }) => f.ruleId === ruleId);
      expect(matches).toHaveLength(1);
      expect(matches[0].blocks_if_introduced).toBeUndefined();
    }
    expect(lint.findings).not.toContainEqual(expect.objectContaining({ ruleId: "writing.filler" }));
  });

  test("mixed condition bolding passes the write and appears only in docs_check advisory", async () => {
    const written = await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [
      { type: "insertBlock", blockId: "fields", parentId: "root", index: 3, blockType: "structured-table",
        props: { columns: ["Field", "Value"], rows: [["Name", "Lee"], ["City", "London"]] } },
      { type: "insertBlock", blockId: "first", parentId: "root", index: 4, blockType: "list-item", props: {},
        text: [{ insert: "If the name is missing", attributes: { bold: true } }, { insert: ", add it." }] },
      { type: "insertBlock", blockId: "second", parentId: "root", index: 5, blockType: "list-item", props: {},
        text: [{ insert: "If the city is wrong, change it." }] },
    ] }, task);
    expect(written.ok).toBe(true);
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(true);
    expect(checked.advisory).toContainEqual(expect.objectContaining({ check: "writing.mixed-condition-bold", block: "second" }));
  });

  test("a write reports blocking issues on the edited block and a clean write adds no issues", async () => {
    const tool = tools.find((entry) => entry.name === "docs_write_text")!;
    const rawFlagged = await tool.execute({ project: "a", path: "page", blockId: "body", expected_hash: await hash(), markdown: "We deploy on Tuesday — then we rest." }, task);
    expect(rawFlagged.isError).toBeUndefined();
    const flagged = rawFlagged.structuredContent as Record<string, any>;
    expect(flagged.ok).toBe(false);
    expect(flagged.issues).toEqual([{
      check: "writing.no-em-dash",
      block: "body",
      problem: expect.stringContaining("Authored prose contains an em dash."),
    }]);
    expect("style_findings" in flagged).toBe(false);
    expect("next" in flagged).toBe(false);
    expect("doc" in flagged).toBe(false);
    // The untouched legacy dense paragraph predates this write, so it is not reported.
    const clean = await call("docs_write_text", { path: "page", blockId: "body", expected_hash: flagged.hash, markdown: "We deploy on Tuesday." });
    expect(clean.ok).toBe(true);
    expect("issues" in clean).toBe(false);
    expect("style_findings" in clean).toBe(false);
    expect("next" in clean).toBe(false);
  });
});

describe("layout findings", () => {
  test.each([
    ["an over-wide code line is reported as advisory in docs_check and never blocks writes or docs_check", async () => {
      const line = "x".repeat(130);
      const written = await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [{
        type: "insertBlock", blockId: "wide-code", parentId: "root", index: 3, blockType: "code", props: { language: "text" }, text: [{ insert: line }],
      }] }, task);
      expect(written.ok).toBe(true);
      expect("issues" in written).toBe(false);
      const read = await call("docs_read", { path: "page" });
      const finding = read.lint.findings.find((f: any) => f.ruleId === "layout.code-line-width");
      expect(finding).toMatchObject({ blockId: "wide-code", severity: "warning", evidence: line });
      expect(finding.blocks_if_introduced).toBeUndefined();
      expect(read.lint.blocking).toEqual([]);
      const checked = await call("docs_check", { path: "page" }, task);
      expect(checked.ok).toBe(true);
      expect("issues" in checked).toBe(false);
      expect(checked.advisory).toContainEqual({
        check: "layout.code-line-width",
        block: "wide-code",
        problem: expect.stringMatching(/^Line 1 is 130 columns wide, but at stock theme settings the code panel fits 118, so the line wraps on the page\./),
      });
    }],
    ["a table too wide for its lane and a stack detail that wraps are reported as advisory in docs_check and never block", async () => {
      // Unbreakable path tokens keep column count within the 6-column cap while overflowing the 1,100px lane.
      const wideToken = "packages/docs-workbench/src/shared-api";
      const detail = "parses every stored document on load · validates the schema of each block · projects Markdown for agents";
      const written = await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [
        { type: "insertBlock", blockId: "wide-table", parentId: "root", index: 3, blockType: "structured-table",
          props: { columns: ["One", "Two", "Three", "Four", "Five", "Six"], rows: [Array(6).fill(wideToken), Array(6).fill(wideToken)] } },
        { type: "insertBlock", blockId: "layers", parentId: "root", index: 4, blockType: "stack",
          props: { nodes: [{ name: "Model", detail }], boundaries: [] } },
      ] }, task);
      expect(written.ok).toBe(true);
      expect("issues" in written).toBe(false);
      const read = await call("docs_read", { path: "page" });
      const layout = read.lint.findings.filter((f: any) => f.ruleId === "layout.table-fit" || f.ruleId === "layout.stack-detail-fit");
      expect(layout.map((f: any) => [f.ruleId, f.blockId, f.severity])).toEqual([
        ["layout.table-fit", "wide-table", "warning"],
        ["layout.stack-detail-fit", "layers", "warning"],
      ]);
      // Measured with the exact backend, so no finding calls its widths approximate.
      expect(layout.some((f: any) => f.message.includes("approximate"))).toBe(false);
      expect(read.lint.blocking).toEqual([]);
      const checked = await call("docs_check", { path: "page" }, task);
      expect(checked.ok).toBe(true);
      expect("issues" in checked).toBe(false);
      expect(checked.advisory).toContainEqual({
        check: "layout.table-fit",
        block: "wide-table",
        problem: expect.stringMatching(/^The table needs at least [\d,]+px but has 1,100px at stock theme settings, so it scrolls sideways on screen\./),
      });
      expect(checked.advisory).toContainEqual({
        check: "layout.stack-detail-fit",
        block: "layers",
        problem: expect.stringMatching(/^The detail of "Model" needs [\d,]+px on one line, but at stock theme settings stack details wrap at 506px, so it wraps to 2 lines\./),
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("the page in write results", () => {
  test("a write returns the compact envelope without echoing doc, and docs_read returns the whole page", async () => {
    const written = await call("docs_write_text", { path: "page", blockId: "body", expected_hash: await hash(), markdown: "We deploy on Tuesday." }, task);
    expect(written.ok).toBe(true);
    expect("doc" in written).toBe(false);
    expect("doc_omitted_blocks" in written).toBe(false);
    expect(Object.keys((await call("docs_read", { path: "page" })).doc.blocks).sort()).toEqual(["body", "intro", "legacy", "root"]);
  });
});
describe("docs_check style gate", () => {
  test("blocks on gated findings the task introduced, not on findings that predate it", async () => {
    const initial = await call("docs_check", { path: "page" }, task);
    expect(initial.ok).toBe(true);
    expect("issues" in initial).toBe(false);
    const inserted = await call("docs_insert", { path: "page", expected_hash: await hash(), parentId: "root", index: 3, type: "paragraph", markdown: dense("words") }, task);
    const expectedIssues = [
      { check: "ste.sentence-length", block: inserted.blockId, problem: expect.stringContaining("limit is 25") },
      { check: "page.wall-of-text", block: inserted.blockId, problem: expect.stringContaining("prose paragraphs in a row") },
    ];
    expect(inserted.ok).toBe(false);
    expect(inserted.issues).toEqual(expectedIssues);
    // A later write must not move the baseline past the dense paragraph inserted above.
    const later = await call("docs_write_text", { path: "page", blockId: "body", expected_hash: inserted.hash, markdown: "We deploy on Tuesday." }, task);
    expect(later.ok).toBe(true);
    expect("issues" in later).toBe(false);
    expect("style_gate_open" in later).toBe(false);
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(false);
    expect(checked.issues).toEqual([
      ...expectedIssues,
      { check: "page.section-prose", block: inserted.blockId, problem: expect.stringContaining("prose words (max 250)") },
    ]);
    const untasked = await call("docs_check", { path: "page" });
    expect(untasked.ok).toBe(true);
    expect("issues" in untasked).toBe(false);
  });

  test("a code block between two numbered steps fails docs_check until it moves into the step above", async () => {
    const step = (id: string, index: number, text: string) => ({ type: "insertBlock", blockId: id, parentId: "root", index, blockType: "list-item", props: { ordered: true }, text: [{ insert: text }] });
    const written = await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [
      step("s1", 3, "Run the boundary test."),
      { type: "insertBlock", blockId: "run", parentId: "root", index: 4, blockType: "code", props: { language: "sh" }, text: [{ insert: "bun test" }] },
      step("s2", 5, "Fix each import the test lists."),
    ] }, task);
    expect(written.ok).toBe(false);
    const read = await call("docs_read", { path: "page" });
    expect(read.lint.findings).toContainEqual(expect.objectContaining({
      ruleId: "structure.split-ordered-list", severity: "warning", blocks_if_introduced: true,
    }));
    expect(written.issues).toContainEqual({
      check: "structure.split-ordered-list",
      block: "run",
      problem: expect.stringContaining('The code block run sits between step 1 and the next numbered step'),
    });
    expect((await call("docs_check", { path: "page" }, task)).ok).toBe(false);
    await call("docs_apply_ops", { path: "page", expected_hash: written.hash, ops: [{ type: "moveBlock", blockId: "run", toParentId: "s1", toIndex: 0 }] }, task);
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(true);
    expect("issues" in checked).toBe(false);
  });

  test("a condition written as an operation's returns fails docs_check until it moves into the description", async () => {
    const surface = (returns: string, description?: string) => ({ operations: [{ name: "POST /api/undo", returns, exampleCall: 'await fetch("/api/undo", { method: "POST" })', ...(description ? { description } : {}) }] });
    const written = await call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: [
      { type: "insertBlock", blockId: "surface", parentId: "root", index: 3, blockType: "interaction-surface", props: surface("{ ok: true, doc, hash } for a doc patch. A canvas patch returns its own fields.") },
    ] }, task);
    expect(written.ok).toBe(false);
    expect(written.issues).toContainEqual(expect.objectContaining({
      check: "interaction-surface.returns-prose",
      block: "surface",
    }));
    expect((await call("docs_check", { path: "page" }, task)).ok).toBe(false);
    await call("docs_apply_ops", { path: "page", expected_hash: written.hash, ops: [
      { type: "updateBlock", blockId: "surface", props: surface("{ ok: true, doc, hash }", "Undoes the last doc patch. A canvas patch returns its own fields.") },
    ] }, task);
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(true);
    expect("issues" in checked).toBe(false);
  });

  test("a page created in the task is gated from its first revision", async () => {
    const created = await call("docs_create", { path: "new-page", title: "New Page", expected_absent: true }, task);
    expect(created.ok).toBe(true);
    const blank = await call("docs_check", { path: "new-page" }, task);
    expect(blank.ok).toBe(false);
    expect(blank.issues).toEqual([{
      check: "structure.opening-paragraph",
      block: expect.any(String),
      problem: expect.stringContaining("Document body needs an opening paragraph."),
    }]);
    const root = (await call("docs_read", { path: "new-page" })).doc.root;
    await call("docs_insert", { path: "new-page", expected_hash: created.hash, parentId: root, index: 0, type: "paragraph", markdown: "This page lists the steps for a release." }, task);
    const opened = await call("docs_check", { path: "new-page" }, task);
    expect(opened.ok).toBe(true);
    expect("issues" in opened).toBe(false);
  });
});

describe("docs_check judged gate", () => {
  const bullets = ["The loader reads the file. It starts early.", "The router picks a node. It never retries.", "The writer saves the trace. It flushes on exit."];
  const flatFinding = (blockId: string, probability: number): JudgedFinding => ({
    blockId, ruleId: "judgment.flat-hierarchy", probability, field: "text", evidence: bullets[0]!,
    message: "Flat list should be grouped under bold-label parents.", fix: "Group the bullets under bold-label parent bullets. Give each parent one-sentence sub-bullets.",
  });
  /** A stub engine: flat-hierarchy answers `probability` on every run it is asked about. */
  const stubEngine = (probability: () => number) => {
    const asked: string[][] = [];
    const engine: JudgmentEngine = { judge: async ({ doc, blockIds, rules }) => {
      asked.push(blockIds);
      const flat = rules.find((r) => r.id === "judgment.flat-hierarchy");
      return flat ? blockIds.filter((id) => ruleApplies(flat, doc, id)).map((id) => flatFinding(id, probability())) : [];
    } };
    return { engine, asked };
  };
  const withEngine = (engine: JudgmentEngine) => {
    tools = createDocsTools({
      resolveProject: async (id) => ({ id, docsRoot: temp }),
      taskBaselines: { get: (taskId, key) => pinned.get(`${taskId}|${key}`), set: (taskId, key, doc) => { pinned.set(`${taskId}|${key}`, doc); } },
      judgmentEngine: engine,
    });
  };
  const insertList = async () => call("docs_apply_ops", { path: "page", expected_hash: await hash(), ops: bullets.map((text, i) => ({
    type: "insertBlock", blockId: `b${i}`, parentId: "root", index: 3 + i, blockType: "list-item", props: {}, text: [{ insert: text }],
  })) }, task);

  test("editing a later bullet judges the run and the edited bullet under their own rules", async () => {
    expect((await insertList()).ok).toBe(true);
    const markdown = "The router picks one node and the audit service saves the result.";
    withEngine({ judge: async ({ doc, blockIds, rules }) => {
      if (!doc.blocks.b1?.text?.some((span) => span.insert === markdown)) return [];
      return rules.flatMap((rule) => blockIds.flatMap((id) => {
        if (!ruleApplies(rule, doc, id)) return [];
        if (rule.id === "judgment.flat-hierarchy") return [flatFinding(id, 0.95)];
        if (rule.id !== "judgment.packed-bullet") return [];
        return [{
          blockId: id, ruleId: rule.id, probability: 0.95, field: "text", evidence: "",
          message: "Bullet joins two ideas.", fix: "Move the second idea to a separate bullet.",
        }];
      }));
    } });
    const editTask = { taskId: "edit-bullet" };
    const written = await call("docs_write_text", { path: "page", blockId: "b1", expected_hash: await hash(), markdown }, editTask);
    const checked = await call("docs_check", { path: "page" }, editTask);
    const expected = [
      "b0:judgment.flat-hierarchy",
      "b1:judgment.packed-bullet",
    ];
    expect({
      saved: written.ok,
      writes: (written.issues ?? [])
        .filter((finding: { check: string }) => finding.check.startsWith("judgment."))
        .map((finding: { block: string; check: string }) => `${finding.block}:${finding.check}`).sort(),
      checked: checked.ok,
      gate: (checked.issues ?? [])
        .map((finding: { block: string; check: string }) => `${finding.block}:${finding.check}`).sort(),
    }).toEqual({ saved: false, writes: ["b1:judgment.packed-bullet"], checked: false, gate: expected });
  });

  test("a confident judged finding on a changed block fails docs_check, and a weaker one only reports as advisory", async () => {
    let p = 0.92;
    const { engine } = stubEngine(() => p);
    withEngine(engine);
    const written = await insertList();
    expect(written.ok).toBe(false);
    expect(written.issues).toContainEqual({
      check: "judgment.flat-hierarchy",
      block: "b0",
      problem: expect.stringContaining("Flat list should be grouped"),
    });
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(false);
    expect(checked.issues.map((f: any) => [f.block, f.check])).toEqual([["b0", "judgment.flat-hierarchy"]]);
    p = 0.75;
    const softer = await call("docs_check", { path: "page" }, task);
    expect(softer.ok).toBe(true);
    expect("issues" in softer).toBe(false);
  });

  test("a write with a judged finding below the gate threshold succeeds and docs_check passes it", async () => {
    withEngine(stubEngine(() => 0.75).engine);
    const written = await insertList();
    expect(written.ok).toBe(true);
    expect("issues" in written).toBe(false);
    expect((await call("docs_check", { path: "page" }, task)).ok).toBe(true);
  });

  test("an unavailable engine does not block docs_check", async () => {
    withEngine({ judge: async () => { throw new Error("Jev returned HTTP 500."); } });
    await insertList();
    const checked = await call("docs_check", { path: "page" }, task);
    expect(checked.ok).toBe(true);
    expect("issues" in checked).toBe(false);
  });

  test("a judged finding the baseline already had on the same block does not block", async () => {
    const { engine } = stubEngine(() => 0.95);
    withEngine(engine);
    await insertList();
    // A second task starts from a page that already has the flat run, then edits one bullet.
    const second: DocsToolCallContext = { taskId: "task-2" };
    const written = await call("docs_write_text", { path: "page", blockId: "b1", expected_hash: await hash(), markdown: "The router picks one node." }, second);
    expect(written.ok).toBe(true);
    expect("issues" in written).toBe(false);
    const checked = await call("docs_check", { path: "page" }, second);
    expect("issues" in checked).toBe(false);
    expect(checked.ok).toBe(true);
  });

  test("a write does not block on judged findings when the baseline cannot be judged", async () => {
    const { engine } = stubEngine(() => 0.95);
    withEngine(engine);
    await insertList();
    // The baseline still has the original second bullet: judging it fails, as an engine outage would.
    withEngine({ judge: async (input) => {
      if ((input.doc.blocks.b1?.text ?? []).some((span) => span.insert === bullets[1])) throw new Error("Jev returned HTTP 500.");
      return engine.judge(input);
    } });
    const second: DocsToolCallContext = { taskId: "task-3" };
    const written = await call("docs_write_text", { path: "page", blockId: "b1", expected_hash: await hash(), markdown: "The router picks one node." }, second);
    expect(written.ok).toBe(true);
    expect("issues" in written).toBe(false);
  });
});
