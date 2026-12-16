import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { fetch as bunFetch, spawn, type Subprocess } from "bun";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import type { Editor } from "@tiptap/core";

import { applyDocOps, getBundle, undoPatch } from "../data/api";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { App } from "../App";
import { readAppBoot } from "../_lib/app-boot";
import { DocPage } from "../_components/DocPage";

/**
 * LIVE smoke: boots a REAL listening docs server over a temp COPY of a real
 * docs tree and drives the workbench through real HTTP (happy-dom DOM, Bun's
 * native fetch pointed at the live port — including the SSE stream).
 *
 * Opt-in: set DOCS_SMOKE_ROOT to a real docs tree, e.g.
 *
 *   DOCS_SMOKE_ROOT="/path/to/some/docs" \
 *     bun test packages/docs-workbench/web/src/__tests__/live-smoke.test.ts
 *
 * The tree is COPIED into a temp dir first — writes (ops saves, annotations,
 * undo) never touch the source. Skipped entirely when the env var is unset,
 * so `bun test` stays hermetic.
 */

const SMOKE_SOURCE = Bun.env.DOCS_SMOKE_ROOT ?? "";
const enabled = SMOKE_SOURCE.length > 0;
const smokeIt = enabled ? it : it.skip;

let smokeRoot = "";
let baseUrl = "";
let serverProc: Subprocess | null = null;
let realFetch: typeof fetch;

/** First bundle path (folder containing doc.json) under the smoke root. */
let bundlePath = "";
/** A block id from that bundle's doc.json, used as the annotation target. */
let firstBlockId = "";

async function findFirstBundle(root: string, rel = ""): Promise<string | null> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && entry.name === "doc.json")) return rel;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const nested = await findFirstBundle(root, rel ? `${rel}/${entry.name}` : entry.name);
    if (nested) return nested;
  }
  return null;
}

beforeAll(async () => {
  if (!enabled) return;
  smokeRoot = await mkdtemp(join(tmpdir(), "docs-live-smoke-"));
  // Copy a real subtree (bounded: the first two top-level dirs) — never the
  // whole corpus, and never the original.
  const top = (await readdir(SMOKE_SOURCE, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort()
    .slice(0, 2);
  for (const dir of top) {
    await cp(join(SMOKE_SOURCE, dir), join(smokeRoot, dir), { recursive: true });
  }

  // Boot the REAL server in a separate process: this test process runs under
  // happy-dom (whose Response global would break Bun.serve in-process), and
  // an out-of-process boot is what `docs-cli serve` actually does anyway.
  const repoRoot = resolve(import.meta.dir, "../../../../..");
  const port = 42000 + Math.floor(Math.random() * 2000);
  serverProc = spawn(
    [
      "bun",
      "packages/docs-cli/src/index.ts",
      "serve",
      "--root",
      smokeRoot,
      "--themes-root",
      join(smokeRoot, ".themes"),
      "--port",
      String(port),
    ],
    { cwd: repoRoot, stdout: "ignore", stderr: "pipe" },
  );
  baseUrl = `http://127.0.0.1:${port}/`;
  // Wait for readiness.
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const probe = await bunFetch(`${baseUrl}api/tree`);
      if (probe.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error("live-smoke: server did not become ready");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }

  // The SPA fetches relative URLs; resolve them against the LIVE server and
  // go through Bun's native fetch (real sockets, real SSE stream).
  realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return bunFetch(new URL(raw, baseUrl).toString(), init as never);
  }) as typeof fetch;

  const found = await findFirstBundle(smokeRoot);
  if (!found) throw new Error("live-smoke: no doc.json bundle in the copied tree");
  bundlePath = found;
  const doc = JSON.parse(await readFile(join(smokeRoot, bundlePath, "doc.json"), "utf8")) as {
    root: string;
    blocks: Record<string, { id: string; children?: string[] }>;
  };
  const rootChildren = doc.blocks[doc.root]?.children ?? [];
  firstBlockId = rootChildren[0] ?? doc.root;
});

afterAll(async () => {
  if (!enabled) return;
  globalThis.fetch = realFetch;
  serverProc?.kill();
  await rm(smokeRoot, { recursive: true, force: true });
});

const scopes: Array<{ scope: Scope.Closeable; nodes: Array<HTMLElement> }> = [];

/** Mounts the Effect UI shell as main.ts does. */
async function renderApp() {
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  scopes.push({ scope, nodes: [container] });
  await Effect.runPromise(BrowserHost.mountEffect(App, readAppBoot(false), container, { head: false }).pipe(Scope.provide(scope)));
}

afterEach(async () => {
  for (const { scope, nodes } of scopes.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    for (const node of nodes) node.remove();
  }
  window.location.hash = "";
});

/** Mounts DocPage as App does, with a topbar slot for its page actions. */
async function renderDocPage(options?: { onEditorReady?: (editor: Editor) => void }) {
  const topbar = document.createElement("div");
  document.body.appendChild(topbar);
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  scopes.push({ scope, nodes: [container, topbar] });
  await Effect.runPromise(
    BrowserHost.mountEffect(
      DocPage,
      {
        path: bundlePath,
        isStatic: false,
        sidePeekOpen: false,
        alignment: "left",
        topbarActionsTarget: topbar,
        ...(options?.onEditorReady ? { onEditorReady: options.onEditorReady } : {}),
      },
      container,
      { head: false, key: "live-smoke-doc-page" },
    ).pipe(Scope.provide(scope)),
  );
}

describe("live smoke (real server, real docs copy)", () => {
  smokeIt("tree renders and the workbench header shows the mode switcher", async () => {
    window.location.hash = `#/${bundlePath}`;
    await renderApp();
    await waitFor(
      () => {
        expect(!!screen.getByText(`docs/${bundlePath}`)).toBe(true);
        expect(document.querySelector('[data-docs-tree-path][aria-current="page"]')?.getAttribute("data-docs-tree-path")).toBe(bundlePath);
      },
      { timeout: 10000 },
    );
    expect(screen.queryByRole("complementary", { name: "AI workspace" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Show AI panel" })).toBeTruthy();
  });

  smokeIt(
    "an edit-mode save round-trips ops, the SSE frame arrives, and undo works once",
    async () => {
      // Raw SSE listener on the live stream (separate from the app's own).
      const frames: Array<{ path: string; patchId: string; actor: string }> = [];
      const sseResponse = await bunFetch(new URL("api/events", baseUrl).toString());
      expect(sseResponse.headers.get("content-type")).toContain("text/event-stream");
      const reader = sseResponse.body!.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      const pump = (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          sseBuffer += typeof value === "string" ? value : decoder.decode(value, { stream: true });
          for (const frame of sseBuffer.split(/\r?\n\r?\n/).slice(0, -1)) {
            if (/^event:/m.test(frame)) continue; // named connected/keepalive frames
            const data = frame
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart())
              .join("\n");
            if (data) frames.push(JSON.parse(data));
          }
          sseBuffer = sseBuffer.slice(sseBuffer.lastIndexOf("\n\n") + 2);
        }
      })();
      void pump;

      let editor: Editor | null = null;
      await renderDocPage({ onEditorReady: (e) => (editor = e) });
      const closeAi = screen.queryByRole("button", { name: "Hide AI panel" });
      if (closeAi) fireEvent.click(closeAi);
      await waitFor(
        () => {
          expect(editor).toBeTruthy();
        },
        { timeout: 10000 },
      );
      editor!.commands.insertContentAt(1, "SMOKEMARK ");
      // Saved is visible before an edit too. Only the completed autosave enables undo.
      await screen.findByRole("button", { name: "Undo last save" }, { timeout: 10000 });
      await waitFor(
        () => {
          expect(!!screen.getByText("Saved")).toBe(true);
        },
        { timeout: 10000 },
      );

      // Persisted into the temp COPY.
      const savedRaw = await readFile(join(smokeRoot, bundlePath, "doc.json"), "utf8");
      expect(savedRaw).toContain("SMOKEMARK");

      // The SSE frame for our save arrived over the real socket.
      const sessionId = window.sessionStorage.getItem("docs-workbench-session-id");
      await waitFor(
        () => {
          expect(frames.some((frame) => frame.path === bundlePath && !!frame.patchId)).toBe(true);
        },
        { timeout: 10000 },
      );
      const ownFrame = frames.find((frame) => frame.path === bundlePath);
      expect(ownFrame?.actor).toBe(sessionId ?? "");

      // Undo once from the header...
      fireEvent.click(await screen.findByText("Undo last save"));
      await waitFor(
        () => {
          expect(!!screen.getByText("Undo applied.")).toBe(true);
        },
        { timeout: 10000 },
      );
      const revertedRaw = await readFile(join(smokeRoot, bundlePath, "doc.json"), "utf8");
      expect(revertedRaw).not.toContain("SMOKEMARK");

      await reader.cancel().catch(() => {});
    },
    30000,
  );

  smokeIt(
    "an annotation creates against a real block and resolves",
    async () => {
      await renderDocPage();
      fireEvent.click(await screen.findByRole("button", { name: "Show AI panel" }));
      await waitFor(() => {
        expect(!!document.querySelector(`[data-annotation-targeting="true"] [data-block-id="${firstBlockId}"]`)).toBe(true);
      });
      const block = document.querySelector(`[data-block-id="${firstBlockId}"]`);

      // Shared targeting layer: hovering the real block draws the dotted
      // glide ring and the floating chip labelled from the block registry.
      fireEvent.mouseMove(block!);
      await waitFor(() => expect(!!document.querySelector('[data-annotation-ui="hover-ring"]')).toBe(true));
      const chip = document.querySelector('[data-annotation-ui="hover-chip"]');
      expect(!!chip).toBe(true);
      expect((chip?.textContent ?? "").length).toBeGreaterThan(0);

      // Clicking pins the block and opens the anchored composer popover
      // (single agent-request intent — no picker).
      fireEvent.click(block!);
      await waitFor(() => {
        expect(!!document.querySelector("[data-docs-lab-composer]")).toBe(true);
      });
      const composer = screen.getByPlaceholderText("What should change here?") as HTMLTextAreaElement;
      composer.value = "Live smoke annotation.";
      composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      const dismissButtons = () => screen.queryAllByRole("button", { name: /^Dismiss R/ });
      const previous = new Set(dismissButtons().map(button => button.getAttribute("aria-label")));
      fireEvent.click(screen.getByRole("button", { name: "Queue" }));
      await waitFor(
        () => {
          expect(!!document.querySelector("[data-docs-lab-composer]")).toBe(false);
          expect(screen.getAllByText("Live smoke annotation.").length).toBeGreaterThan(0);
        },
        { timeout: 10000 },
      );
      const annotationsRaw = await readFile(join(smokeRoot, bundlePath, "annotations.json"), "utf8");
      expect(annotationsRaw).toContain("Live smoke annotation.");

      // Dismiss resolves the request in the stored annotations.
      const added = dismissButtons().filter(button => !previous.has(button.getAttribute("aria-label")));
      expect(added).toHaveLength(1);
      fireEvent.click(added[0]);
      await waitFor(async () => {
        const stored = JSON.parse(await readFile(join(smokeRoot, bundlePath, "annotations.json"), "utf8"));
        const saved = stored.annotations.find((item: { body: string }) => item.body === "Live smoke annotation.");
        expect(saved?.status).toBe("resolved");
      });
    },
    30000,
  );

  smokeIt("undo is single-use against the live server", async () => {
    const bundle = await getBundle(bundlePath);
    const doc = bundle.doc as { root: string; blocks: Record<string, { children?: string[] }> };
    const blockId = doc.blocks[doc.root]?.children?.[0];
    if (!blockId) return;
    const saved = await applyDocOps(
      bundlePath,
      [{ type: "updateBlock", blockId, text: [{ insert: "Undo-contract smoke" }] }],
      bundle.doc_hash,
    );
    expect((await undoPatch(saved.patch_id)).ok).toBe(true);
    const second = await undoPatch(saved.patch_id);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.alreadyUndone).toBe(true);
  });
});
