import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { DocsClientProvider, type CanvasEmbedComponent } from "@codecaine-ai/docs-viewer/client";

import { createDocsServeApp } from "../../../src/server";
import { acceptProposal, addAnnotation, applyDocOps, getBundle, listProposals, stageProposal, undoPatch, ApiError } from "../data/api";
import { getSessionId } from "../data/session";
import { createStandaloneDocsClient } from "../data/client";
import { StandaloneCanvasEmbed } from "../shared/_components/CanvasEmbed";
import { App, themeWritePayload } from "../App";
import { DEFAULT_STYLE_RAIL_SETTINGS } from "../shared/style-rail-settings";
import { DocPage } from "../_components/DocPage";

/**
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
  ["80-undo", "Undo"],
  ["90-lab", "Lab"],
  ["91-stale-proposal", "StaleProposal"],
  ["92-mode", "Mode"],
  ["103-late-reply-source", "103-late-reply-source"],
  ["104-late-reply-destination", "104-late-reply-destination"],
  ["105-late-group-source", "105-late-group-source"],
  ["106-late-group-destination", "106-late-group-destination"],
  ["107-late-composer-source", "107-late-composer-source"],
  ["108-late-composer-destination", "108-late-composer-destination"],
  ["109-late-composer-source", "109-late-composer-source"],
  ["110-late-composer-destination", "110-late-composer-destination"],
  ["111-late-dismiss-source", "111-late-dismiss-source"],
  ["112-late-dismiss-destination", "112-late-dismiss-destination"],
  ["113-late-reject-source", "113-late-reject-source"],
  ["114-late-reject-destination", "114-late-reject-destination"],
  ["115-late-review-undo-source", "115-late-review-undo-source"],
  ["116-late-review-undo-destination", "116-late-review-undo-destination"],
  ["117-group-current", "117-group-current"],
  ["118-group-shared-source", "118-group-shared-source"],
  ["119-group-shared-member", "119-group-shared-member"],
  ["120-group-return", "120-group-return"],
  ["121-group-intermediate", "121-group-intermediate"],
  ["93-accept-from", "Accept Source"],
  ["94-accept-to", "Accept Destination"],
  ["95-accept-current", "Current Proposal"],
  ["96-undo-source", "Undo Source"],
  ["97-undo-destination", "Undo Destination"],
  ["98-canvas-annotation", "Canvas Annotation"],
  ["99-annotation-destination", "Annotation Destination"],
  ["102-request-source", "Request Source"],
  ["103-request-destination", "Request Destination"],
  ["100-dismiss-source", "Dismiss Source"],
  ["101-dismiss-destination", "Dismiss Destination"],
];

/**
 * A debounce delay no test will ever wait out (the max-wait bound scales
 * with it, so it can't fire early either) — used wherever a test needs the
 * doc to STAY dirty until an explicit Cmd+S flush or unmount.
 */
const NEVER_AUTOSAVE_MS = 600_000;

/** Cmd+S — DocEditor's manual flush (the workbench has no Save button). */
function pressSaveShortcut() {
  fireEvent.keyDown(window, { key: "s", metaKey: true });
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

function renderDocPage(
  path: string,
  options?: {
    onEditorReady?: (editor: Editor) => void;
    isStatic?: boolean;
    autoSaveDelayMs?: number;
    canvasEmbed?: CanvasEmbedComponent;
  },
) {
  // The shell topbar's action slot: DocPage portals its save state, undo
  // and AI toggle into it (App renders the real one).
  const topbar = document.createElement("div");
  topbar.setAttribute("data-test-topbar-actions", "");
  document.body.appendChild(topbar);
  const ui = (currentPath: string) => (
    <DocsClientProvider client={createStandaloneDocsClient()} canvasEmbed={options?.canvasEmbed ?? StandaloneCanvasEmbed}>
      <DocPage
        topbarActionsTarget={topbar}
        path={currentPath}
        onEditorReady={options?.onEditorReady}
        isStatic={options?.isStatic}
        autoSaveDelayMs={options?.autoSaveDelayMs}
      />
    </DocsClientProvider>
  );
  const view = render(ui(path));
  return { ...view, rerenderPath: (nextPath: string) => view.rerender(ui(nextPath)) };
}

async function makeEditorDirty(getEditor: () => Editor | null, text: string) {
  await waitFor(() => {
    expect(getEditor()).toBeTruthy();
  });
  act(() => {
    getEditor()!.commands.insertContentAt(1, text);
  });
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

afterEach(() => {
  cleanup();
  for (const slot of document.querySelectorAll("[data-test-topbar-actions]")) slot.remove();
  window.location.hash = "";
  localStorage.clear();
});

function pausedResponse() {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return {
    async send(response: Response) {
      await gate;
      return response;
    },
    async release() {
      await act(async () => release());
    },
  };
}

function interceptNavigationRequests(
  respond: (url: URL, init?: RequestInit) => Promise<Response> | Response | undefined,
) {
  const original = globalThis.fetch;
  const intercept = Object.assign(
    async (...args: Parameters<typeof fetch>) => {
      const [input, init] = args;
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, "http://localhost/");
      if (url.pathname === "/api/events") return new Response(new ReadableStream());
      return respond(url, init) ?? original(...args);
    },
    { preconnect: original.preconnect },
  );
  return spyOn(globalThis, "fetch").mockImplementation(intercept);
}

function navigateToDoc(path: string) {
  act(() => {
    window.history.pushState(null, "", `#/${path}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

async function queueRequest(body: string) {
  fireEvent.change(await screen.findByPlaceholderText("What should change here?"), {
    target: { value: body },
  });
  fireEvent.click(screen.getByRole("button", { name: "Queue" }));
}

it("saves against the proposal's new document while its refresh is pending", async () => {
  const destination = "95-accept-current";
  const initial = await getBundle(destination);
  await stageProposal(destination, {
    ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: "Accepted on this page" }] }],
    expectedHash: initial.doc_hash,
    summary: "Update the current paragraph",
    alias: "A1",
  });

  const refresh = pausedResponse();
  const refreshStarted = Promise.withResolvers<void>();
  const save = Promise.withResolvers<number>();
  let holdRefresh = false;
  const fetch = interceptNavigationRequests((url, init) => {
    if (holdRefresh && url.pathname === "/api/bundle" && url.searchParams.get("path") === destination) {
      refreshStarted.resolve();
      return rawRequest(url.pathname + url.search).then(refresh.send);
    }
    if (url.pathname === "/api/ops") {
      return rawRequest(url.pathname, init).then((response) => {
        save.resolve(response.status);
        return response;
      });
    }
  });
  let editor: Editor | null = null;
  try {
    const view = renderDocPage("10-guide", {
      onEditorReady: (next) => { editor = next; },
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });
    await screen.findByText("Hello from Guide");
    view.rerenderPath(destination);
    await screen.findByText("Hello from Current Proposal");
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    const accept = await screen.findByRole("button", { name: "Accept A1" });
    holdRefresh = true;
    fireEvent.click(accept);
    await act(async () => { await refreshStarted.promise; });
    fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
    await screen.findByText("Accepted on this page");
    await makeEditorDirty(() => editor, "FOLLOW-UP ");
    pressSaveShortcut();
    expect(await save.promise).toBe(200);
    const saved = await readFile(join(docsRoot, destination, "doc.json"), "utf8");
    expect(saved).toContain("FOLLOW-UP ");
    expect(saved).toContain("Accepted on this page");
  } finally {
    await refresh.release();
    fetch.mockRestore();
  }
});

it.each(["undo first", "destination first", "return to source"])(
  "keeps the active visit's undo action when the previous undo finishes: %s",
  async (order) => {
    const source = "96-undo-source";
    const destination = "97-undo-destination";
    const undo = pausedResponse();
    const destinationBundle = pausedResponse();
    const undoCommitted = Promise.withResolvers<number>();
    let holdUndo = true;
    const fetch = interceptNavigationRequests((url, init) => {
      if (holdUndo && url.pathname === "/api/undo") {
        return rawRequest(url.pathname, init).then((response) => {
          undoCommitted.resolve(response.status);
          return undo.send(response);
        });
      }
      if (url.pathname === "/api/bundle" && url.searchParams.get("path") === destination) {
        return rawRequest(url.pathname + url.search, init).then(destinationBundle.send);
      }
    });
    let editor: Editor | null = null;
    try {
      const view = renderDocPage(source, {
        onEditorReady: (next) => { editor = next; },
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await screen.findByText("Hello from Undo Source");
      await makeEditorDirty(() => editor, "SOURCE ");
      pressSaveShortcut();
      fireEvent.click(await screen.findByRole("button", { name: "Undo last save" }));
      expect(await undoCommitted.promise).toBe(200);
      expect(await readFile(join(docsRoot, source, "doc.json"), "utf8")).not.toContain("SOURCE ");

      view.rerenderPath(destination);
      if (order === "undo first") {
        holdUndo = false;
        await undo.release();
        expect(screen.queryByText("Undo applied.")).toBeNull();
      }
      await destinationBundle.release();
      await screen.findByText("Hello from Undo Destination");
      const activePath = order === "return to source" ? source : destination;
      if (activePath === source) {
        view.rerenderPath(source);
        await screen.findByText("Hello from Undo Source");
      }
      await makeEditorDirty(() => editor, "ACTIVE ");
      pressSaveShortcut();
      await waitFor(() => expect(saveStateAttr()).toBe("saved"));
      const buttonBeforeRelease = screen.queryByRole("button", { name: "Undo last save" });
      holdUndo = false;
      await undo.release();

      const undoButton = screen.queryByRole("button", { name: "Undo last save" });
      expect({
        canUndoBeforeRelease: buttonBeforeRelease instanceof HTMLButtonElement && !buttonBeforeRelease.disabled,
        canUndoAfterRelease: Boolean(undoButton),
        hasNotice: Boolean(screen.queryByText("Undo applied.")),
      }).toEqual({ canUndoBeforeRelease: true, canUndoAfterRelease: true, hasNotice: false });
      fireEvent.click(undoButton!);
      await screen.findByText("Undo applied.");
      expect(await readFile(join(docsRoot, activePath, "doc.json"), "utf8")).not.toContain("ACTIVE ");
    } finally {
      await undo.release();
      await destinationBundle.release();
      fetch.mockRestore();
    }
  },
);

it("files a destination request after a canvas annotation on the previous page finishes", async () => {
  const source = "98-canvas-annotation";
  const destination = "99-annotation-destination";
  const sourceDoc = docJson("canvas-annotation", "Canvas Annotation", "Source notes");
  sourceDoc.blocks["root-1"].children.push("board");
  await writeFile(join(docsRoot, source, "doc.json"), JSON.stringify({
    ...sourceDoc,
    blocks: {
      ...sourceDoc.blocks,
      board: { id: "board", type: "canvas", props: { src: "./notes.canvas.json" }, children: [] },
    },
  }));
  const annotation = pausedResponse();
  const sourceCommitted = Promise.withResolvers<void>();
  const destinationResponse = Promise.withResolvers<number>();
  let holdAnnotation = true;
  const fetch = interceptNavigationRequests((url, init) => {
    if (url.pathname !== "/api/annotations" || init?.method !== "POST") return;
    return rawRequest(url.pathname, init).then((response) => {
      if (holdAnnotation) {
        sourceCommitted.resolve();
        return annotation.send(response);
      }
      destinationResponse.resolve(response.status);
      return response;
    });
  });
  const canvasEmbed: CanvasEmbedComponent = ({ onObjectSelect }) => (
    <button type="button" onClick={() => onObjectSelect?.("note")}>Canvas note</button>
  );
  try {
    const view = renderDocPage(source, { canvasEmbed });
    await screen.findByText("Source notes");
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Canvas note" }));
    await queueRequest("Change the canvas note");
    await sourceCommitted.promise;

    view.rerenderPath(destination);
    const paragraph = await screen.findByText("Hello from Annotation Destination");
    holdAnnotation = false;
    await annotation.release();

    fireEvent.click(paragraph);
    await queueRequest("Change this page");
    expect(await destinationResponse.promise).toBe(201);
    expect(await readFile(join(docsRoot, destination, "annotations.json"), "utf8"))
      .toContain("Change this page");
  } finally {
    await annotation.release();
    fetch.mockRestore();
  }
});

it("keeps a destination draft when filing a request on the previous page finishes", async () => {
  const source = "102-request-source";
  const destination = "103-request-destination";
  const annotation = pausedResponse();
  const sourceCommitted = Promise.withResolvers<void>();
  let destinationUpdate: Awaited<ReturnType<typeof getBundle>> | undefined;
  const fetch = interceptNavigationRequests((url, init) => {
    if (url.pathname === "/api/annotations" && init?.method === "POST") {
      return rawRequest(url.pathname, init).then((response) => {
        sourceCommitted.resolve();
        return annotation.send(response);
      });
    }
    if (destinationUpdate && url.pathname === "/api/bundle" && url.searchParams.get("path") === destination) {
      return Response.json(destinationUpdate);
    }
  });
  let editor: Editor | null = null;
  try {
    const view = renderDocPage(source, {
      onEditorReady: (next) => { editor = next; },
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });
    await screen.findByText("Hello from Request Source");
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    fireEvent.click(await screen.findByText("Hello from Request Source"));
    await queueRequest("Change the source");
    await sourceCommitted.promise;

    view.rerenderPath(destination);
    await screen.findByText("Hello from Request Destination");
    fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
    await postOpsAs("other-session", destination, "New server paragraph");
    destinationUpdate = await getBundle(destination);
    const getEditor = () => editor;
    await makeEditorDirty(getEditor, "DRAFT ");
    await annotation.release();

    expect(getEditor()?.getText().replace(/\s+/g, " ").trim()).toContain("DRAFT Hello from Request Destination");
    expect(await readFile(join(docsRoot, source, "annotations.json"), "utf8")).toContain("Change the source");
  } finally {
    await annotation.release();
    fetch.mockRestore();
  }
});

it("does not report the previous page's failed dismissal on the destination's request", async () => {
  const source = "100-dismiss-source";
  const destination = "101-dismiss-destination";
  const request = {
    target: { kind: "block", blockId: "para-1" },
    intent: "agent-request",
    author: "you",
  } as const;
  const { annotation } = await addAnnotation(source, { ...request, body: "Source request" });
  await addAnnotation(destination, { ...request, body: "Destination request" });
  const dismissal = pausedResponse();
  const rejected = Promise.withResolvers<number>();
  const fetch = interceptNavigationRequests((url, init) => {
    if (url.pathname === `/api/annotations/${annotation.id}/resolve`) {
      return rawRequest(url.pathname, init).then((response) => {
        rejected.resolve(response.status);
        return dismissal.send(response);
      });
    }
  });
  try {
    const view = renderDocPage(source);
    await screen.findByText("Hello from Dismiss Source");
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    const dismiss = await screen.findByRole("button", { name: "Dismiss R1" });
    await writeFile(join(docsRoot, source, "annotations.json"), JSON.stringify({
      schemaVersion: 1,
      annotations: [],
    }));
    fireEvent.click(dismiss);
    expect(await rejected.promise).toBe(404);

    view.rerenderPath(destination);
    await screen.findByText("Destination request");
    await dismissal.release();

    expect(Boolean(screen.queryByText(/^R1: Annotation not found/))).toBe(false);
  } finally {
    await dismissal.release();
    fetch.mockRestore();
  }
});

it("keeps the destination usable when a title save finishes after navigation", async () => {
  const source = "80-rename";
  const destination = "77-nav-target";
  const original = await getBundle(source);
  const target = await getBundle(destination);
  const updatedTitle = "Renamed while leaving";
  const updated = {
    ...original,
    doc: docJson("doc-80-rename", updatedTitle, "Hello from Rename"),
    doc_hash: "updated-title-hash",
  };
  const outcomes = [];

  for (const first of ["title", "destination"]) {
    const title = pausedResponse();
    const bundle = pausedResponse();
    let titleSubmitted = false;
    const fetch = interceptNavigationRequests((url) => {
      if (url.pathname === "/api/title") {
        titleSubmitted = true;
        return title.send(Response.json({ ok: true }));
      }
      if (url.pathname !== "/api/bundle") return;
      if (url.searchParams.get("path") === destination) return bundle.send(Response.json(target));
      if (url.searchParams.get("path") === source && titleSubmitted) return Response.json(updated);
    });
    try {
      navigateToDoc(source);
      render(<App />);
      const main = within(screen.getByRole("main"));
      const heading = await main.findByRole("heading", { name: "Rename" });
      heading.textContent = updatedTitle;
      fireEvent.blur(heading);
      expect(titleSubmitted).toBe(true);
      navigateToDoc(destination);

      if (first === "title") {
        await title.release();
        await bundle.release();
      } else {
        await bundle.release();
        await main.findByRole("heading", { name: "NavTarget" });
        await title.release();
      }

      const currentTitle = main.queryByRole("heading", { name: "NavTarget" });
      outcomes.push({
        first,
        hash: window.location.hash,
        title: document.querySelector(".docs-page-title")?.textContent,
        canEditDestination: !!currentTitle && !currentTitle.closest("[inert]"),
      });
    } finally {
      cleanup();
      fetch.mockRestore();
    }
  }

  expect(outcomes).toEqual([
    { first: "title", hash: "#/77-nav-target", title: "NavTarget", canEditDestination: true },
    { first: "destination", hash: "#/77-nav-target", title: "NavTarget", canEditDestination: true },
  ]);
});

it("keeps backlinks scoped to the destination during navigation", async () => {
  const source = "76-nav";
  const destination = "77-nav-target";
  const sourceReference = "source-reference/doc.json";
  const destinationReference = "destination-reference/doc.json";
  const outcomes = [];

  function backlinks(target: string, sourcePath: string) {
    return Response.json({
      target,
      backlinks: [{
        sourcePath,
        sourceBlockId: "para-1",
        targetKind: "doc",
        targetPath: target,
        targetSymbol: null,
        targetLine: null,
        targetSection: null,
        updatedAt: "2026-11-29T00:00:00Z",
      }],
    });
  }

  function displayedReferences() {
    const footer = screen.queryByText("Referenced by")?.closest("footer");
    return footer ? within(footer).getAllByRole("link").map((link) => link.textContent) : [];
  }

  for (const first of ["source", "destination", "return"]) {
    const fromSource = pausedResponse();
    const fromDestination = pausedResponse();
    const returnReference = "current-source-reference/doc.json";
    let sourceRequested = false;
    const fetch = interceptNavigationRequests((url) => {
      if (url.pathname !== "/api/backlinks") return;
      const target = url.searchParams.get("target");
      if (target === source) {
        if (sourceRequested) return backlinks(source, returnReference);
        sourceRequested = true;
        return fromSource.send(backlinks(source, sourceReference));
      }
      if (target === destination) return fromDestination.send(backlinks(destination, destinationReference));
    });
    try {
      navigateToDoc(source);
      render(<App />);
      await screen.findByText("Hello from Nav");
      navigateToDoc(destination);
      await screen.findByText("Hello from NavTarget");

      if (first === "return") {
        await fromDestination.release();
        navigateToDoc(source);
        await screen.findByRole("link", { name: returnReference });
        const afterFirst = displayedReferences();
        await fromSource.release();
        outcomes.push({ first, afterFirst, afterBoth: displayedReferences() });
        continue;
      }

      const responses = first === "source"
        ? [fromSource, fromDestination]
        : [fromDestination, fromSource];
      await responses[0].release();
      const afterFirst = displayedReferences();
      await responses[1].release();
      outcomes.push({ first, afterFirst, afterBoth: displayedReferences() });
    } finally {
      cleanup();
      fetch.mockRestore();
    }
  }

  expect(outcomes).toEqual([
    { first: "source", afterFirst: [], afterBoth: [destinationReference] },
    { first: "destination", afterFirst: [destinationReference], afterBoth: [destinationReference] },
    { first: "return", afterFirst: ["current-source-reference/doc.json"], afterBoth: ["current-source-reference/doc.json"] },
  ]);
});

it("keeps the destination document and proposal visible when a source accept finishes late", async () => {
  const source = "93-accept-from";
  const destination = "94-accept-to";
  const sourceBundle = await getBundle(source);
  const destinationBundle = await getBundle(destination);
  const sourceText = "Accepted content from A";
  const targetText = "Proposed content for B";

  const staged = await stageProposal(source, {
    ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: sourceText }] }],
    expectedHash: sourceBundle.doc_hash,
    summary: "Update the source paragraph",
    alias: "A1",
  });
  const sourceProposals = await listProposals(source);
  await stageProposal(destination, {
    ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: targetText }] }],
    expectedHash: destinationBundle.doc_hash,
    summary: "Update the destination paragraph",
    alias: "A2",
  });
  const destinationProposals = await listProposals(destination);
  const accepted = await acceptProposal(source, staged.proposal.id, staged.hash);
  const acceptEndpoint = `/api/proposals/${staged.proposal.id}/accept`;
  const outcomes = [];
  const drafts = [];

  function pauseAcceptNavigation() {
    const acceptance = pausedResponse();
    const initialBundle = pausedResponse();
    const refreshedBundle = pausedResponse();
    let destinationRequested = false;
    const fetch = interceptNavigationRequests((url) => {
      if (url.pathname === acceptEndpoint) return acceptance.send(Response.json(accepted));
      const path = url.searchParams.get("path");
      if (url.pathname === "/api/proposals") {
        if (path === source) return Response.json(sourceProposals);
        if (path === destination) return Response.json(destinationProposals);
      }
      if (url.pathname === "/api/bundle") {
        if (path === source) return Response.json(sourceBundle);
        if (path === destination) {
          const gate = destinationRequested ? refreshedBundle : initialBundle;
          destinationRequested = true;
          return gate.send(Response.json(destinationBundle));
        }
      }
    });
    return { acceptance, initialBundle, refreshedBundle, fetch };
  }

  for (const first of ["accept", "destination"]) {
    const { acceptance, initialBundle, refreshedBundle, fetch } = pauseAcceptNavigation();
    try {
      navigateToDoc(source);
      render(<App />);
      const main = within(screen.getByRole("main"));
      await main.findByText("Hello from Accept Source");
      fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
      fireEvent.click(await main.findByRole("button", { name: "Accept A1" }));
      navigateToDoc(destination);

      if (first === "accept") {
        await acceptance.release();
        await initialBundle.release();
      } else {
        await initialBundle.release();
        await main.findByRole("button", { name: "Accept A2" });
        await acceptance.release();
      }

      const heading = document.querySelector(".docs-page-title");
      outcomes.push({
        first,
        selectedPath: window.location.hash,
        title: heading?.textContent,
        canUsePage: !!heading && !heading.closest("[inert]"),
        showsSourceProposal: !!main.queryByRole("button", { name: "Accept A1" }),
        showsSourceEdit: !!main.queryByText(sourceText),
        showsDestinationProposal: !!main.queryByRole("button", { name: "Accept A2" }),
      });

      await refreshedBundle.release();
      await main.findByRole("button", { name: "Accept A2" });
    } finally {
      cleanup();
      localStorage.clear();
      fetch.mockRestore();
    }
  }

  for (const first of ["accept", "destination"]) {
    const { acceptance, initialBundle, refreshedBundle, fetch } = pauseAcceptNavigation();
    try {
      let editor: Editor | null = null;
      const getEditor = () => editor;
      const view = renderDocPage(source, {
        onEditorReady: (next) => { editor = next; },
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await screen.findByText("Hello from Accept Source");
      fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
      fireEvent.click(await screen.findByRole("button", { name: "Accept A1" }));
      view.rerenderPath(destination);

      if (first === "accept") await acceptance.release();
      await initialBundle.release();
      // In the acceptance-first case, the original assertions above sample
      // the first load. Let any recovery finish before typing in B.
      if (first === "accept") await refreshedBundle.release();
      await screen.findByRole("button", { name: "Accept A2" });
      fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
      await screen.findByText("Hello from Accept Destination");
      await makeEditorDirty(getEditor, "UNSAVED B ");
      const readDraft = () => ({
        text: getEditor()?.getText().replace(/\s+/g, " ").trim(),
        state: saveStateAttr(),
      });
      if (first === "destination") await acceptance.release();
      const afterAccept = readDraft();
      await refreshedBundle.release();
      drafts.push({ first, afterAccept, afterRefresh: readDraft() });
    } finally {
      cleanup();
      localStorage.clear();
      fetch.mockRestore();
    }
  }

  const dirtyDraft = { text: "UNSAVED B Hello from Accept Destination", state: "dirty" };
  expect({ outcomes, drafts }).toEqual({
    outcomes: [
      {
        first: "accept",
        selectedPath: "#/94-accept-to",
        title: "Accept Destination",
        canUsePage: true,
        showsSourceProposal: false,
        showsSourceEdit: false,
        showsDestinationProposal: true,
      },
      {
        first: "destination",
        selectedPath: "#/94-accept-to",
        title: "Accept Destination",
        canUsePage: true,
        showsSourceProposal: false,
        showsSourceEdit: false,
        showsDestinationProposal: true,
      },
    ],
    drafts: [
      { first: "accept", afterAccept: dirtyDraft, afterRefresh: dirtyDraft },
      { first: "destination", afterAccept: dirtyDraft, afterRefresh: dirtyDraft },
    ],
  });
});

describe("workbench shell", () => {
  it.each([
    ["renders the tree, doc header, and AI toolbar toggle", async () => {
      window.location.hash = "#/10-guide";
      render(<App />);

      await waitFor(() => {
        expect(screen.getByText("Hello from Guide")).toBeTruthy();
      });
      expect(screen.getByText("docs/10-guide")).toBeTruthy();
      expect(screen.queryByRole("complementary", { name: "AI workspace" })).toBeNull();
      expect(document.querySelector("[data-lab-panel-tab]")).toBeNull();
      expect(screen.getByRole("button", { name: "Show AI panel" })).toBeTruthy();
      // Two modes only — read mode collapsed into the always-editable default.
      expect(!!screen.queryByRole("button", { name: "Read mode" })).toBe(false);
      // Edit IS the default: the editor mounts with no mode click, and the
      // header shows the auto-save indicator at rest.
      await waitFor(() => {
        expect(document.querySelector('[data-doc-editor="true"]')).toBeTruthy();
      });
      expect(saveStateAttr()).toBe("saved");
    }],
    ["keeps the live shell unchanged: no repository link, Export button present", async () => {
      window.location.hash = "#/10-guide";
      render(<App />);
      await waitFor(() => {
        expect(screen.getByText("Hello from Guide")).toBeTruthy();
      });
      expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
      expect(document.querySelector("[data-docs-repo-link]")).toBeNull();
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("renders a legacy overview route and replaces its hash with the section route", async () => {
    window.location.hash = "#/10-guide/00-overview";
    const historyLength = window.history.length;
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Hello from Guide")).toBeTruthy();
      expect(window.location.hash).toBe("#/10-guide");
    });
    expect(window.history.length).toBe(historyLength);
  });

  it("static mode renders read-only: no mode switcher, no undo, content still renders", async () => {
    renderDocPage("10-guide", { isStatic: true });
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
    expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(false);
    expect(!!document.querySelector("[data-annotation-chip]")).toBe(false);
  });

  it("loads repo settings ahead of stale cache and writes annotate edits to the active theme", async () => {
    const themeId = "product-theme";
    const themeDir = join(repoRoot, "themes", themeId);
    await mkdir(join(themeDir, "components"), { recursive: true });
    await writeFile(
      join(themeDir, "theme.json"),
      JSON.stringify(
        {
          name: "Product Theme",
          dark: false,
          railDefaults: {
            layout: { wideWidth: 1040, contentMargin: 88 },
            annotate: { washOpacity: 0.17, actionPaneWidth: 611 },
          },
        },
        null,
        2,
      ),
    );
    localStorage.setItem("docs-theme-folder-id", themeId);
    localStorage.setItem("docs-viewer-theme", "dark");
    localStorage.setItem(
      "docs-style-rail-settings.v2",
      JSON.stringify({ annotate: { washOpacity: 0.03, actionPaneWidth: 390 } }),
    );
    window.location.hash = "#/10-guide";

    render(<App />);
    // The config response must not expose editable controls before the
    // authoritative theme response has also settled.
    expect(screen.queryByRole("button", { name: "Close Style" })).toBeNull();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Close Style" })).toBeTruthy();
      expect(document.documentElement.style.getPropertyValue("--docs-action-pane-width")).toBe(
        "611px",
      );
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    });

    fireEvent.click(screen.getByRole("button", { name: "Annotate" }));
    fireEvent.change(screen.getByLabelText(/AI panel width/), { target: { value: "644" } });

    await waitFor(
      async () => {
        const saved = JSON.parse(await readFile(join(themeDir, "theme.json"), "utf8")) as {
          railDefaults: { annotate: { actionPaneWidth: number; washOpacity: number } };
        };
        expect(saved.railDefaults.annotate.actionPaneWidth).toBe(644);
        expect(saved.railDefaults.annotate.washOpacity).toBe(0.17);
      },
      { timeout: 4000, interval: 100 },
    );
    expect(await Bun.file(join(repoRoot, "themes", "default", "theme.json")).exists()).toBe(false);
  });

  it("keeps the rail hidden and performs no write-back on a theme-locked serve", async () => {
    const themeDir = join(repoRoot, "themes", "default");
    await mkdir(themeDir, { recursive: true });
    const lockedTheme = `${JSON.stringify(
      {
        name: "Locked Default",
        dark: false,
        railDefaults: {
          layout: { wideWidth: 1040, contentMargin: 88 },
          annotate: { washOpacity: 0.19, actionPaneWidth: 633 },
          transition: { type: "fade", fadeOutMs: 60, fadeInMs: 180 },
        },
      },
      null,
      2,
    )}\n`;
    await writeFile(join(themeDir, "theme.json"), lockedTheme);
    const staleCache = JSON.stringify({ annotate: { washOpacity: 0.02, actionPaneWidth: 390 } });
    localStorage.setItem("docs-viewer-theme", "dark");
    localStorage.setItem("docs-style-rail-settings.v2", staleCache);
    window.location.hash = "#/10-guide";

    const unlockedApp = app;
    app = createDocsServeApp({ docsRoot, themeLocked: true });
    const view = render(<App />);
    try {
      await waitFor(() => {
        expect(document.documentElement.style.getPropertyValue("--docs-action-pane-width")).toBe(
          "633px",
        );
        expect(document.documentElement.getAttribute("data-theme")).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--docs-page-fade-out")).toBe("60ms");
        expect(document.documentElement.style.getPropertyValue("--docs-page-fade-in")).toBe("180ms");
      });
      expect(screen.queryByRole("button", { name: "Close Style" })).toBeNull();

      // Longer than the unlocked debounce: neither the repo file nor cache
      // may be changed by this consumer host.
      await new Promise((resolve) => setTimeout(resolve, 1700));
      expect(await readFile(join(themeDir, "theme.json"), "utf8")).toBe(lockedTheme);
      expect(localStorage.getItem("docs-viewer-theme")).toBe("dark");
      expect(localStorage.getItem("docs-style-rail-settings.v2")).toBe(staleCache);
    } finally {
      view.unmount();
      app = unlockedApp;
    }
  });
});

describe("static public-site shell", () => {
  it("renders a read-only reading site with the exported site title and repository link", async () => {
    // Route data/site.json (the exporter's public-site config); everything
    // else still hits the real serve app.
    const routed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const raw =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(raw, "http://localhost/").pathname === "/data/site.json") {
        return Promise.resolve(
          Response.json({ repoUrl: "https://github.com/Lascari-AI/objectives", title: "Objectives Docs" }),
        );
      }
      return routed(input, init);
    }) as typeof fetch;
    window.location.hash = "#/10-guide";
    const view = render(<App isStatic />);
    try {
      await waitFor(() => {
        expect(screen.getByText("Hello from Guide")).toBeTruthy();
        expect(screen.getByRole("link", { name: /GitHub/ })).toBeTruthy();
      });
      const repoLink = screen.getByRole("link", { name: /GitHub/ });
      expect(repoLink.getAttribute("href")).toBe("https://github.com/Lascari-AI/objectives");
      expect(repoLink.getAttribute("target")).toBe("_blank");
      expect(screen.getByText("Objectives Docs")).toBeTruthy();
      expect(document.title).toBe("Objectives Docs");
      expect(screen.queryByText("static export")).toBeNull();

      // Let the theme boot settle: the rail must stay absent afterwards too.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(screen.queryByRole("button", { name: /Style/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
      expect(screen.queryByRole("button", { name: /AI panel/ })).toBeNull();
      expect(document.querySelector('[data-doc-editor="true"]')).toBeNull();
      expect(document.querySelector(".docs-page-title")?.getAttribute("contenteditable")).toBe("false");
    } finally {
      view.unmount();
      globalThis.fetch = routed;
    }
  });
});

describe("theme write payload", () => {
  it("preserves active manifest fields and sibling component tokens", () => {
    const payload = themeWritePayload(
      {
        ...DEFAULT_STYLE_RAIL_SETTINGS,
        annotate: { ...DEFAULT_STYLE_RAIL_SETTINGS.annotate, actionPaneWidth: 640 },
        components: { callout: { fill: "#222222" } },
      },
      true,
      "product-theme",
      {
        manifest: { name: "Product Theme", base: "default", fonts: { body: "Inter" } },
        components: { callout: { fill: "#111111", border: "#333333" } },
      },
    );

    expect(payload.id).toBe("product-theme");
    expect(payload.manifest).toMatchObject({
      name: "Product Theme",
      base: "default",
      fonts: { body: "Inter" },
      dark: true,
      railDefaults: { annotate: { actionPaneWidth: 640 } },
    });
    expect(payload.components).toEqual({
      callout: { fill: "#222222", border: "#333333" },
    });
  });
});

describe("edit mode save loop", () => {
  it("shows the rejected op path and validation message instead of only the generic detail", async () => {
    let editor: Editor | null = null;
    renderDocPage("67-invalid-props", {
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
    renderDocPage("65-autosave", { onEditorReady: (e) => (editor = e), autoSaveDelayMs: 40 });

    await waitFor(() => {
      expect(screen.getByText("Hello from Autosave")).toBeTruthy();
      expect(editor).toBeTruthy();
    });
    act(() => {
      editor!.commands.insertContentAt(1, "AUTOMARK ");
    });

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
    renderDocPage("70-edit", {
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

  it("a 409 stale save keeps the draft and shows the stale banner with a reload option", async () => {
    let editor: Editor | null = null;
    renderDocPage("30-stale", {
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
      renderDocPage("40-locked", {
        onEditorReady: (e) => (editor = e),
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await waitFor(() => {
        expect(screen.getByText("Hello from Locked")).toBeTruthy();
      });
      await waitFor(() => {
        expect(editor).toBeTruthy();
      });
      act(() => {
        editor!.commands.insertContentAt(1, "BLOCKED ");
      });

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
    renderDocPage("75-flush", {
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
    const view = renderDocPage("76-nav", {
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
      cleanup();
      HTMLElement.prototype.animate = originalAnimate;
    }
  });
});

describe("page title edit", () => {
  it("saves a committed source title after navigation flushes its dirty body", async () => {
    let editor: Editor | null = null;
    const source = "76-nav";
    const view = renderDocPage(source, {
      onEditorReady: (next) => { editor = next; },
      autoSaveDelayMs: NEVER_AUTOSAVE_MS,
    });
    await screen.findByText("Hello from Nav");
    await makeEditorDirty(() => editor, "Outgoing body ");
    const heading = document.querySelector<HTMLElement>(".docs-page-title")!;
    heading.textContent = "Outgoing title";
    fireEvent.blur(heading);
    view.rerenderPath("77-nav-target");
    await screen.findByText("Hello from NavTarget");

    await waitFor(async () => {
      const saved = await getBundle(source);
      expect(saved.doc).toMatchObject({ title: "Outgoing title" });
      expect(JSON.stringify(saved.doc)).toContain("Outgoing body");
    });
    expect(document.querySelector(".docs-page-title")?.textContent).toBe("NavTarget");
  });

  it("saves an edited H1 as doc.json's title and keeps the folder name", async () => {
    renderDocPage("80-rename");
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

  it("reverts on Escape and on empty or unchanged titles without touching disk", async () => {
    renderDocPage("80-rename");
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
    renderDocPage("50-annotations");
    await waitFor(() => {
      expect(screen.getByText("Hello from Annotations")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    // Click the paragraph block -> the anchored composer popover opens.
    const block = document.querySelector('[data-block-id="para-1"]');
    expect(block).toBeTruthy();
    fireEvent.click(block!);
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
    });
    // Single fixed intent — no picker buttons render in the popover.
    expect(!!document.querySelector("[data-annotation-composer-intent]")).toBe(false);

    fireEvent.change(screen.getByPlaceholderText(composerPlaceholder), {
      target: { value: "Tighten this paragraph." },
    });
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
    renderDocPage("55-hover");
    await waitFor(() => {
      expect(screen.getByText("Hello from Hover")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

    const block = document.querySelector('[data-block-id="para-1"]');
    expect(block).toBeTruthy();

    // Hover: dotted glide ring + floating chip naming the block type (from
    // the block registry descriptor) and the block text.
    fireEvent.mouseMove(block!);
    expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(true);
    const chip = document.querySelector('[data-annotation-ui="hover-chip"]');
    expect(chip?.textContent).toBe("Paragraph: Hello from Hover");

    // Clicking pins the target: the inline composer opens, the selected ring draws, and the
    // hover affordance stands down while the popover is open.
    fireEvent.click(block!);
    await waitFor(() => {
      expect(!!document.querySelector(composerSelector)).toBe(true);
    });
    expect(!!document.querySelector('[data-annotation-ui="selected-ring"]')).toBe(true);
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
    fireEvent.change(screen.getByPlaceholderText(composerPlaceholder), {
      target: { value: "Layer-selected annotation." },
    });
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
    renderDocPage("56-range");
    await waitFor(() => {
      expect(screen.getByText("Hello from Range")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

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
    fireEvent.change(screen.getByPlaceholderText(composerPlaceholder), {
      target: { value: "Reword this phrase." },
    });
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
    renderDocPage("55-hover");
    await waitFor(() => {
      expect(screen.getByText("Hello from Hover")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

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

    expect(!!document.querySelector(composerSelector)).toBe(false);
    domSelection.removeAllRanges();
  });
});

describe("docs lab integration", () => {
  it("uses glass tabs for targeting, wash, and Escape", async () => {
    renderDocPage("92-mode");
    await waitFor(() => expect(screen.getByText("Hello from Mode")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    expect(document.querySelector('[data-docs-mode="annotate"]')).toBeTruthy();
    expect(document.querySelector("[data-docs-annotation-wash]")).toBeTruthy();
    expect(document.querySelector("[data-docs-lab-queue-apply]")).toBeNull();

    const block = document.querySelector('[data-block-id="para-1"]')!;
    fireEvent.mouseMove(block);
    expect(document.querySelector('[data-annotation-ui="hover-ring"]')).toBeTruthy();

    fireEvent.click(block);
    expect(document.querySelector("[data-docs-lab-composer]")).toBeTruthy();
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

    renderDocPage("90-lab");
    await waitFor(() => expect(screen.getByText("Hello from Lab")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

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

    renderDocPage("91-stale-proposal");
    await waitFor(() => expect(screen.getByText("Newer document text")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));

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
});

describe("live change events", () => {
  it("another actor's ops arrive over SSE, refresh the open bundle, and flash the changed block", async () => {
    renderDocPage("60-live");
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

const residualRequestTarget = { kind: "block", blockId: "para-1" } as const;

async function seedResidualRequest(path: string, body: string) {
  const { annotation } = await addAnnotation(path, {
    target: residualRequestTarget,
    intent: "agent-request",
    author: "you",
    body,
  });
  return annotation;
}

async function seedResidualProposal(path: string, text: string, annotationId?: string) {
  const bundle = await getBundle(path);
  return stageProposal(path, {
    ops: [{ type: "updateBlock", blockId: "para-1", text: [{ insert: text }] }],
    summary: text,
    expectedHash: bundle.doc_hash,
    alias: "P1",
    annotationId,
  });
}

async function showResidualLab(text: string) {
  await screen.findByText(text);
  fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
}

async function submitResidualComposer(body: string) {
  fireEvent.change(await screen.findByPlaceholderText("What should change here?"), {
    target: { value: body },
  });
  fireEvent.click(screen.getByRole("button", { name: "Queue" }));
}

async function seedGroup(paths: string[], summary: string) {
  const entries = await Promise.all(paths.map(async (path) => {
    const { proposal } = await seedResidualProposal(path, `Group text for ${path}`);
    return { path, proposal_id: proposal.id };
  }));
  const response = await rawRequest("/api/changesets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary, session_id: getSessionId(), entries }),
  });
  expect(response.status).toBe(201);
  const { changeset } = await response.json() as { changeset: { id: string } };
  return changeset.id;
}

const draftRefreshActions = {
  reply: {
    async prepare(source: string) {
      const annotation = await seedResidualRequest(source, "Waiting request");
      const route = `/api/annotations/${annotation.id}/replies`;
      const response = await rawRequest(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: source, author: "agent", body: "What should it say?" }),
      });
      expect(response.ok).toBe(true);
      return route;
    },
    async start() {
      fireEvent.change(await screen.findByRole("textbox", { name: "Reply to unblock R1" }), {
        target: { value: "Use the new title" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Rail reply to R1" }));
    },
  },
  "group Reject": {
    async prepare(source: string) {
      const id = await seedGroup([source], "Source change-set");
      return `/api/changesets/${id}/reject`;
    },
    async start() {
      fireEvent.click(await screen.findByRole("button", { name: "Reject change-set" }));
    },
  },
};

describe("late Docs Lab completions", () => {
  it.each([
    ["reply", "103-late-reply-source", "104-late-reply-destination"],
    ["group Reject", "105-late-group-source", "106-late-group-destination"],
  ] as const)("keeps the destination draft after a late %s", async (kind, source, destination) => {
    const action = draftRefreshActions[kind];
    const route = await action.prepare(source);
    const pending = residualResponse(route);
    let editor: Editor | null = null;
    try {
      const view = renderDocPage(source, {
        onEditorReady: (value) => { editor = value; },
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await showResidualLab(`Hello from ${source}`);
      await action.start();
      await pending.committed();

      view.rerenderPath(destination);
      await screen.findByText(`Hello from ${destination}`);
      fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
      await postOpsAs("other-session", destination, "New server paragraph");
      const updated = await getBundle(destination);
      const destinationReads = pending.respondToDestinationRead(destination, updated);
      const getEditor = () => editor;
      await makeEditorDirty(getEditor, "DRAFT ");
      const draftText = getEditor()?.getText();
      expect(draftText).toContain("DRAFT ");
      await pending.release();

      expect(getEditor()?.getText()).toBe(draftText);
      expect(saveStateAttr()).toBe("dirty");
      if (kind === "group Reject") expect(destinationReads()).toBe(0);
    } finally {
      await pending.close();
    }
  });

  it("keeps the current draft after accepting a change-set", async () => {
    const path = "117-group-current";
    const id = await seedGroup([path], "Current change-set");
    const pending = residualResponse(`/api/changesets/${id}/accept`);
    let editor: Editor | null = null;
    try {
      renderDocPage(path, {
        onEditorReady: (value) => { editor = value; },
        autoSaveDelayMs: NEVER_AUTOSAVE_MS,
      });
      await showResidualLab(`Hello from ${path}`);
      fireEvent.click(await screen.findByRole("button", { name: "Accept change-set" }));
      await pending.committed();
      fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
      const getEditor = () => editor;
      await makeEditorDirty(getEditor, "DRAFT ");
      const draftText = getEditor()?.getText();
      expect(draftText).toContain("DRAFT ");
      await pending.release();

      expect(getEditor()?.getText()).toBe(draftText);
      expect(saveStateAttr()).toBe("dirty");
    } finally {
      await pending.close();
    }
  });

  it.each([
    ["a shared member", "118-group-shared-source", "119-group-shared-member", "119-group-shared-member"],
    ["a return visit", "120-group-return", "121-group-intermediate", "120-group-return"],
  ])("refreshes the document and review status for %s", async (_visit, source, via, destination) => {
    const paths = source === destination ? [source] : [source, destination];
    const id = await seedGroup(paths, `Accept from ${source}`);
    const beforeCommit = Promise.withResolvers<void>();
    const pending = residualResponse(`/api/changesets/${id}/accept`, undefined, beforeCommit.promise);
    try {
      const view = renderDocPage(source);
      await showResidualLab(`Hello from ${source}`);
      fireEvent.click(await screen.findByRole("button", { name: "Accept change-set" }));

      view.rerenderPath(via);
      await screen.findByText(`Hello from ${via}`);
      if (via !== destination) {
        view.rerenderPath(destination);
        await screen.findByText(`Hello from ${destination}`);
      }
      await screen.findByRole("button", { name: "Accept change-set" });
      beforeCommit.resolve();
      await pending.committed();
      await pending.release();

      await screen.findByRole("button", { name: "Undo change-set" });
      expect(screen.getByText(`Group text for ${destination}`)).toBeTruthy();
    } finally {
      beforeCommit.resolve();
      await pending.close();
    }
  });

  it.each([
    ["selection", "107-late-composer-source", "108-late-composer-destination", 201],
    ["error", "109-late-composer-source", "110-late-composer-destination", 409],
  ] as const)("keeps destination composer %s local", async (kind, source, destination, status) => {
    if (kind === "error") await seedResidualRequest(source, "Initial request");
    const pending = residualResponse("/api/annotations");
    try {
      const view = renderDocPage(source);
      await showResidualLab(`Hello from ${source}`);
      fireEvent.click(screen.getByText(`Hello from ${source}`));
      if (kind === "error") {
        await writeFile(join(docsRoot, source, "annotations.json"), JSON.stringify({
          schemaVersion: 1,
          annotations: [],
        }));
      }
      await submitResidualComposer("Request on the previous page");
      await pending.committed(status);

      view.rerenderPath(destination);
      fireEvent.click(await screen.findByText(`Hello from ${destination}`));
      const composer = await screen.findByPlaceholderText("What should change here?");
      fireEvent.change(composer, { target: { value: "Unsubmitted destination request" } });
      await pending.cacheDestinationReads(destination);
      await pending.release();

      if (kind === "selection") {
        expect(screen.queryByDisplayValue("Unsubmitted destination request") !== null).toBe(true);
      } else {
        const panel = screen.getByRole("complementary", { name: "AI workspace" });
        expect(within(panel).queryByText(/Annotations sidecar is stale/) !== null).toBe(false);
      }
    } finally {
      await pending.close();
    }
  });

  it("keeps the destination alias error after a successful late dismissal", async () => {
    const source = "111-late-dismiss-source";
    const destination = "112-late-dismiss-destination";
    const annotation = await seedResidualRequest(source, "Source request");
    await seedResidualRequest(destination, "Destination request");
    const pending = residualResponse(`/api/annotations/${annotation.id}/resolve`);
    try {
      const view = renderDocPage(source);
      await showResidualLab(`Hello from ${source}`);
      fireEvent.click(await screen.findByRole("button", { name: "Dismiss R1" }));
      await pending.committed();

      view.rerenderPath(destination);
      await screen.findByText("Destination request");
      await writeFile(join(docsRoot, destination, "annotations.json"), JSON.stringify({
        schemaVersion: 1,
        annotations: [],
      }));
      fireEvent.click(screen.getByRole("button", { name: "Dismiss R1" }));
      await screen.findByText(/^R1: Annotation not found/);
      await pending.release();

      expect(screen.queryByText(/^R1: Annotation not found/) !== null).toBe(true);
    } finally {
      await pending.close();
    }
  });

  it("keeps the destination proposal visible during a late standalone Reject", async () => {
    const source = "113-late-reject-source";
    const destination = "114-late-reject-destination";
    const { proposal } = await seedResidualProposal(source, "Source staged text");
    await seedResidualProposal(destination, "Destination staged text");
    const proposalsRead = makeResidualPause();
    let holdDestinationList = false;
    const pending = residualResponse(`/api/proposals/${proposal.id}/reject`, (url, init) => {
      if (holdDestinationList && url.pathname === "/api/proposals" && url.searchParams.get("path") === destination) {
        return rawRequest(url.pathname + url.search, init).then(proposalsRead.hold);
      }
    });
    try {
      const view = renderDocPage(source);
      await showResidualLab(`Hello from ${source}`);
      fireEvent.click(await screen.findByRole("button", { name: "Reject P1" }));
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await pending.committed();

      view.rerenderPath(destination);
      await screen.findAllByText("Destination staged text");
      expect(screen.getByRole("button", { name: "Accept P1" })).toBeTruthy();
      holdDestinationList = true;
      await pending.release();

      expect(screen.queryByRole("button", { name: "Accept P1" }) !== null).toBe(true);
    } finally {
      await pending.close();
      await proposalsRead.release();
    }
  });

  it("keeps the destination review Undo available after a late review Undo", async () => {
    const source = "115-late-review-undo-source";
    const destination = "116-late-review-undo-destination";
    for (const path of [source, destination]) {
      const annotation = await seedResidualRequest(path, `Request on ${path}`);
      await seedResidualProposal(path, `Accepted text on ${path}`, annotation.id);
    }
    async function acceptForReview(path: string) {
      fireEvent.click(await screen.findByRole("button", { name: "Accept R1" }));
      await screen.findByRole("button", { name: "Done (1)" });
      fireEvent.click(screen.getByRole("button", { name: "Done (1)" }));
      const undo = await screen.findByRole<HTMLButtonElement>("button", { name: "Undo R1" });
      expect(undo.disabled).toBe(false);
      expect(screen.getByText(`Accepted text on ${path}`)).toBeTruthy();
      return undo;
    }

    const pending = residualResponse("/api/undo");
    try {
      const view = renderDocPage(source);
      await showResidualLab(`Hello from ${source}`);
      fireEvent.click(await acceptForReview(source));
      await pending.committed();

      view.rerenderPath(destination);
      await screen.findByText(`Hello from ${destination}`);
      await acceptForReview(destination);
      await pending.release();

      const undo = screen.queryByRole<HTMLButtonElement>("button", { name: "Undo R1" });
      expect(undo?.disabled).toBe(false);
    } finally {
      await pending.close();
    }
  });
});

function makeResidualPause() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return {
    async hold(response: Response) {
      await promise;
      return response;
    },
    async release() {
      await act(async () => resolve());
    },
  };
}

function residualResponse(
  route: string,
  respond?: (url: URL, init?: RequestInit) => Promise<Response> | undefined,
  beforeCommit?: Promise<void>,
) {
  const pause = makeResidualPause();
  let status: number | undefined;
  let proposalRead: { path: string; payload: unknown } | undefined;
  let bundleRead: { path: string; bundle: Awaited<ReturnType<typeof getBundle>>; count: number } | undefined;
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, "http://localhost/");
      if (url.pathname === "/api/events") return new Response(new ReadableStream());
      if (url.pathname === route && init?.method === "POST" && status === undefined) {
        if (beforeCommit) await beforeCommit;
        const response = await original(input, init);
        status = response.status;
        return pause.hold(response);
      }
      if (bundleRead && url.pathname === "/api/bundle" && url.searchParams.get("path") === bundleRead.path) {
        bundleRead.count += 1;
        return Response.json(bundleRead.bundle);
      }
      if (proposalRead && url.pathname === "/api/proposals" && url.searchParams.get("path") === proposalRead.path) {
        return Response.json(proposalRead.payload);
      }
      return respond?.(url, init) ?? original(input, init);
    },
    { preconnect: original.preconnect },
  );
  return {
    async committed(expected?: number) {
      await waitFor(() => expect(status).toBeDefined());
      if (expected !== undefined) expect(status).toBe(expected);
      else expect(status).toBe(200);
    },
    respondToDestinationRead(path: string, bundle: Awaited<ReturnType<typeof getBundle>>) {
      const read = { path, bundle, count: 0 };
      bundleRead = read;
      return () => read.count;
    },
    async cacheDestinationReads(path: string) {
      bundleRead = { path, bundle: await getBundle(path), count: 0 };
      const response = await rawRequest(`/api/proposals?path=${path}`);
      expect(response.ok).toBe(true);
      proposalRead = { path, payload: await response.json() };
    },
    release: pause.release,
    async close() {
      await pause.release();
      globalThis.fetch = original;
    },
  };
}
