import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import type { Editor } from "@tiptap/core";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";

import { ensureCellEditor } from "../../../../docs-viewer/src/components/structured-table/editor/EditableCell";
import { createDocsServeApp } from "../../../src/server";
import { applyDocOps, getBundle, stageProposal, undoPatch, ApiError } from "../data/api";
import { getSessionId } from "../data/session";
import { DocPage, type DocPageProps } from "../_components/DocPage";

/**
 * DocPage's workbench integration tests (split from workbench.test.ts, which
 * holds the Effect UI shell's). They mount the Effect UI DocPage with
 * BrowserHost, as App does, with the topbar slot App gives it.
 *
 * Workbench integration tests: the REAL serve app (docs-server routes over a
 * temp docs tree) handles every request — `globalThis.fetch` is stubbed to
 * route the SPA's relative URLs straight into `app.handle`, so the ops
 * 409/423 paths, the annotation create/resolve contract, undo single-use, and
 * the SSE fetch-stream fallback are all exercised end-to-end with no
 * network. (Mirrors the fake-DocsClient injection pattern of the
 * docs-viewer suites, but with the genuine backend behind the seam.)
 */

let docsRoot: string;
let repoRoot: string;
let app: ReturnType<typeof createDocsServeApp>;
let realFetch: typeof fetch;

function docJson(
  id: string,
  title: string,
  text: string,
  options?: {
    rootProps?: Record<string, unknown>;
    paragraphProps?: Record<string, unknown>;
  },
) {
  return {
    schemaVersion: 1,
    id,
    title,
    root: "root-1",
    blocks: {
      "root-1": {
        id: "root-1",
        type: "paragraph",
        props: options?.rootProps ?? {},
        children: ["para-1"],
      },
      "para-1": {
        id: "para-1",
        type: "paragraph",
        props: options?.paragraphProps ?? {},
        text: [{ insert: text }],
        children: [],
      },
    },
  };
}

const BUNDLES: Array<[string, string]> = [
  ["10-guide", "Guide"],
  ["30-stale", "Stale"],
  ["40-locked", "Locked"],
  ["50-annotations", "Annotations"],
  ["55-hover", "Hover"],
  ["56-range", "Range"],
  ["60-live", "Live"],
  ["65-autosave", "Autosave"],
  ["70-edit", "Edit"],
  ["75-flush", "Flush"],
  ["76-nav", "Nav"],
  ["80-rename", "Rename"],
  ["77-nav-target", "NavTarget"],
  ["78-nav-saving", "NavSaving"],
  ["80-undo", "Undo"],
  ["90-lab", "Lab"],
  ["91-stale-proposal", "StaleProposal"],
  ["92-mode", "Mode"],
  ["93-title-nav", "TitleNav"],
  ["94-title-mode", "TitleMode"],
  ["95-nav-title", "NavSaving"],
  ["96-undo-dirty", "UndoDirty"],
  ["96-undo-lock", "UndoLock"],
  ["97-undo-nav", "UndoNav"],
  ["98-undo-typing", "UndoTyping"],
  ["99-undo-foreign", "UndoForeign"],
];

/**
 * A debounce delay no test will ever wait out (the max-wait bound scales
 * with it, so it can't fire early either) — used wherever a test needs the
 * doc to STAY dirty until an explicit Cmd+S flush or unmount.
 */
const NEVER_AUTOSAVE_MS = 600_000;

/** Cmd+S — DocEditor's manual flush (the workbench has no Save button). The editor hears it on the document. */
function pressSaveShortcut() {
  fireEvent.keyDown(document, { key: "s", metaKey: true });
}

function saveStateAttr(): string | null {
  return (
    document.querySelector("[data-docs-save-state]")?.getAttribute("data-docs-save-state") ??
    null
  );
}

/** Raw request against the serve app (bypasses the SPA data layer). */
async function rawRequest(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}

async function postOpsAs(
  sessionId: string,
  path: string,
  text: string,
): Promise<{ hash: string; patch_id: string }> {
  const bundle = await getBundle(path);
  const response = await rawRequest("/api/ops", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path,
      ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: text }] }],
      expected_hash: bundle.doc_hash,
      session_id: sessionId,
    }),
  });
  if (!response.ok) throw new Error(`postOpsAs failed: ${response.status}`);
  return (await response.json()) as { hash: string; patch_id: string };
}

type Mounted = { scope: Scope.Closeable; container: HTMLElement };
const mounted: Array<Mounted> = [];
let mounts = 0;

/** Mounts DocPage as App does, with a topbar slot for its page actions. */
async function renderDocPage(
  path: string,
  options?: {
    onEditorReady?: (editor: Editor) => void;
    isStatic?: boolean;
    autoSaveDelayMs?: number;
  },
) {
  // The shell topbar's action slot: DocPage puts its save state, undo and AI
  // toggle in it (App renders the real one).
  const topbar = document.createElement("div");
  topbar.setAttribute("data-test-topbar-actions", "");
  document.body.appendChild(topbar);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const props = (currentPath: string): DocPageProps => ({
    path: currentPath,
    isStatic: options?.isStatic ?? false,
    sidePeekOpen: false,
    alignment: "left",
    topbarActionsTarget: topbar,
    ...(options?.autoSaveDelayMs !== undefined ? { autoSaveDelayMs: options.autoSaveDelayMs } : {}),
    ...(options?.onEditorReady ? { onEditorReady: options.onEditorReady } : {}),
  });
  const scope = Scope.makeUnsafe("sequential");
  const root = await Effect.runPromise(
    BrowserHost.mountEffect(DocPage, props(path), container, { head: false, key: `doc-page-${++mounts}` }).pipe(Scope.provide(scope)),
  );
  mounted.push({ scope, container });
  return { rerenderPath: (nextPath: string) => root.setProps(props(nextPath)) };
}

async function cleanup() {
  for (const { scope, container } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    container.remove();
  }
}

/** Types into the composer's textarea, as a user's edit does: the composer hears `input`. */
function typeInto(field: HTMLElement, value: string) {
  (field as HTMLTextAreaElement).value = value;
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
}

/** Lets the renders and mounts that are due run: before a check that something did NOT appear. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

/** The topbar's AI toggle, then the annotate surface it opens (a render later). */
async function showAiPanel() {
  fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
  await waitFor(() => {
    expect(document.querySelector('[data-annotation-targeting="true"] [data-block-id]')).toBeTruthy();
  });
}

/** Edits the page H1 and leaves it, as a user's title edit does. */
function commitTitle(text: string) {
  const title = document.querySelector(".docs-page-title") as HTMLElement;
  title.textContent = text;
  fireEvent.blur(title);
}

async function readDoc(path: string) {
  return JSON.parse(await readFile(join(docsRoot, path, "doc.json"), "utf8"));
}

async function makeEditorDirty(getEditor: () => Editor | null, text: string) {
  await waitFor(() => {
    expect(getEditor()).toBeTruthy();
  });
  getEditor()!.commands.insertContentAt(1, text);
  await waitFor(() => {
    expect(saveStateAttr()).toBe("dirty");
  });
}

beforeAll(async () => {
  repoRoot = await mkdtemp(join(tmpdir(), "docs-workbench-test-"));
  docsRoot = join(repoRoot, "docs");
  await mkdir(docsRoot, { recursive: true });
  for (const [path, title] of BUNDLES) {
    await mkdir(join(docsRoot, path), { recursive: true });
    await writeFile(
      join(docsRoot, path, "doc.json"),
      JSON.stringify(docJson(`doc-${path}`, title, `Hello from ${title}`), null, 2),
    );
  }
  await mkdir(join(docsRoot, "67-invalid-props"), { recursive: true });
  await writeFile(
    join(docsRoot, "67-invalid-props", "doc.json"),
    JSON.stringify(
      docJson("doc-67-invalid-props", "Invalid Props", "Legacy editable text", {
        paragraphProps: { legacy: true },
      }),
      null,
      2,
    ),
  );
  app = createDocsServeApp({ docsRoot });

  // Route the SPA's relative fetches into the real app, no network.
  realFetch = globalThis.fetch;
  const stub = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost/");
    return app.handle(new Request(url.toString(), init));
  }) as typeof fetch;
  globalThis.fetch = stub;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await rm(repoRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await cleanup();
  for (const slot of document.querySelectorAll("[data-test-topbar-actions]")) slot.remove();
  window.location.hash = "";
  localStorage.clear();
});

describe("static doc page", () => {
  it("static mode renders read-only: no mode switcher, no undo, content still renders", async () => {
    await renderDocPage("10-guide", { isStatic: true });
    await waitFor(() => {
      expect(screen.getByText("Hello from Guide")).toBeTruthy();
    });
    expect(!!document.querySelector("[data-lab-dock]")).toBe(false);
    expect(!!document.querySelector("[data-docs-undo]")).toBe(false);
    // No editor and no save indicator either — static is read-only.
    expect(!!document.querySelector('[data-doc-editor="true"]')).toBe(false);
    expect(saveStateAttr()).toBe(null);
    // The annotate targeting layer is read-only-hidden too: hovering a block
    // produces no ring and no chip.
    const block = document.querySelector('[data-block-id="para-1"]');
    expect(block).toBeTruthy();
    fireEvent.mouseMove(block!);
    await settle();
    expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(false);
    expect(!!document.querySelector("[data-annotation-chip]")).toBe(false);
  });

});

describe("edit mode save loop", () => {
  it.each(["older", "current"])("a cut with pending text keeps the draft or saves the whole batch (%s tab)", async (tab) => {
    const path = `media-cut-${tab}`;
    const page = docJson(path, "Map", "First stop.");
    const props = { html: "<p>Map</p>", title: "HTML diagram", caption: "North road" };
    page.blocks["root-1"].children.push("map");
    const map = { id: "map", type: "html", props, children: [] };
    await mkdir(join(docsRoot, path));
    await writeFile(join(docsRoot, path, "doc.json"), JSON.stringify({ ...page, blocks: { ...page.blocks, map } }));
    const original = await getBundle(path);
    const routed = globalThis.fetch;
    if (tab === "older") {
      // Reproduce the request an already open tab sends to the upgraded server.
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== "api/ops" || typeof init?.body !== "string") return routed(input, init);
        const body = JSON.parse(init.body);
        delete body.preserves_media_text;
        return routed(input, { ...init, body: JSON.stringify(body) });
      }) as typeof fetch;
    }
    try {
      let editor: Editor | null = null;
      const view = await renderDocPage(path, { onEditorReady: e => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
      await waitFor(() => expect(editor).toBeTruthy());
      editor!.commands.insertContentAt(2, "Pending ");
      const doc = editor!.state.doc;
      const from = doc.child(0).nodeSize;
      expect(doc.child(1).type.name).toBe("docHtml");
      editor!.commands.deleteRange({ from, to: from + doc.child(1).nodeSize });
      await waitFor(() => expect(saveStateAttr()).toBe("dirty"));
      pressSaveShortcut();

      if (tab === "older") {
        await screen.findByText(/Undo the media change/);
        expect(saveStateAttr()).toBe("error");
        expect(editor!.getText()).toContain("Pending First stop.");
        expect(await getBundle(path)).toEqual(original);
        expect(editor!.commands.undo()).toBe(true);
        pressSaveShortcut();
      }
      await waitFor(() => expect(saveStateAttr()).toBe("saved"));
      const reloaded = await getBundle(path);
      expect(reloaded.doc).toMatchObject({ blocks: { "para-1": { text: [{ insert: "Pending First stop." }] } } });
      if (tab === "older") expect(reloaded.doc).toMatchObject({ blocks: { map } });
      else expect(reloaded.doc).not.toHaveProperty("blocks.map");

      view.rerenderPath("10-guide");
      await screen.findByText("Hello from Guide");
      view.rerenderPath(path);
      await screen.findByText("Pending First stop.");
      expect(screen.queryByText("North road") !== null).toBe(tab === "older");
    } finally {
      globalThis.fetch = routed;
    }
  });

  it("shows the rejected op path and validation message instead of only the generic detail", async () => {
    let editor: Editor | null = null;
    await renderDocPage("67-invalid-props", {
      onEditorReady: (instance) => (editor = instance),
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });

    await waitFor(() => expect(screen.getByText("Legacy editable text")).toBeTruthy());
    await makeEditorDirty(() => editor, "EDIT ");
    pressSaveShortcut();

    await waitFor(() => {
      expect(screen.getByText(/\$\.op\.props\.legacy: Unexpected property/)).toBeTruthy();
      expect(saveStateAttr()).toBe("error");
    });
  });

  it("auto-saves through /api/ops on the debounce alone (no manual action)", async () => {
    let editor: Editor | null = null;
    await renderDocPage("65-autosave", { onEditorReady: (e) => (editor = e), autoSaveDelayMs: 40 });

    await waitFor(() => {
      expect(screen.getByText("Hello from Autosave")).toBeTruthy();
      expect(editor).toBeTruthy();
    });
    editor!.commands.insertContentAt(1, "AUTOMARK ");

    // No Cmd+S, no button — the debounce persists the edit on its own.
    await waitFor(
      async () => {
        const raw = await readFile(join(docsRoot, "65-autosave", "doc.json"), "utf8");
        expect(raw).toContain("AUTOMARK");
      },
      { timeout: 5000 },
    );
    await waitFor(() => {
      expect(saveStateAttr()).toBe("saved");
    });
    // The editor kept its content across its own save reflecting back (no
    // reseed): the draft text is still present exactly once.
    expect(editor!.getText()).toContain("AUTOMARK");
  });

  it("saves ops through /api/ops (hash precondition) on Cmd+S, persists to disk, and undoes once from the header", async () => {
    let editor: Editor | null = null;
    await renderDocPage("70-edit", {
      onEditorReady: (e) => (editor = e),
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });

    await waitFor(() => {
      expect(screen.getByText("Hello from Edit")).toBeTruthy();
    });
    await makeEditorDirty(() => editor, "EDITMARK ");

    pressSaveShortcut();
    await waitFor(
      () => {
        expect(saveStateAttr()).toBe("saved");
      },
      { timeout: 5000 },
    );

    // The op batch landed on disk.
    const savedRaw = await readFile(join(docsRoot, "70-edit", "doc.json"), "utf8");
    expect(savedRaw).toContain("EDITMARK");

    // The save recorded an undoable patch; one click reverts it.
    const undoButton = await screen.findByText("Undo last save");
    fireEvent.click(undoButton);
    await waitFor(() => {
      expect(screen.getByText("Undo applied.")).toBeTruthy();
    });
    const revertedRaw = await readFile(join(docsRoot, "70-edit", "doc.json"), "utf8");
    expect(revertedRaw).not.toContain("EDITMARK");
    // Single-use: the affordance is consumed.
    expect(!!screen.queryByText("Undo last save")).toBe(false);
  });

  /** Holds each answer of the undo route until `answer` runs. The server has done the undo by then. */
  function holdUndoAnswer() {
    const routed = globalThis.fetch;
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    let arrived = false;
    let answered = false;
    let reloads = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await routed(input, init);
      if (String(input).includes("api/undo")) {
        arrived = true;
        await held;
        answered = true;
      } else if (answered && String(input).includes("api/bundle")) reloads += 1;
      return response;
    }) as typeof fetch;
    return {
      arrived: () => arrived,
      /** How often the page fetched itself again after the answer. */
      reloads: () => reloads,
      answer: () => answer(),
      restore: () => {
        answer();
        globalThis.fetch = routed;
      },
    };
  }
  const undoNotice = () => document.querySelector("[data-docs-undo-notice]")?.textContent ?? null;

  it("undoes the last save while the page's own session holds the draft lock", async () => {
    let editor: Editor | null = null;
    await renderDocPage("96-undo-lock", { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
    await makeEditorDirty(() => editor, "SavedText ");
    pressSaveShortcut();
    const undoButton = await screen.findByText("Undo last save");
    await waitFor(() => expect(saveStateAttr()).toBe("saved"));
    // The release after a save can come later than the undo, so the own lock can still be there.
    const lock = await rawRequest("/api/draft-lock/acquire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "96-undo-lock", kind: "doc", sessionId: getSessionId() }),
    });
    expect(lock.status).toBe(200);
    fireEvent.click(undoButton);
    await waitFor(async () => expect(JSON.stringify(await readDoc("96-undo-lock"))).not.toContain("SavedText"));
    await waitFor(() => expect(undoNotice()).toBe("Undo applied."));
  });

  it("does not undo under unsaved text, so leaving the page right after the click still saves that text", async () => {
    let editor: Editor | null = null;
    const view = await renderDocPage("96-undo-dirty", { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
    await makeEditorDirty(() => editor, "SavedText ");
    pressSaveShortcut();
    const undoButton = await screen.findByText("Undo last save");
    await waitFor(() => expect(saveStateAttr()).toBe("saved"));

    await makeEditorDirty(() => editor, "DraftText ");
    fireEvent.click(undoButton);
    await waitFor(() => expect(undoNotice()).toContain("Not undone: the page has unsaved changes."));
    view.rerenderPath("77-nav-target");
    await waitFor(async () => {
      const page = JSON.stringify(await readDoc("96-undo-dirty"));
      for (const text of ["SavedText", "DraftText"]) expect(page).toContain(text);
    });
  });

  it.each([
    ["98-undo-typing", "a paragraph"],
    ["98-undo-cell", "a table cell whose row the undo moves"],
  ] as const)("text typed while the undo runs stays in the page, also when no live event has announced the undo (%s: %s)", async (path) => {
    const inCell = path === "98-undo-cell";
    if (inCell) {
      const page = docJson("doc-98-undo-cell", "UndoCell", "Hello from UndoCell");
      const table = { id: "table-1", type: "structured-table", props: { columns: ["A", "B"], rows: [["one", "two"]] }, children: [] };
      page.blocks["root-1"].children.push("table-1");
      await mkdir(join(docsRoot, path), { recursive: true });
      await writeFile(join(docsRoot, path, "doc.json"), JSON.stringify({ ...page, blocks: { ...page.blocks, "table-1": table } }));
    }
    let editor: Editor | null = null;
    const live = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("api/events") ? new Promise<Response>(() => {}) : live(input, init)) as typeof fetch;
    await renderDocPage(path, { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
    await makeEditorDirty(() => editor, "SavedText ");
    if (inCell) {
      editor!.state.doc.descendants((node, pos) => {
        if (node.type.name !== "docStructuredTable") return;
        const blockProps = { ...node.attrs.blockProps, rows: [["SavedText", "row"], ["one", "two"]] };
        editor!.view.dispatch(editor!.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockProps }));
      });
    }
    pressSaveShortcut();
    const undoButton = await screen.findByText("Undo last save");
    await waitFor(() => expect(saveStateAttr()).toBe("saved"));
    // The lock of the save is gone, so only the typing is under test.
    await waitFor(async () => {
      const probe = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, kind: "doc", sessionId: "probe" }) };
      expect((await rawRequest("/api/draft-lock/acquire", probe)).status).toBe(200);
      await rawRequest("/api/draft-lock/release", probe);
    });
    const undo = holdUndoAnswer();
    try {
      fireEvent.click(undoButton);
      await waitFor(() => expect(undo.arrived()).toBe(true));
      expect(JSON.stringify(await readDoc(path))).not.toContain("SavedText");
      if (inCell) {
        const cell = ensureCellEditor(document.querySelectorAll<HTMLElement>('tbody [role="textbox"]')[2]!)!;
        cell.view.focus();
        cell.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "DraftText" }] }] }, { emitUpdate: true });
      } else editor!.commands.insertContentAt(1, "DraftText ");
      undo.answer();
      await waitFor(() => expect(undo.reloads()).toBeGreaterThan(0));
      for (let i = 0; i < 5; i++) await settle();
      expect(JSON.stringify(editor!.getJSON())).toContain("DraftText");
      expect(saveStateAttr()).toBe("dirty");
      // A cell hands its text over later, so the page cannot name it in the notice yet.
      expect(undoNotice()).toBe(inCell ? "Undo applied." : "Undo applied. Your unsaved text is kept.");

      // The next save must not put the undone text back by itself: it stops, and the user chooses.
      pressSaveShortcut();
      fireEvent.click(await screen.findByRole("button", { name: "Reload doc" }));
      const useDraft = await screen.findByRole("button", { name: "Use my draft" });
      expect(JSON.stringify(await readDoc(path))).not.toContain("SavedText");
      fireEvent.click(useDraft);
      pressSaveShortcut();
      await waitFor(async () => expect(JSON.stringify(await readDoc(path))).toContain("DraftText"));
    } finally {
      undo.restore();
      globalThis.fetch = live;
    }
  });

  it("another session's draft lock still refuses the undo, and the page keeps its text and the button", async () => {
    let editor: Editor | null = null;
    await renderDocPage("99-undo-foreign", { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
    await makeEditorDirty(() => editor, "SavedText ");
    pressSaveShortcut();
    const undoButton = await screen.findByText("Undo last save");
    await waitFor(() => expect(saveStateAttr()).toBe("saved"));
    const acquire = () => rawRequest("/api/draft-lock/acquire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "99-undo-foreign", kind: "doc", sessionId: "rival-session" }),
    });
    await waitFor(async () => expect((await acquire()).status).toBe(200));
    fireEvent.click(undoButton);
    await waitFor(() => expect(undoNotice()).toContain("another session is editing this file"));
    expect(JSON.stringify(await readDoc("99-undo-foreign"))).toContain("SavedText");
    expect(editor!.getText()).toContain("SavedText");
    expect(!!screen.queryByText("Undo last save")).toBe(true);
  });

  it("an undo that answers after the user opened another page changes nothing there", async () => {
    let editor: Editor | null = null;
    const ready = { onEditorReady: (e: Editor) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS };
    const view = await renderDocPage("97-undo-nav", ready);
    await makeEditorDirty(() => editor, "UndoneText ");
    pressSaveShortcut();
    const undoButton = await screen.findByText("Undo last save");
    const undo = holdUndoAnswer();
    try {
      fireEvent.click(undoButton);
      await waitFor(() => expect(undo.arrived()).toBe(true));
      const outgoing = editor!;
      view.rerenderPath("77-nav-target");
      await waitFor(() => expect(screen.getByText("Hello from NavTarget")).toBeTruthy());
      await waitFor(() => expect(outgoing.isDestroyed).toBe(true));
      // The other page has text of its own and a save to undo.
      await makeEditorDirty(() => editor, "TargetSaved ");
      pressSaveShortcut();
      await screen.findByText("Undo last save");
      await makeEditorDirty(() => editor, "TargetDraft ");
      undo.answer();
      await settle();
      await settle();
      expect(JSON.stringify(await readDoc("97-undo-nav"))).not.toContain("UndoneText");
      expect(undoNotice()).toBeNull();
      expect(editor!.getText()).toContain("TargetDraft");
      expect(saveStateAttr()).toBe("dirty");
      expect(!!screen.queryByText("Undo last save")).toBe(true);
    } finally {
      undo.restore();
    }
  });

  it("a 409 stale save keeps the draft and shows the stale banner with a reload option", async () => {
    let editor: Editor | null = null;
    await renderDocPage("30-stale", {
      onEditorReady: (e) => (editor = e),
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });

    await waitFor(() => {
      expect(screen.getByText("Hello from Stale")).toBeTruthy();
    });

    // Dirty FIRST: while dirty the SSE-driven auto-refresh is suppressed, so
    // the rival change below leaves our hash stale instead of reseeding us.
    await makeEditorDirty(() => editor, "MY DRAFT ");

    // Going dirty acquired OUR draft lock; drop it via a raw release
    // (simulating TTL expiry) so the rival's write is admitted. The release
    // may race the in-flight acquire, so the rival write retries under
    // waitFor until the lock is really gone.
    await waitFor(async () => {
      await rawRequest("/api/draft-lock/release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: "30-stale", kind: "doc", sessionId: getSessionId() }),
      });
      await postOpsAs("rival-session", "30-stale", "Rewritten elsewhere");
    });

    pressSaveShortcut();

    await waitFor(() => {
      expect(screen.getByText(/Doc changed elsewhere — reload to continue/)).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Reload doc" })).toBeTruthy();
    // The header indicator reflects the failed save…
    expect(saveStateAttr()).toBe("error");
    // …and the draft survived the rejected save.
    expect(editor!.getText()).toContain("MY DRAFT");
    // And the server kept the rival's version (our ops never applied).
    const diskRaw = await readFile(join(docsRoot, "30-stale", "doc.json"), "utf8");
    expect(diskRaw).toContain("Rewritten elsewhere");
    expect(diskRaw).not.toContain("MY DRAFT");
  });

  it("a draft lock held by another session pauses saving (acquire conflict) and 423s direct ops", async () => {
    // Rival grabs the lock before we start editing.
    const acquire = await rawRequest("/api/draft-lock/acquire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "40-locked", kind: "doc", sessionId: "rival-session" }),
    });
    expect(acquire.status).toBe(200);

    try {
      let editor: Editor | null = null;
      await renderDocPage("40-locked", {
        onEditorReady: (e) => (editor = e),
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await waitFor(() => {
        expect(screen.getByText("Hello from Locked")).toBeTruthy();
      });
      await waitFor(() => {
        expect(editor).toBeTruthy();
      });
      editor!.commands.insertContentAt(1, "BLOCKED ");

      // Acquire-on-dirty returned held-by-other -> conflict banner, and the
      // header indicator reports the conflict (auto-save is paused on it).
      await waitFor(() => {
        expect(document.querySelector("[data-doc-editor-lock-conflict]")).toBeTruthy();
      });
      await waitFor(() => {
        expect(saveStateAttr()).toBe("error");
      });

      // The ops route itself also rejects our session with 423.
      const bundle = await getBundle("40-locked");
      let status = 0;
      try {
        await applyDocOps(
          "40-locked",
          [{ type: "updateBlock", blockId: "para-1", text: [{ insert: "nope" }] }],
          bundle.doc_hash,
        );
      } catch (error) {
        if (error instanceof ApiError) status = error.status;
      }
      expect(status).toBe(423);
    } finally {
      await rawRequest("/api/draft-lock/release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: "40-locked", kind: "doc", sessionId: "rival-session" }),
      });
    }
  });

  it("switching to annotate mode flushes pending edits through the unmount save", async () => {
    let editor: Editor | null = null;
    await renderDocPage("75-flush", {
      onEditorReady: (e) => (editor = e),
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });

    await waitFor(() => {
      expect(screen.getByText("Hello from Flush")).toBeTruthy();
    });
    await makeEditorDirty(() => editor, "FLUSHMARK ");

    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

    // The editor unmounted with the debounce still pending — the unmount
    // flush persists the draft anyway…
    await waitFor(
      async () => {
        const raw = await readFile(join(docsRoot, "75-flush", "doc.json"), "utf8");
        expect(raw).toContain("FLUSHMARK");
      },
      { timeout: 5000 },
    );
    // …and the annotate surface catches up to the saved content.
    await waitFor(() => {
      expect(screen.getByText(/FLUSHMARK/)).toBeTruthy();
    });
  });

  it("navigating away while dirty flushes the old doc without clobbering the new one", async () => {
    const originalAnimate = HTMLElement.prototype.animate;
    // Keep the outgoing editor alive after the next bundle resolves.
    HTMLElement.prototype.animate = () => {
      let timer: ReturnType<typeof setTimeout>;
      const finished = new Promise<void>(resolve => { timer = setTimeout(resolve, 200); });
      return { finished, cancel: () => clearTimeout(timer) } as unknown as Animation;
    };
    try {
    let editor: Editor | null = null;
    const view = await renderDocPage("76-nav", {
      onEditorReady: (e) => (editor = e),
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });

    await waitFor(() => {
      expect(screen.getByText("Hello from Nav")).toBeTruthy();
    });
    await makeEditorDirty(() => editor, "NAVMARK ");

    view.rerenderPath("77-nav-target");
    await waitFor(() => {
      expect(screen.getByText("Hello from NavTarget")).toBeTruthy();
    });

    // The unmount flush saved the OLD doc (with its captured hash as the
    // precondition, even though the page state had already moved on)…
    await waitFor(
      async () => {
        const raw = await readFile(join(docsRoot, "76-nav", "doc.json"), "utf8");
        expect(raw).toContain("NAVMARK");
      },
      { timeout: 5000 },
    );
    // …and its late response did not swap the newly-opened doc's content.
    expect(screen.getByText("Hello from NavTarget")).toBeTruthy();
    expect(!!screen.queryByText(/NAVMARK/)).toBe(false);
    } finally {
      await cleanup();
      HTMLElement.prototype.animate = originalAnimate;
    }
  });
});

it.each([
  ["78-nav-saving", null],
  ["95-nav-title", "Late Title"],
] as const)("edits typed during a save still land when the user leaves before that save returns (%s)", async (path, newTitle) => {
  let editor: Editor | null = null;
  const view = await renderDocPage(path, { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
  await makeEditorDirty(() => editor, "ONEMARK ");

  // Hold the first save's response: the server has the edit, the page does not know yet.
  const liveFetch = globalThis.fetch;
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await liveFetch(input, init);
    if (!held && String(input).includes("api/ops")) {
      held = true;
      await gate;
    }
    return response;
  }) as typeof fetch;
  try {
    pressSaveShortcut();
    await waitFor(() => expect(held).toBe(true));
    const outgoing = editor!;
    outgoing.commands.insertContentAt(1, "TWOMARK ");
    if (newTitle) {
      commitTitle(newTitle);
      await settle();
    }
    view.rerenderPath("77-nav-target");
    await waitFor(() => expect(screen.getByText("Hello from NavTarget")).toBeTruthy());
    await waitFor(() => expect(outgoing.isDestroyed).toBe(true));
    release();
    await waitFor(async () => {
      const raw = await readFile(join(docsRoot, path, "doc.json"), "utf8");
      for (const text of ["TWOMARK", "ONEMARK", "Hello from NavSaving"]) expect(raw).toContain(text);
      if (newTitle) expect(JSON.parse(raw).title).toBe(newTitle);
    });
    expect(screen.getByText("Hello from NavTarget")).toBeTruthy();
  } finally {
    release();
    globalThis.fetch = liveFetch;
  }
});

describe("page title edit", () => {
  it("saves an edited H1 as doc.json's title and keeps the folder name", async () => {
    await renderDocPage("80-rename");
    await waitFor(() => {
      expect(screen.getByText("Hello from Rename")).toBeTruthy();
    });

    const title = document.querySelector(".docs-page-title") as HTMLElement;
    expect(title.textContent).toBe("Rename");
    title.textContent = "Fresh Coat";
    fireEvent.blur(title);

    // The REAL server wrote the title into doc.json, and the folder stayed.
    await waitFor(async () => {
      const raw = JSON.parse(await readFile(join(docsRoot, "80-rename", "doc.json"), "utf8"));
      expect(raw.title).toBe("Fresh Coat");
    });
    expect(existsSync(join(docsRoot, "80-fresh-coat"))).toBe(false);
    // The H1 shows the saved title, which the folder name "80-rename" could not give.
    await waitFor(() => {
      expect((document.querySelector(".docs-page-title") as HTMLElement).textContent).toBe("Fresh Coat");
    });

    // Restore for any later test that reuses the fixture list.
    const { setDocTitle } = await import("../data/api");
    await setDocTitle("80-rename", "Rename", (await getBundle("80-rename")).doc_hash);
  });

  it.each([
    ["the page opens another doc", "93-title-nav", (view: { rerenderPath: (path: string) => void }) => view.rerenderPath("77-nav-target")],
    ["the AI panel opens", "94-title-mode", () => fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }))],
  ] as const)("saves a title that waited for the body when %s", async (_when, path, leave) => {
    let editor: Editor | null = null;
    const view = await renderDocPage(path, { onEditorReady: (e) => (editor = e), autoSaveDelayMs: NEVER_AUTOSAVE_MS });
    await makeEditorDirty(() => editor, "EDITMARK ");
    commitTitle("Waited Title");
    await settle();
    expect((await readDoc(path)).title).not.toBe("Waited Title");
    leave(view);

    await waitFor(async () => expect(JSON.stringify(await readDoc(path))).toContain("EDITMARK"));
    await waitFor(async () => expect((await readDoc(path)).title).toBe("Waited Title"));
    expect(JSON.stringify(await readDoc(path))).toContain("EDITMARK");
    expect(!!screen.queryByText(/Title change failed/)).toBe(false);
  });

  it("reverts on Escape and on empty or unchanged titles without touching disk", async () => {
    await renderDocPage("80-rename");
    await waitFor(() => {
      expect(screen.getByText("Hello from Rename")).toBeTruthy();
    });
    const title = document.querySelector(".docs-page-title") as HTMLElement;
    const before = await readFile(join(docsRoot, "80-rename", "doc.json"), "utf8");

    // Escape: typed text restores, no save.
    title.textContent = "Discarded";
    fireEvent.keyDown(title, { key: "Escape" });
    fireEvent.blur(title);
    await waitFor(() => {
      expect(title.textContent).toBe("Rename");
    });

    // Empty commit: restores, no save.
    title.textContent = "   ";
    fireEvent.blur(title);
    await waitFor(() => {
      expect(title.textContent).toBe("Rename");
    });

    expect(await readFile(join(docsRoot, "80-rename", "doc.json"), "utf8")).toBe(before);
  });
});

describe("annotate mode", () => {
  // The annotate UX standard (shared @codecaine-ai/annotations targeting):
  // click pins the block and opens the inline lab composer next to it; every
  // block/text request files through the projected edit session.
  const composerSelector = "[data-docs-lab-composer]";
  const composerPlaceholder = "What should change here?";

  it("creates an agent-request annotation against a clicked block", async () => {
    await renderDocPage("50-annotations");
    await waitFor(() => {
      expect(screen.getByText("Hello from Annotations")).toBeTruthy();
    });
    await showAiPanel();
    // Click the paragraph block -> the anchored composer popover opens.
    const block = document.querySelector('[data-block-id="para-1"]');
    expect(block).toBeTruthy();
    fireEvent.click(block!);
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
    });
    // Single fixed intent — no picker buttons render in the popover.
    expect(!!document.querySelector("[data-annotation-composer-intent]")).toBe(false);

    typeInto(screen.getByPlaceholderText(composerPlaceholder), "Tighten this paragraph.");
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    // Successful post closes the popover and lists the request. (Boolean
    // coercion keeps failure output small — element dumps here are huge.)
    await waitFor(
      () => {
        expect(!!document.querySelector(composerSelector)).toBe(false);
        expect(screen.getAllByText("Tighten this paragraph.").length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    // Persisted to the bundle's annotations sidecar — as an agent request
    // (the annotate flow has no note intent anymore).
    const annotationsRaw = await readFile(join(docsRoot, "50-annotations", "annotations.json"), "utf8");
    expect(annotationsRaw).toContain("Tighten this paragraph.");
    expect(annotationsRaw).toContain('"intent": "agent-request"');

  });

  it("hover-targets a block (glide ring + block type chip) and clicking opens the anchored composer", async () => {
    await renderDocPage("55-hover");
    await waitFor(() => {
      expect(screen.getByText("Hello from Hover")).toBeTruthy();
    });
    await showAiPanel();

    const block = document.querySelector('[data-block-id="para-1"]');
    expect(block).toBeTruthy();

    // Hover: dotted glide ring + floating chip naming the block type (from
    // the block registry descriptor) and the block text.
    fireEvent.mouseMove(block!);
    await waitFor(() => {
      expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(true);
    });
    const chip = document.querySelector('[data-annotation-ui="hover-chip"]');
    expect(chip?.textContent).toBe("Paragraph: Hello from Hover");

    // Clicking pins the target: the inline composer opens, the selected ring draws, and the
    // hover affordance stands down while the popover is open.
    fireEvent.click(block!);
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
      expect(!!document.querySelector('[data-annotation-ui="selected-ring"]')).toBe(true);
    });
    expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(false);

    // Popover cancel clears the pinned selection -> popover and ring gone.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(false);
      expect(!!document.querySelector('[data-annotation-ui="selected-ring"]')).toBe(false);
    });

    // The pinned target round-trips through the annotation store: post an
    // annotation and it lands against the clicked block id.
    fireEvent.click(block!);
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
    });
    typeInto(screen.getByPlaceholderText(composerPlaceholder), "Layer-selected annotation.");
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));
    // Wait for the popover to CLOSE (not just for the text — the textarea's
    // own content matches it immediately): a closed popover means the POST
    // round-tripped and the sidecar write is on disk.
    await waitFor(
      () => {
        expect(!!document.querySelector(composerSelector)).toBe(false);
        expect(screen.getAllByText("Layer-selected annotation.").length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    const annotationsRaw = await readFile(join(docsRoot, "55-hover", "annotations.json"), "utf8");
    expect(annotationsRaw).toContain('"blockId": "para-1"');
  });

  it("Cmd+drag text selection pins a text-range target and annotates it", async () => {
    await renderDocPage("56-range");
    await waitFor(() => {
      expect(screen.getByText("Hello from Range")).toBeTruthy();
    });
    await showAiPanel();

    const block = document.querySelector('[data-block-id="para-1"]') as HTMLElement;
    expect(block).toBeTruthy();

    // Stage the native selection a Cmd+drag would leave ("Hello"), then
    // release with the modifier held — the meta-gated range flow fires.
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode();
    expect(textNode?.textContent).toContain("Hello from Range");
    const range = document.createRange();
    range.setStart(textNode!, 0);
    range.setEnd(textNode!, 5);
    const domSelection = window.getSelection()!;
    domSelection.removeAllRanges();
    domSelection.addRange(range);
    fireEvent.mouseUp(block, { metaKey: true });

    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
    });
    typeInto(screen.getByPlaceholderText(composerPlaceholder), "Reword this phrase.");
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));
    await waitFor(
      () => {
        expect(!!document.querySelector(composerSelector)).toBe(false);
        expect(screen.getAllByText("Reword this phrase.").length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    // Persisted with the documented offset convention: offsets index the
    // block element's rendered textContent, end exclusive, quote exact.
    const annotationsRaw = await readFile(join(docsRoot, "56-range", "annotations.json"), "utf8");
    expect(annotationsRaw).toContain('"kind": "text-range"');
    expect(annotationsRaw).toContain('"blockId": "para-1"');
    expect(annotationsRaw).toContain('"start": 0');
    expect(annotationsRaw).toContain('"end": 5');
    expect(annotationsRaw).toContain('"quote": "Hello"');
  });

  it("an unmodified release with a text selection does not pin a range target", async () => {
    await renderDocPage("55-hover");
    await waitFor(() => {
      expect(screen.getByText("Hello from Hover")).toBeTruthy();
    });
    await showAiPanel();

    const block = document.querySelector('[data-block-id="para-1"]') as HTMLElement;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode();
    const range = document.createRange();
    range.setStart(textNode!, 0);
    range.setEnd(textNode!, 5);
    const domSelection = window.getSelection()!;
    domSelection.removeAllRanges();
    domSelection.addRange(range);
    fireEvent.mouseUp(block); // no Cmd/Ctrl — the selection is ignored
    await settle();

    expect(!!document.querySelector(composerSelector)).toBe(false);
    domSelection.removeAllRanges();
  });
});

describe("docs lab integration", () => {
  it("uses glass tabs for targeting, wash, and Escape", async () => {
    await renderDocPage("92-mode");
    await waitFor(() => expect(screen.getByText("Hello from Mode")).toBeTruthy());

    await showAiPanel();
    expect(document.querySelector('[data-docs-mode="annotate"]')).toBeTruthy();
    expect(document.querySelector("[data-docs-annotation-wash]")).toBeTruthy();
    expect(document.querySelector("[data-docs-lab-queue-apply]")).toBeNull();

    const block = document.querySelector('[data-block-id="para-1"]')!;
    fireEvent.mouseMove(block);
    await waitFor(() => expect(document.querySelector('[data-annotation-ui="hover-ring"]')).toBeTruthy());

    fireEvent.click(block);
    await waitFor(() => expect(document.querySelector("[data-docs-lab-composer]")).toBeTruthy());
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(document.querySelector("[data-docs-lab-composer]")).toBeNull();
    });
    expect(document.querySelector('[data-docs-mode="annotate"]')).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(document.querySelector('[data-docs-mode="edit"]')).toBeTruthy();
    });
    expect(document.querySelector("[data-docs-annotation-wash]")).toBeNull();
  });

  it("renders staged before/after regions, excludes their blocks, and accepts", async () => {
    const bundle = await getBundle("90-lab");
    await stageProposal("90-lab", {
      ops: [
        {
          type: "updateBlock",
          blockId: "para-1",
          text: [{ insert: "Hello after proposal" }],
        },
      ],
      summary: "Rewrite the lab paragraph",
      expectedHash: bundle.doc_hash,
      alias: "A1",
    });

    await renderDocPage("90-lab");
    await waitFor(() => expect(screen.getByText("Hello from Lab")).toBeTruthy());
    await showAiPanel();

    await waitFor(() => {
      expect(document.querySelector('[data-docs-lab-proposal-bar="A1"]')).toBeTruthy();
      expect(document.querySelector('[data-docs-staged-before="A1"]')).toBeTruthy();
      expect(document.querySelector('[data-docs-staged-after="A1"]')).toBeTruthy();
    });
    expect(screen.getByText("Hello from Lab")).toBeTruthy();
    expect(screen.getByText("Hello after proposal")).toBeTruthy();

    for (const selector of [
      '[data-docs-staged-before="A1"] [data-block-id="para-1"]',
      '[data-docs-staged-after="A1"] [data-block-id="para-1"]',
    ]) {
      const stagedBlock = document.querySelector(selector)!;
      fireEvent.mouseMove(stagedBlock);
      fireEvent.click(stagedBlock);
      await settle();
      expect(document.querySelector('[data-annotation-ui="hover-ring"]')).toBeNull();
      expect(document.querySelector("[data-docs-lab-composer]")).toBeNull();
    }

    fireEvent.click(screen.getByRole("button", { name: "Accept A1" }));
    await waitFor(
      () => {
        expect(!!document.querySelector('[data-docs-staged-before="A1"]')).toBe(false);
        expect(screen.getByText("Hello after proposal")).toBeTruthy();
      },
      { timeout: 10000 },
    );
    expect(await readFile(join(docsRoot, "90-lab", "doc.json"), "utf8")).toContain(
      "Hello after proposal",
    );
  }, 15000);

  it("shows stale proposals as conflict rows instead of inline regions", async () => {
    const bundle = await getBundle("91-stale-proposal");
    await stageProposal("91-stale-proposal", {
      ops: [
        {
          type: "updateBlock",
          blockId: "para-1",
          text: [{ insert: "Stale proposal text" }],
        },
      ],
      summary: "Outdated rewrite",
      expectedHash: bundle.doc_hash,
      alias: "A2",
    });
    await postOpsAs("other-session", "91-stale-proposal", "Newer document text");

    await renderDocPage("91-stale-proposal");
    await waitFor(() => expect(screen.getByText("Newer document text")).toBeTruthy());
    await showAiPanel();

    await waitFor(() => {
      expect(document.querySelector('[data-docs-stale-proposal="A2"]')).toBeTruthy();
    });
    expect(screen.getByText("stale")).toBeTruthy();
    expect(document.querySelector("[data-docs-staged-before]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reject A2" }));
    await waitFor(async () => {
      expect(
        await readFile(join(docsRoot, "91-stale-proposal", "proposals.json"), "utf8"),
      ).toContain('"status": "rejected"');
    });
    await waitFor(() => {
      expect(!!document.querySelector('[data-docs-stale-proposal="A2"]')).toBe(false);
    });
  });

  it("Reject on a stale row rejects that row's own proposal, not a fresh one that shares its alias", async () => {
    const stage = async (text: string, alias?: string) => stageProposal("91-stale-proposal", {
      ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: text }] }],
      summary: text,
      expectedHash: (await getBundle("91-stale-proposal")).doc_hash,
      ...(alias ? { alias } : {}),
    });
    await stage("Stale named", "A7");
    await stage("Stale without an alias");
    await postOpsAs("other-session", "91-stale-proposal", "Document text after both");
    await stage("Fresh named", "A7");
    const statuses = async () => {
      const sidecar = JSON.parse(await readFile(join(docsRoot, "91-stale-proposal", "proposals.json"), "utf8"));
      return Object.fromEntries(sidecar.proposals.map((row: { summary: string; status: string }) => [row.summary, row.status]));
    };

    await renderDocPage("91-stale-proposal");
    await showAiPanel();
    await waitFor(() => expect(document.querySelectorAll("[data-docs-stale-proposal]")).toHaveLength(2));
    fireEvent.click(document.querySelector('[data-docs-stale-proposal="A7"] button')!);
    await waitFor(() => expect(document.querySelectorAll("[data-docs-stale-proposal]")).toHaveLength(1));
    expect(await statuses()).toMatchObject({ "Stale named": "rejected", "Fresh named": "staged" });
    fireEvent.click(document.querySelector("[data-docs-stale-proposal] button")!);
    await waitFor(async () => expect(await statuses()).toMatchObject({ "Stale without an alias": "rejected", "Fresh named": "staged" }));
  });
});

describe("live change events", () => {
  it("another actor's ops arrive over SSE, refresh the open bundle, and flash the changed block", async () => {
    await renderDocPage("60-live");
    await waitFor(() => {
      expect(screen.getByText("Hello from Live")).toBeTruthy();
    });

    await postOpsAs("rival-session", "60-live", "Updated by other actor");

    await waitFor(
      () => {
        expect(screen.getByText("Updated by other actor")).toBeTruthy();
      },
      { timeout: 4000 },
    );
    // Changed-id highlight window (~2s) marks the block wrapper.
    await waitFor(() => {
      expect(
        !!document.querySelector('[data-block-id="para-1"][data-docs-changed="true"]'),
      ).toBe(true);
    });
  });
});

describe("undo contract", () => {
  it("undo of a patch id is single-use: second attempt reports already undone", async () => {
    const bundle = await getBundle("80-undo");
    const saved = await applyDocOps(
      "80-undo",
      [{ type: "updateBlock", blockId: "para-1", text: [{ insert: "To be undone" }] }],
      bundle.doc_hash,
    );

    const first = await undoPatch(saved.patch_id);
    expect(first.ok).toBe(true);

    const second = await undoPatch(saved.patch_id);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.alreadyUndone).toBe(true);
      expect(second.detail).toBe("Already undone.");
    }
  });
});
