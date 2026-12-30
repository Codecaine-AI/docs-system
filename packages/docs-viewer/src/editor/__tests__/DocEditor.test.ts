import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import { closeHistory } from "@tiptap/pm/history";
import { DOMParser as PMDOMParser } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import sampleDoc from "@codecaine-ai/docs-model/fixtures/sample.doc.json";
import { validateDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps, type DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { AcquireDraftLockResult, DocsClient } from "../../client";
import { ensureCellEditor } from "../../components/structured-table/editor/EditableCell";
import type { DocEditorSaveState } from "../DocEditor";
import { mountEditor, unmountAll, type EditorOptions } from "./doc-editor-harness";

/**
 * Save-boundary coverage for the M4 full block editor (Checkpoint 8, TG8.3):
 * a real edit to one block's text produces exactly one `updateBlock` op (and
 * nothing else — §8.3 id stability), a no-op edit produces zero ops and no
 * `onApplyOps` call at all, and a 409-stale response keeps the in-progress
 * edit rather than discarding it.
 *
 * Edits are driven through the REAL `Editor` instance (obtained via
 * `onCreate`) using `editor.commands`/`editor.chain()` — the same approach
 * `input-rules.test.ts` establishes for exercising a genuine ProseMirror
 * Schema/Editor under bun:test + happy-dom, which has no native
 * contenteditable typing simulation.
 *
 * Draft-lock coverage (CP9, TG9.3): in Spectre this file module-mocked
 * `@/lib/projects-api`'s acquire/heartbeat/release functions; after the
 * extraction DocEditor consumes those operations from the host-provided
 * `DocsClient` (see ../../client.tsx), so the tests inject a fake client
 * through `DocsClientProvider` instead — no `mock.module` needed. Call
 * args/counts are tracked in module-scope arrays reset in `beforeEach`.
 */

type DraftLockCall = [projectId: string, path: string, kind: "doc" | "canvas", sessionId: string];

let acquireCalls: DraftLockCall[] = [];
let heartbeatCalls: DraftLockCall[] = [];
let releaseCalls: DraftLockCall[] = [];
let acquireResult: AcquireDraftLockResult = {
  ok: true,
  lock: { sessionId: "s", acquiredAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z" },
};
let heartbeatResult: AcquireDraftLockResult = {
  ok: true,
  lock: { sessionId: "s", acquiredAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z" },
};

const fakeClient: DocsClient = {
  getDocsTree: async () => ({ tree: [] }),
  acquireDraftLock: async (...args: DraftLockCall) => {
    acquireCalls.push(args);
    return acquireResult;
  },
  heartbeatDraftLock: async (...args: DraftLockCall) => {
    heartbeatCalls.push(args);
    return heartbeatResult;
  },
  releaseDraftLock: async (...args: DraftLockCall) => {
    releaseCalls.push(args);
  },
};

function renderWithClient(options: EditorOptions) {
  return mountEditor({ client: fakeClient, ...options });
}

beforeEach(() => {
  acquireCalls = [];
  heartbeatCalls = [];
  releaseCalls = [];
  acquireResult = {
    ok: true,
    lock: { sessionId: "s", acquiredAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z" },
  };
  heartbeatResult = {
    ok: true,
    lock: { sessionId: "s", acquiredAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:05:00.000Z" },
  };
});

afterEach(async () => {
  await unmountAll();
});

function loadFixture(): DocDocument {
  const result = validateDocDocument(sampleDoc);
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.document;
}

/**
 * Finds the document range occupied by an exact text-node match in the
 * live editor state. Used by the transaction-driven edits below to target
 * a specific block's text without any DOM/MutationObserver dependence.
 */
function findTextRange(editor: Editor, text: string): { from: number; to: number } {
  let range: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (range) return false;
    if (node.isText && node.text === text) {
      range = { from: pos, to: pos + node.nodeSize };
      return false;
    }
    return true;
  });
  if (!range) throw new Error(`Text not found in editor state: ${text}`);
  return range;
}

describe("reference chip", () => {
  it("shows the target path as a tooltip without opening a hover card", async () => {
    const path = "10-system-design/10-doc-architecture/10-hierarchy-layers";
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "reference-tooltip",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
        p1: {
          id: "p1",
          type: "paragraph",
          props: {},
          text: [
            {
              insert: "Hierarchy layers",
              attributes: { reference: { kind: "doc", path, label: "Hierarchy layers" } },
            },
          ],
          children: [],
        },
      },
    };
    const { container } = await renderWithClient(
      {
        document: doc,
        onApplyOps: async () => ({ ok: true }),
      },
    );

    const chip = await waitFor(() => {
      const element = container.querySelector<HTMLElement>("[data-doc-reference='true']");
      expect(element).toBeTruthy();
      return element!;
    });

    expect(chip.title).toBe("");
    expect(chip.classList.contains("items-baseline")).toBe(true);
    expect(chip.classList.contains("items-center")).toBe(false);
    expect(chip.querySelector("svg")?.classList.contains("self-center")).toBe(true);
    fireEvent.pointerEnter(chip);
    const tooltip = await screen.findByRole("tooltip", {}, { timeout: 200 });
    expect(tooltip.textContent).toBe(path);
    expect(screen.queryByText("Go to reference")).toBeNull();
    fireEvent.pointerLeave(chip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});

describe("DocEditor save boundary", () => {
  it.each([
    ["preserves invisible root metadata and emits no transport-empty root update", async () => {
      const doc: DocDocument = {
        schemaVersion: 1,
        id: "root-metadata",
        root: "root",
        blocks: {
          root: {
            id: "root",
            type: "paragraph",
            props: { concepts: ["editor", "save-boundary"] },
            children: ["p1"],
          },
          p1: {
            id: "p1",
            type: "paragraph",
            props: {},
            text: [{ insert: "Editable text" }],
            children: [],
          },
        },
      };
      const batches: DocOp[][] = [];
      let editorInstance: Editor | null = null;
      await renderWithClient(
        {
          document: doc,
          onApplyOps: async (ops) => {
            batches.push(ops);
            return { ok: true };
          },
          onEditorReady: (editor) => {
            editorInstance = editor;
          },
        },
      );

      await waitFor(() => expect(editorInstance).toBeTruthy());
      {
        const { to } = findTextRange(editorInstance!, "Editable text");
        editorInstance!.commands.insertContentAt(to, " edited");
      }
      // The dirty state renders on the next turn: Save is enabled once "Unsaved changes" shows.
      await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
      await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

      await waitFor(() => expect(batches).toHaveLength(1));
      expect(JSON.parse(JSON.stringify(batches[0]!))).toEqual([
        {
          type: "updateBlock",
          blockId: "p1",
          text: [{ insert: "Editable text edited" }],
        },
      ]);
    }],
    ["editing one paragraph's text saves exactly one updateBlock op", async () => {
      const doc = loadFixture();
      const batches: DocOp[][] = [];
      let editorInstance: Editor | null = null;
      await renderWithClient(
        {
          document: doc,
          onApplyOps: async (ops) => {
            batches.push(ops);
            return { ok: true };
          },
          onEditorReady: (e) => {
            editorInstance = e;
          },
        },
      );

      await waitFor(() => {
        expect(editorInstance).toBeTruthy();
      });

      // The SUBJECT here is the save boundary (diff -> exactly one correct
      // updateBlock op), not the DOM-sync pipeline — so the edit is driven
      // deterministically through the real Editor's transaction seam
      // (`onEditorReady`), same as the draft-lock suite. Typing into the real
      // contenteditable belongs to the editor keeper flow in a browser.
      {
        const { to } = findTextRange(editorInstance!, "Docs Model Sample");
        editorInstance!.commands.insertContentAt(to, " (edited)");
      }

      await waitFor(() => {
        expect(screen.getByText("Unsaved changes")).toBeTruthy();
      });

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(batches.length).toBeGreaterThan(0);
      });
      expect(batches[0]!).toEqual([
        {
          type: "updateBlock",
          blockId: "h1",
          text: [{ insert: "Docs Model Sample (edited)" }],
        },
      ]);
    }],
    ["a chart is a read-only atom, and a prose edit next to it saves no change to the chart", async () => {
      const chartProps = {
        chartType: "bar",
        title: "Weekly page saves",
        summary: "Saves rose to 412 in week 6.",
        focal: "W6",
        data: { categories: ["W5", "W6"], series: [{ name: "saves", values: [280, 412] }] },
      };
      const doc: DocDocument = {
        schemaVersion: 1,
        id: "chart-neighbor",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "chart1"] },
          p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Saves by week" }], children: [] },
          chart1: { id: "chart1", type: "chart", props: chartProps, children: [] },
        },
      };
      const batches: DocOp[][] = [];
      let editorInstance: Editor | null = null;
      await renderWithClient({
        document: doc,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      });
      await waitFor(() => expect(editorInstance).toBeTruthy());

      let chartNode: { isAtom: boolean; isLeaf: boolean; attrs: Record<string, unknown> } | null = null;
      editorInstance!.state.doc.descendants((node) => {
        if (node.attrs.blockId === "chart1") chartNode = node;
        return !chartNode;
      });
      expect(chartNode).not.toBeNull();
      expect(chartNode!.isAtom).toBe(true);
      expect(chartNode!.isLeaf).toBe(true);

      const { to } = findTextRange(editorInstance!, "Saves by week");
      editorInstance!.commands.insertContentAt(to, " in 2026");
      await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));

      await waitFor(() => expect(batches).toHaveLength(1));
      expect(JSON.parse(JSON.stringify(batches[0]!))).toEqual([
        { type: "updateBlock", blockId: "p1", text: [{ insert: "Saves by week in 2026" }] },
      ]);
      const saved = applyOps(doc, batches[0]!);
      if (!saved.ok) throw new Error(JSON.stringify(saved.issues));
      expect(saved.doc.blocks.chart1!.props).toEqual(chartProps);
    }],
    ["typing while a chart is selected keeps the chart and starts a paragraph after it", async () => {
      const chartProps = {
        chartType: "bar",
        title: "Weekly page saves",
        summary: "Saves rose to 412 in week 6.",
        data: { categories: ["W5", "W6"], series: [{ name: "saves", values: [280, 412] }] },
      };
      const doc: DocDocument = {
        schemaVersion: 1,
        id: "chart-typing",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "chart1"] },
          p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Saves by week" }], children: [] },
          chart1: { id: "chart1", type: "chart", props: chartProps, children: [] },
        },
      };
      const batches: DocOp[][] = [];
      let editorInstance: Editor | null = null;
      await renderWithClient({
        document: doc,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      });
      await waitFor(() => expect(editorInstance).toBeTruthy());

      const view = editorInstance!.view;
      let chartPos = -1;
      view.state.doc.descendants((node, pos) => {
        if (node.attrs.blockId === "chart1") chartPos = pos;
        return chartPos < 0;
      });
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, chartPos)));
      // The same prop chain ProseMirror runs for a keystroke; insertText is its fallback.
      const { from, to } = view.state.selection;
      const handled = view.someProp("handleTextInput", (handle) => handle(view, from, to, "Next", () => view.state.tr.insertText("Next", from, to)));
      if (!handled) view.dispatch(view.state.tr.insertText("Next", from, to));
      await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));

      await waitFor(() => expect(batches).toHaveLength(1));
      const saved = applyOps(doc, batches[0]!);
      if (!saved.ok) throw new Error(JSON.stringify(saved.issues));
      expect(saved.doc.blocks.chart1!.props).toEqual(chartProps);
      const order = saved.doc.blocks.root!.children.map((id) => saved.doc.blocks[id]!);
      expect(order.map((block) => block.type)).toEqual(["paragraph", "chart", "paragraph"]);
      expect(order[2]!.text).toEqual([{ insert: "Next" }]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  // Regression: TipTap's stock code mark excludes every other mark, so a
  // stored bold+code span lost its bold on load and the next doc-changing
  // transaction (any one, even one that nets to nothing) saved an
  // updateBlock that dropped it — a hover-only visit rewrote the doc.
  it("keeps a bold+code run on load, and a net no-op transaction saves zero ops", async () => {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "bold-code",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1", "p2"] },
        p1: {
          id: "p1",
          type: "paragraph",
          props: {},
          text: [
            { insert: "Run " },
            { insert: "bun test", attributes: { bold: true, code: true } },
            { insert: " now" },
          ],
          children: [],
        },
        p2: { id: "p2", type: "paragraph", props: {}, text: [{ insert: "Other" }], children: [] },
      },
    };
    const batches: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => expect(editorInstance).toBeTruthy());

    const { from } = findTextRange(editorInstance!, "bun test");
    const marks = editorInstance!.state.doc.nodeAt(from)!.marks.map((mark) => mark.type.name).sort();
    expect(marks).toEqual(["bold", "code"]);

    // A doc-changing transaction that nets to the loaded content.
    {
      const { to } = findTextRange(editorInstance!, "Other");
      editorInstance!.commands.insertContentAt(to, "x");
      editorInstance!.commands.deleteRange({ from: to, to: to + 1 });
    }
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).toBeNull());
    expect(batches).toHaveLength(0);

    // A real edit elsewhere touches only that block; the bold+code run survives.
    {
      const { to } = findTextRange(editorInstance!, "Other");
      editorInstance!.commands.insertContentAt(to, " edited");
    }
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(batches).toHaveLength(1));
    expect(JSON.parse(JSON.stringify(batches[0]!))).toEqual([
      { type: "updateBlock", blockId: "p2", text: [{ insert: "Other edited" }] },
    ]);
  });

  // The browser path that dropped the bold: a DOM change inside the block
  // makes ProseMirror re-parse the whole textblock from the DOM, and the
  // stock code mark's parse rule stripped bold from the code run. The test
  // runs that re-parse with the editor's own schema parser, so it does not
  // wait for happy-dom to deliver mutation records.
  it("a DOM re-parse of a block keeps its bold+code run", async () => {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "bold-code-dom",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
        p1: {
          id: "p1",
          type: "paragraph",
          props: {},
          text: [
            { insert: "Run " },
            { insert: "bun test", attributes: { bold: true, code: true } },
            { insert: " now" },
          ],
          children: [],
        },
      },
    };
    const batches: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => expect(editorInstance).toBeTruthy());

    const editor = editorInstance!;
    const block = screen.getByText(/now$/);
    const textNode = Array.from(block.childNodes).find((node) => node.textContent?.endsWith("now"))!;
    textNode.textContent = `${textNode.textContent}!`;
    {
      const $start = editor.state.doc.resolve(editor.view.posAtDOM(block, 0));
      const reparsed = PMDOMParser.fromSchema(editor.schema).parse(block, { topNode: $start.parent.type.create() });
      editor.view.dispatch(editor.state.tr.replaceWith($start.start(), $start.end(), reparsed.content));
    }
    expect(editor.getText()).toContain("now!");
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(batches).toHaveLength(1));
    expect(JSON.parse(JSON.stringify(batches[0]!))).toEqual([
      {
        type: "updateBlock",
        blockId: "p1",
        text: [
          { insert: "Run " },
          { insert: "bun test", attributes: { bold: true, code: true } },
          { insert: " now!" },
        ],
      },
    ]);
  });

  it("a stale (409) save keeps the in-progress edit and shows the reload prompt", async () => {
    const doc = loadFixture();
    let reloaded = 0;
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        onApplyOps: async () => ({
          ok: false,
          stale: true,
          message: "Document changed elsewhere.",
        }),
        onReloadDoc: () => {
          reloaded += 1;
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });

    // Subject: 409 handling, not DOM sync — transaction-driven edit
    // replaces the heading text wholesale (see the op-payload test above
    // for the rationale).
    {
      const { from, to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt({ from, to }, "My precious draft");
    }

    await waitFor(() => {
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText(/Doc changed elsewhere/)).toBeTruthy();
    });
    // The draft (still "Unsaved changes") is preserved, not discarded.
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(screen.getByText("My precious draft")).toBeTruthy();

    fireEvent.click(screen.getByText("Reload doc"));
    expect(reloaded).toBe(1);
  });

  it("a reload after a stale save shows the fresh page, keeps the draft, and saves it only on request", async () => {
    const doc = loadFixture();
    const fresh: DocDocument = {
      ...doc,
      blocks: { ...doc.blocks, h1: { ...doc.blocks.h1!, text: [{ insert: "Changed elsewhere" }] } },
    };
    const saves: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    let reload: () => void = () => {};
    const ui = (document: DocDocument): EditorOptions => ({
      document: document,
      onApplyOps: async (ops) => {
        saves.push(ops);
        return { ok: false, stale: true, message: "Document changed elsewhere." };
      },
      onReloadDoc: () => reload(),
      onEditorReady: (e) => {
        editorInstance = e;
      },
    });
    const view = await renderWithClient(ui(doc));
    reload = () => void view.rerender(ui(fresh));

    await waitFor(() => expect(editorInstance).toBeTruthy());
    {
      const { from, to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt({ from, to }, "My precious draft");
    }
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText(/Doc changed elsewhere/)).toBeTruthy());

    fireEvent.click(screen.getByText("Reload doc"));
    await waitFor(() => expect(screen.getByText("Changed elsewhere")).toBeTruthy());
    expect(screen.queryByText("My precious draft")).toBeNull();
    await waitFor(() => expect(screen.getByText(/Your draft is kept/)).toBeTruthy());
    expect(saves).toHaveLength(1);

    // A refresh with the same content (an event echo) keeps the draft that waits.
    await view.rerender(ui(structuredClone(fresh)));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText(/Your draft is kept/)).toBeTruthy();
    // Leaving the page while the draft waits asks first.
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);

    // While locked, the draft waits: the press does nothing and the draft stays kept.
    await view.rerender({ locked: true });
    fireEvent.click(screen.getByRole("button", { name: "Use my draft" }));
    expect(screen.queryByText("My precious draft")).toBeNull();
    expect(screen.getByText(/Your draft is kept/)).toBeTruthy();
    await view.rerender({ locked: false });
    fireEvent.click(screen.getByRole("button", { name: "Use my draft" }));
    await waitFor(() => expect(screen.getByText("My precious draft")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    expect(saves).toHaveLength(1);
  });

});

/**
 * Drives a dirty edit DETERMINISTICALLY through the real TipTap Editor
 * instance (captured via DocEditor's `onEditorReady` test seam): a
 * dispatched transaction fires `onUpdate` -> `setIsDirty(true)`
 * synchronously, with no dependence on happy-dom's MutationObserver.
 *
 * The save-boundary tests above intentionally keep the DOM-mutation +
 * input-event pipeline (PM's domObserver IS their subject); here dirtiness
 * is only a precondition for the lock lifecycle, and the DOM pipeline
 * proved flaky under full-suite load (mutation records occasionally missed
 * -> "Unsaved changes" never appeared -> ~1s waitFor timeout).
 */
async function makeDirtyEdit(getEditor: () => Editor | null) {
  await waitFor(() => {
    expect(getEditor()).toBeTruthy();
  });
  {
    getEditor()!.commands.insertContentAt(1, "x");
  }
  await waitFor(() => {
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });
}

describe("draft-lock lifecycle (TG9.3)", () => {
  it("does not call acquireDraftLock when projectId/documentPath are absent", async () => {
    const doc = loadFixture();
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        onApplyOps: async () => ({ ok: true }),
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await makeDirtyEdit(() => editorInstance);

    // Give any stray async acquire a chance to fire before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(acquireCalls).toHaveLength(0);
  });

  it("acquires the draft lock exactly once on the first dirty transition", async () => {
    const doc = loadFixture();
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        projectId: "proj-1",
        documentPath: "docs/sample.doc.json",
        onApplyOps: async () => ({ ok: true }),
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await makeDirtyEdit(() => editorInstance);

    await waitFor(() => {
      expect(acquireCalls).toHaveLength(1);
    });
    const [projectId, path, kind, sessionId] = acquireCalls[0]!;
    expect(projectId).toBe("proj-1");
    expect(path).toBe("docs/sample.doc.json");
    expect(kind).toBe("doc");
    expect(typeof sessionId).toBe("string");
    expect(sessionId.length).toBeGreaterThan(0);
  });

  it("disables Save and renders the conflict banner on a held-by-other acquire result", async () => {
    acquireResult = {
      ok: false,
      reason: "held-by-other",
      heldBy: {
        sessionId: "other-session",
        acquiredAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-01-01T00:05:00.000Z",
      },
    };
    const doc = loadFixture();
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        projectId: "proj-1",
        documentPath: "docs/sample.doc.json",
        onApplyOps: async () => ({ ok: true }),
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await makeDirtyEdit(() => editorInstance);

    await waitFor(() => {
      expect(document.querySelector('[data-doc-editor-lock-conflict="true"]')).toBeTruthy();
    });
    const saveButton = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
  });

  it("releases the draft lock on successful save and on unmount", async () => {
    const doc = loadFixture();
    let editorInstance: Editor | null = null;
    const result = await renderWithClient(
      {
        document: doc,
        projectId: "proj-1",
        documentPath: "docs/sample.doc.json",
        onApplyOps: async () => ({ ok: true }),
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await makeDirtyEdit(() => editorInstance);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(releaseCalls.length).toBeGreaterThan(0);
    });
    const [projectId, path, kind, sessionId] = releaseCalls[0]!;
    expect(projectId).toBe("proj-1");
    expect(path).toBe("docs/sample.doc.json");
    expect(kind).toBe("doc");
    expect(typeof sessionId).toBe("string");

    // Now verify the unmount-while-dirty release path on a fresh instance.
    releaseCalls = [];
    const doc2 = loadFixture();
    let editorInstance2: Editor | null = null;
    const result2 = await renderWithClient(
      {
        document: doc2,
        projectId: "proj-2",
        documentPath: "docs/sample2.doc.json",
        onApplyOps: async () => ({ ok: true }),
        onEditorReady: (e) => {
          editorInstance2 = e;
        },
      },
    );

    await waitFor(() => {
      expect(editorInstance2).toBeTruthy();
    });
    {
      editorInstance2!.commands.insertContentAt(1, "y");
    }
    await waitFor(() => {
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
    });

    await result2.unmount();

    await waitFor(() => {
      expect(releaseCalls.length).toBeGreaterThan(0);
    });
    expect(releaseCalls[0]![0]!).toBe("proj-2");
    expect(releaseCalls[0]![1]!).toBe("docs/sample2.doc.json");

    await result.unmount();
  });

  it("releases the draft lock and goes clean when edit -> undo leaves a save with no ops", async () => {
    const doc = loadFixture();
    let editorInstance: Editor | null = null;
    let applyCount = 0;
    const result = await renderWithClient(
      {
        document: doc,
        projectId: "proj-1",
        documentPath: "docs/sample.doc.json",
        onApplyOps: async () => {
          applyCount += 1;
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );

    await makeDirtyEdit(() => editorInstance);
    await waitFor(() => {
      expect(acquireCalls).toHaveLength(1);
    });
    {
      editorInstance!.commands.undo();
    }
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(releaseCalls).toHaveLength(1);
    });
    expect(releaseCalls[0]!.slice(0, 3)).toEqual(["proj-1", "docs/sample.doc.json", "doc"]);
    expect(releaseCalls[0]![3]!).toBe(acquireCalls[0]![3]!);
    expect(applyCount).toBe(0);
    await waitFor(() => {
      expect(screen.queryByText("Unsaved changes")).toBeNull();
    });
    await result.unmount();
  });
});

it.each([
  ["Backspace at the start of a callout", "Backspace", { type: "callout" as const, props: { tone: "risk", title: "T" } }, "Body"],
  ["Enter in an empty list item", "Enter", { type: "list-item" as const, props: { legacy: true } }, ""],
])("%s saves a paragraph without the old block's props", async (_title, key, block, text) => {
  let stored: DocDocument = {
    schemaVersion: 1,
    id: "page",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["b"] },
      b: { id: "b", ...block, text: [{ insert: text }], children: [] },
    },
  };
  const flushRef: EditorOptions["flushRef"] = { current: null };
  const onApplyOps = async (ops: DocOp[]) => {
    const applied = applyOps(stored, ops);
    if (!applied.ok) return { ok: false as const, stale: false, message: JSON.stringify(applied.issues) };
    stored = applied.doc;
    return { ok: true as const, doc: stored };
  };
  const view = await mountEditor({ document: stored, onApplyOps, flushRef });
  view.editor()!.commands.setTextSelection(2);
  fireEvent.keyDown(view.editor()!.view.dom, { key });
  await flushRef.current!();

  const [saved] = stored.blocks.root!.children;
  expect(stored.blocks[saved!]!.type).toBe("paragraph");
  expect(stored.blocks[saved!]!.props).toEqual({});
});

it("a failed save that undo makes moot ends as saved", async () => {
  const states: DocEditorSaveState[] = [];
  const view = await mountEditor({
    document: loadFixture(),
    autoSave: true,
    autoSaveDelayMs: 600_000,
    onApplyOps: async () => ({ ok: false, stale: false, message: "boom" }),
    onSaveStateChange: (state) => states.push(state),
  });
  view.editor()!.commands.insertContentAt(2, "x");
  fireEvent.blur(window);
  await waitFor(() => expect(states.at(-1)).toBe("error"));

  view.editor()!.commands.undo();
  fireEvent.blur(window);
  await waitFor(() => expect(states.at(-1)).toBe("saved"));
  expect(screen.queryByText(/boom/)).toBeNull();
});

/**
 * Auto-save (Notion-style hosts): the debounce loop, the Save-row removal,
 * save-state reporting, the seq-counter reschedule for edits typed during an
 * in-flight save, 409 pausing + reload resume, the unmount/blur flushes, and
 * the host-returned-doc identity trick that skips the cursor-resetting
 * reseed. All edits are driven through the `onEditorReady` transaction seam
 * (see the module doc comment for why).
 */
describe("auto-save", () => {
  it("auto-saves on the debounce alone and renders no Save row", async () => {
    const doc = loadFixture();
    const batches: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        autoSave: true,
        autoSaveDelayMs: 30,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });
    expect(!!screen.queryByRole("button", { name: "Save" })).toBe(false);
    expect(!!screen.queryByText("Unsaved changes")).toBe(false);

    {
      const { to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt(to, " (auto)");
    }

    await waitFor(
      () => {
        expect(batches.length).toBe(1);
      },
      { timeout: 3000 },
    );
    expect(batches[0]!).toEqual([
      {
        type: "updateBlock",
        blockId: "h1",
        text: [{ insert: "Docs Model Sample (auto)" }],
      },
    ]);
  });

  it("reports save-state transitions dirty -> saving -> saved", async () => {
    const doc = loadFixture();
    const states: DocEditorSaveState[] = [];
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        autoSave: true,
        autoSaveDelayMs: 30,
        onSaveStateChange: (state) => states.push(state),
        onApplyOps: async () => {
          // A synchronous resolve completes before React ever commits the
          // isSaving render — hold it a beat so "saving" is observable.
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });

    {
      editorInstance!.commands.insertContentAt(1, "x");
    }

    // The editor reports "saved" when it starts, so wait for the save to pass through "saving".
    await waitFor(
      () => {
        expect(states.join(",")).toMatch(/saving,saved$/);
      },
      { timeout: 3000 },
    );
    // The full loop was reported in order (initial "saved" report allowed first).
    const meaningful = states.filter((state, i) => states[i - 1] !== state);
    expect(meaningful.join(",")).toContain("dirty,saving,saved");
  });

  it("keeps the doc dirty and re-saves when edits land during an in-flight save", async () => {
    const doc = loadFixture();
    const batches: DocOp[][] = [];
    const states: DocEditorSaveState[] = [];
    let releaseFirstSave: () => void = () => {};
    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        autoSave: true,
        autoSaveDelayMs: 20,
        onSaveStateChange: (state) => states.push(state),
        onApplyOps: async (ops) => {
          batches.push(ops);
          if (batches.length === 1) await firstSaveGate;
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });

    {
      const { to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt(to, " one");
    }
    // First save dispatches and blocks on the gate…
    await waitFor(
      () => {
        expect(batches.length).toBe(1);
      },
      { timeout: 3000 },
    );
    // …and a second edit lands while it is in flight.
    {
      const { to } = findTextRange(editorInstance!, "Docs Model Sample one");
      editorInstance!.commands.insertContentAt(to, " two");
    }
    releaseFirstSave();

    // The completion notices the seq moved, stays dirty, and re-saves ONLY
    // the trailing edit (diffed against the advanced baseline).
    await waitFor(
      () => {
        expect(batches.length).toBe(2);
      },
      { timeout: 3000 },
    );
    expect(batches[1]!).toEqual([
      {
        type: "updateBlock",
        blockId: "h1",
        text: [{ insert: "Docs Model Sample one two" }],
      },
    ]);
    await waitFor(() => {
      expect(states[states.length - 1]).toBe("saved");
    });
  });

  it("pauses auto-save after a 409 and resumes once the host reloads the doc", async () => {
    const doc = loadFixture();
    const batches: DocOp[][] = [];
    let stale = true;
    let editorInstance: Editor | null = null;
    const ui = (docProp: DocDocument): EditorOptions => (
      {
        document: docProp,
        autoSave: true,
        autoSaveDelayMs: 20,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return stale
            ? { ok: false, stale: true, message: "Document changed elsewhere." }
            : { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      }
    );
    const view = await renderWithClient(ui(doc));
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });

    {
      editorInstance!.commands.insertContentAt(1, "a");
    }
    await waitFor(
      () => {
        expect(screen.getByText(/Doc changed elsewhere/)).toBeTruthy();
      },
      { timeout: 3000 },
    );
    expect(batches.length).toBe(1);

    // Paused: further edits schedule nothing while the stale banner is up.
    {
      editorInstance!.commands.insertContentAt(1, "b");
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(batches.length).toBe(1);
    // A window blur or a tab switch does not retry the known conflict either.
    {
      window.dispatchEvent(new Event("blur"));
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(batches.length).toBe(1);

    // Host reload: a NEW document object reseeds the editor, clears the
    // error, and unpauses — the next edit auto-saves again.
    stale = false;
    await view.rerender(ui(loadFixture()));
    await waitFor(() => {
      expect(!!screen.queryByText(/Doc changed elsewhere/)).toBe(false);
    });
    {
      editorInstance!.commands.insertContentAt(1, "c");
    }
    await waitFor(
      () => {
        expect(batches.length).toBe(2);
      },
      { timeout: 3000 },
    );
  });

  it("flushes pending edits on unmount", async () => {
    const doc = loadFixture();
    const batches: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    const view = await renderWithClient(
      {
        document: doc,
        autoSave: true,
        // Never fires on its own — the unmount flush is the subject.
        autoSaveDelayMs: 600_000,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });
    {
      const { to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt(to, " (flushed)");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(batches.length).toBe(0);

    await view.unmount();

    await waitFor(() => {
      expect(batches.length).toBe(1);
    });
    expect(batches[0]!).toEqual([
      {
        type: "updateBlock",
        blockId: "h1",
        text: [{ insert: "Docs Model Sample (flushed)" }],
      },
    ]);
  });

  it("flushes pending edits when the window blurs", async () => {
    const doc = loadFixture();
    const batches: DocOp[][] = [];
    let editorInstance: Editor | null = null;
    await renderWithClient(
      {
        document: doc,
        autoSave: true,
        autoSaveDelayMs: 600_000,
        onApplyOps: async (ops) => {
          batches.push(ops);
          return { ok: true };
        },
        onEditorReady: (e) => {
          editorInstance = e;
        },
      },
    );
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });
    {
      editorInstance!.commands.insertContentAt(1, "y");
    }

    fireEvent.blur(window);

    await waitFor(() => {
      expect(batches.length).toBe(1);
    });
  });

  it("advances its baseline to a host-returned doc and skips the reseed when that object round-trips as the document prop", async () => {
    const doc = loadFixture();
    let serverDoc = doc;
    let counter = 0;
    let editorInstance: Editor | null = null;
    const onApplyOps = async (ops: DocOp[]) => {
      const applied = applyOps(serverDoc, ops, () => `srv-${++counter}`);
      if (!applied.ok) throw new Error("fixture ops failed to apply");
      serverDoc = applied.doc;
      return { ok: true as const, doc: serverDoc };
    };
    const ui = (docProp: DocDocument): EditorOptions => (
      {
        document: docProp,
        // Manual-save flow on purpose: the identity trick is not
        // autoSave-specific and the Save button keeps the test direct.
        onApplyOps: onApplyOps,
        onEditorReady: (e) => {
          editorInstance = e;
        },
      }
    );
    const view = await renderWithClient(ui(doc));
    await waitFor(() => {
      expect(editorInstance).toBeTruthy();
    });

    {
      const { to } = findTextRange(editorInstance!, "Docs Model Sample");
      editorInstance!.commands.insertContentAt(to, " (kept)");
    }
    await waitFor(() => {
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Saved")).toBeTruthy();
    });

    // The host feeds the SAME object back down (DocPage's setBundle) — the
    // reseed must recognize it and NOT dispatch a content reset. PM state
    // identity is the observable: setContent would produce a new state.
    const stateBeforeRoundTrip = editorInstance!.state;
    await view.rerender(ui(serverDoc));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editorInstance!.state).toBe(stateBeforeRoundTrip);
    expect(editorInstance!.getText()).toContain("Docs Model Sample (kept)");

    // A genuinely NEW document object still reseeds (control case).
    await view.rerender(ui(loadFixture()));
    await waitFor(() => {
      expect(editorInstance!.state).not.toBe(stateBeforeRoundTrip);
      expect(editorInstance!.getText()).not.toContain("(kept)");
    });
  });
});

describe("heading case on save", () => {
  async function open(withTitle = false) {
    const { headingCaseFixOps, titleHeadingFixOps } = await import("@codecaine-ai/docs-model/lint");
    let stored: DocDocument = {
      schemaVersion: 1, id: "heading-save", title: "Guide", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: withTitle ? ["title"] : ["h", "p"] },
        ...(withTitle ? {
          title: { id: "title", type: "heading" as const, props: { level: 1 }, text: [{ insert: "Guide" }], children: ["h", "p"] },
        } : {}),
        h: { id: "h", type: "heading", props: { level: 2 }, text: [{ insert: "Before" }], children: [] },
        p: { id: "p", type: "paragraph", props: {}, text: [{ insert: "Body" }], children: [] },
      },
    };
    const batches: DocOp[][] = [];
    const flushRef: EditorOptions["flushRef"] = { current: null };
    const view = await mountEditor({
      document: stored,
      flushRef,
      onApplyOps: async ops => {
        batches.push(ops);
        const applied = applyOps(stored, ops);
        if (!applied.ok) throw new Error("Save failed");
        const fixes = [...titleHeadingFixOps(applied.doc), ...headingCaseFixOps(stored, applied.doc)];
        const fixed = applyOps(applied.doc, fixes);
        if (!fixed.ok) throw new Error("Normalization failed");
        stored = fixed.doc;
        return { ok: true, doc: stored, normalization: { ops: fixes, message: "Headings corrected" } };
      },
    });
    const editor = view.editor()!;
    editor.commands.insertContentAt(findTextRange(editor, "Before"), "check the mount");
    return { editor, batches, flush: flushRef.current! };
  }

  it("shows the saved heading, keeps the selection and undoes the edit in one step", async () => {
    const { editor, flush } = await open();
    const { from } = findTextRange(editor, "check the mount");
    editor.commands.setTextSelection({ from: from + 2, to: from + 11 });
    const selection = editor.state.selection.toJSON();
    await flush();
    expect(editor.getText()).toContain("Check the Mount");
    expect(editor.state.selection.toJSON()).toEqual(selection);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getText()).toContain("Before");
    expect(editor.commands.redo()).toBe(true);
    expect(editor.getText()).toContain("Check the Mount");
  });

  it("does not resend a heading when the body changes during save", async () => {
    const { editor, batches, flush } = await open();
    const saving = flush();
    expect(batches).toHaveLength(1);
    editor.commands.insertContentAt(findTextRange(editor, "Body").to, " typed");
    const caret = editor.state.selection.head;
    await saving;
    expect(editor.getText()).toContain("Check the Mount");
    expect(editor.state.selection.head).toBe(caret);
    await flush();
    expect(batches[1]).toEqual([{ type: "updateBlock", blockId: "p", text: [{ insert: "Body typed" }] }]);
  });

  it("leaves a replacement word for the next save even when its first letter matches", async () => {
    const { editor, flush } = await open();
    const saving = flush();
    const { from, to } = findTextRange(editor, "check the mount");
    editor.commands.insertContentAt({ from: from + 10, to }, "motor");
    await saving;
    expect(editor.getText()).toContain("Check the motor");
    await flush();
    expect(editor.getText()).toContain("Check the Motor");
  });

  it("keeps a new heading's marks and saved id on the next edit", async () => {
    const { editor, batches, flush } = await open();
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "docHeading", attrs: { level: 2 },
      content: [{ type: "docBlockText", content: [
        { type: "text", text: "test", marks: [{ type: "bold" }] },
        { type: "text", text: " the " },
        { type: "text", text: "motor", marks: [{ type: "code" }] },
      ] }],
    });
    await flush();
    expect(editor.getText()).toContain("Test the motor");
    const { to } = findTextRange(editor, "Test");
    expect(editor.state.doc.resolve(to).nodeBefore?.marks[0]?.type.name).toBe("bold");
    editor.commands.insertContentAt(findTextRange(editor, "Body").to, " changed");
    await flush();
    expect(batches[1]).toEqual([{ type: "updateBlock", blockId: "p", text: [{ insert: "Body changed" }] }]);
  });

  it("keeps typing in the same heading across title removal and the next save", async () => {
    const { editor, batches, flush } = await open(true);
    const saving = flush();
    expect(batches).toHaveLength(1);
    // Start a separate typing group without waiting for the history timeout.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const { from } = findTextRange(editor, "check the mount");
    editor.commands.insertContentAt(from + 10, "front ");
    await saving;
    expect(editor.getText()).not.toContain("Guide");
    const updated = findTextRange(editor, "Check the front Mount");
    expect(editor.state.selection.head).toBe(updated.from + 16);
    await flush();
    expect(batches[1]).toEqual([{ type: "updateBlock", blockId: "h", text: [{ insert: "Check the front Mount" }] }]);
    expect(editor.getText()).toContain("Check the Front Mount");
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getText()).toContain("Check the Mount");
  });
});

for (const editDuringSave of [false, true]) {
  it(`reconciles automatic title cleanup without recreating it${editDuringSave ? " while preserving in-flight typing" : ""}`, async () => {
    const { titleHeadingFixOps } = await import("@codecaine-ai/docs-model/lint");
    const doc: DocDocument = { schemaVersion: 1, id: "title-test", title: "Guide", root: "root", blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["title", "p"] },
      title: { id: "title", type: "heading", props: { level: 1 }, text: [{ insert: "Guide" }], children: [] },
      p: { id: "p", type: "paragraph", props: {}, text: [{ insert: "Body" }], children: [] },
    } };
    let persisted = doc;
    let editor: Editor | null = null;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const batches: DocOp[][] = [];
    await renderWithClient({
      document: doc,
      onEditorReady: e => { editor = e; },
      onApplyOps: async ops => {
      batches.push(ops);
      const applied = applyOps(persisted, ops);
      if (!applied.ok) throw new Error("Save failed");
      const fixes = titleHeadingFixOps(applied.doc);
      const fixed = applyOps(applied.doc, fixes);
      if (!fixed.ok) throw new Error("Normalization failed");
      persisted = fixed.doc;
      if (batches.length === 1) await gate;
      return { ok: true, doc: persisted, ...(fixes.length ? { normalization: { ops: fixes, message: "Title corrected" } } : {}) };
    },
    });
    await waitFor(() => expect(editor).toBeTruthy());
    { editor!.commands.insertContentAt(findTextRange(editor!, "Body").to, " first"); }
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(batches).toHaveLength(1));
    if (editDuringSave) { editor!.commands.insertContentAt(findTextRange(editor!, "Body first").to, " second"); }
    { release(); await gate; }
    await waitFor(() => expect(editor!.getText()).not.toContain("Guide"));
    expect(editor!.getText()).toContain(editDuringSave ? "Body first second" : "Body first");
    { editor!.commands.insertContentAt(findTextRange(editor!, editDuringSave ? "Body first second" : "Body first").to, " last"); }
    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(batches).toHaveLength(2));
    expect(persisted.blocks.title).toBeUndefined();
    expect(persisted.blocks.p?.text?.[0]?.insert).toBe(editDuringSave ? "Body first second last" : "Body first last");
    expect(batches[1]!.some(op => op.type === "insertBlock" && op.blockType === "heading")).toBe(false);
  });
}

/**
 * A table cell and an outline line hold typed text for a short debounce before
 * they write it to the editor's doc. These tests act inside that window.
 */
describe("text a cell or an outline line has not written to the doc yet", () => {
  const docOf = (type: "structured-table" | "process-outline", props: Record<string, unknown>): DocDocument => ({
    schemaVersion: 1,
    id: "pending-text",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["b1"] },
      b1: { id: "b1", type, props, children: [] },
    },
  });
  const table = (rows: string[][]) => docOf("structured-table", { columns: ["A", "B"], rows });
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const cellAt = (container: HTMLElement, index: number) =>
    container.querySelectorAll<HTMLElement>('tbody [role="textbox"]')[index]!;
  const lineAt = (container: HTMLElement, path: string) =>
    container.querySelector<HTMLElement>(`[data-process-outline-step="${path}"]`)!;

  const typeInCell = async (container: HTMLElement, index: number, text: string) => {
    const cell = cellAt(container, index);
    const editor = ensureCellEditor(cell)!;
    editor.view.focus();
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }, { emitUpdate: true });
    return cell;
  };
  const typeInLine = async (container: HTMLElement, index: number, text: string) => {
    fireEvent.mouseDown(lineAt(container, String(index)));
    await waitFor(() => expect(lineAt(container, String(index)).getAttribute("data-process-outline-step-editing")).toBe("true"));
    await pause(0);
    const line = lineAt(container, String(index));
    line.textContent = text;
    fireEvent.input(line);
    return line;
  };
  const blocks = [
    {
      name: "table cell",
      document: table([["One", "Two"]]),
      type: typeInCell,
      textAt: (container: HTMLElement, index: number) => cellAt(container, index).textContent,
      propsOf: (first: string, second: string) => ({ rows: [[first, second]] }),
    },
    {
      name: "outline line",
      document: docOf("process-outline", { steps: [{ text: "One" }, { text: "Two" }] }),
      type: typeInLine,
      textAt: (container: HTMLElement, index: number) => lineAt(container, String(index)).textContent,
      propsOf: (first: string, second: string) => ({ steps: [{ text: first }, { text: second }] }),
    },
  ];

  async function open(document: DocDocument, options: Partial<EditorOptions> = {}) {
    const saves: DocOp[][] = [];
    const mounted = await mountEditor({
      document,
      autoSave: true,
      autoSaveDelayMs: 50,
      onApplyOps: async (ops) => {
        saves.push(ops);
        return { ok: true };
      },
      ...options,
    });
    await waitFor(() => expect(mounted.container.querySelector('[role="textbox"], [data-process-outline-step]')).toBeTruthy());
    await pause(0);
    return { ...mounted, saves };
  }

  for (const block of blocks) {
    it(`${block.name}: an undo right after typing leaves nothing for the next edit to write back`, async () => {
      const { container, saves } = await open(block.document);
      const target = await block.type(container, 1, "typed");
      await pause(20);
      fireEvent.keyDown(target, { key: "z", ctrlKey: true });
      await pause(50);
      const undone = block.textAt(container, 1);
      await block.type(container, 0, "First");
      await waitFor(() => expect(saves.length).toBeGreaterThan(0));
      expect(saves.at(-1)).toMatchObject([{ type: "updateBlock", props: block.propsOf("First", "Two") }]);
      expect(undone).toBe("Two");
    });

    for (const exit of ["an unmount", "a blur and an unmount"]) {
      it(`${block.name}: ${exit} right after typing saves the text and asks for no draft lock`, async () => {
        const { container, saves, unmount } = await open(block.document, { client: fakeClient, projectId: "p", documentPath: "d" });
        const target = await block.type(container, 1, "typed");
        if (exit !== "an unmount") target.blur();
        await unmount();
        expect(saves).toMatchObject([[{ type: "updateBlock", props: block.propsOf("One", "typed") }]]);
        expect(acquireCalls).toEqual([]);
      });
    }

    it(`${block.name}: flushRef right after typing saves the text once and keeps the focus`, async () => {
      const flushRef: { current: (() => Promise<void>) | null } = { current: null };
      const { container, saves } = await open(block.document, { flushRef });
      const target = await block.type(container, 1, "typed");
      await flushRef.current!();
      expect(saves).toMatchObject([[{ type: "updateBlock", props: block.propsOf("One", "typed") }]]);
      await pause(450);
      expect(saves).toHaveLength(1);
      expect(document.activeElement).toBe(target);
    });

    it(`${block.name}: a lock right after typing saves the text first`, async () => {
      const { container, saves, rerender } = await open(block.document);
      await block.type(container, 1, "typed");
      await rerender({ locked: true });
      expect(saves).toMatchObject([[{ type: "updateBlock", props: block.propsOf("One", "typed") }]]);
      expect(container.textContent).toContain("typed");
    });
  }

  it("unsaved text that a new version of the page replaces is set aside, and the user can take it back", async () => {
    const paragraph = (text: string): DocDocument => ({
      schemaVersion: 1,
      id: "pending-text",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
        p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: text }], children: [] },
      },
    });
    const { container, rerender, editor } = await mountEditor({
      document: paragraph("saved"),
      autoSave: true,
      autoSaveDelayMs: 60_000,
      onApplyOps: async () => ({ ok: true }),
    });
    editor()!.commands.insertContentAt(1, "typed ");
    await rerender({ document: paragraph("reverted") });
    expect(editor()!.getText()).toContain("reverted");
    await waitFor(() => expect(container.querySelector("[data-doc-editor-kept-draft]")).toBeTruthy());
    fireEvent.click(Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Use my draft")!);
    await waitFor(() => expect(editor()!.getText()).toContain("typed"));
  });

  it("a host that shows its saved page before the save returns gets no set-aside banner", async () => {
    let page: DocDocument = {
      schemaVersion: 1,
      id: "echo",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
        p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "saved" }], children: [] },
      },
    };
    let show = async (_document: DocDocument) => {};
    let saves = 0;
    const { container, rerender, editor } = await mountEditor({
      document: page,
      autoSave: true,
      autoSaveDelayMs: 20,
      onApplyOps: async (ops) => {
        const applied = applyOps(page, ops);
        if (!applied.ok) return { ok: false, stale: false, message: "refused" };
        page = applied.doc;
        await show(page);
        saves += 1;
        return { ok: true, doc: page };
      },
    });
    show = (document) => rerender({ document });
    editor()!.commands.insertContentAt(1, "typed ");
    await waitFor(() => expect(saves).toBe(1));
    await pause(20);
    expect(JSON.stringify(page)).toContain("typed");
    expect(editor()!.getText()).toContain("typed");
    expect(container.querySelector("[data-doc-editor-kept-draft]")).toBeNull();
  });

  it("typed cell text never overwrites a row that an outside edit put in its place", async () => {
    const { container, saves, rerender, editor } = await open(table([["x", "y"]]));
    await typeInCell(container, 0, "typed");
    await rerender({ document: table([["new", "n"], ["x", "y"]]) });
    await pause(450);
    const rows = editor()!.state.doc.firstChild!.attrs.blockProps.rows as string[][];
    expect(rows.flat()).toContain("new");
    expect(JSON.stringify(saves)).not.toContain('["typed","n"]');
  });

  it("typed cell text survives an outside edit that leaves its row in place", async () => {
    const { container, saves, rerender } = await open(table([["", ""], ["", ""]]));
    await typeInCell(container, 0, "typed");
    await rerender({ document: table([["", ""], ["", ""], ["new", "n"]]) });
    await waitFor(() => expect(saves.length).toBeGreaterThan(0));
    expect(saves.at(-1)).toMatchObject([{ props: { rows: [["typed", ""], ["", ""], ["new", "n"]] } }]);
  });
});
