// The page of index.browser.test.ts: the ExportDialog in Chromium, with the docs API stubbed,
// so its modal, its export run, its download URLs and its unmount run for real.
import { BrowserHost } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Effect, Exit, Scope } from "effect";
import { PDFDocument } from "pdf-lib";
import { detachedTargets, listenerCounts } from "../../../../../docs-viewer/src/effect-ui/testing/probes";
import { ExportDialog, type ExportDialogEvents } from "./index";

const tree: DocsTreeNode[] = [
  { name: "Guide", kind: "bundle", path: "10-guide" },
  { name: "Notes", kind: "bundle", path: "20-notes" },
];
const page = (id: string) => ({
  schemaVersion: 1,
  id,
  title: id,
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
    p: { id: "p", type: "paragraph", props: {}, text: [{ insert: `Body of ${id}` }], children: [] },
  },
});

const emitted: Array<string> = [];
const clicked: Array<string> = [];
const created: Array<string> = [];
const printed: Array<string> = [];

const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("api/bundle")) {
    return Response.json({ doc: page(new URLSearchParams(url.split("?")[1]).get("path") ?? "") });
  }
  if (url === "api/export-pdf") {
    printed.push(String(JSON.parse(String(init?.body)).html).includes("<article class=\"pdf-document") ? "article" : "other");
    const pdf = await PDFDocument.create();
    pdf.addPage();
    return new Response(new Uint8Array(await pdf.save()));
  }
  return realFetch(input, init);
}) as typeof fetch;
const createObjectURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob: Blob | MediaSource) => {
  const url = createObjectURL(blob);
  created.push(url);
  return url;
};
HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
  clicked.push(this.download);
};

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(
      BrowserHost.mountEffect(ExportDialog, { tree, currentPath: "10-guide" }, container, {
        head: false,
        onEmit: (event: ExportDialogEvents) => void emitted.push(event._tag),
      }).pipe(Scope.provide(scope)),
    );
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
  detached: () => detachedTargets(),
  modal: () => document.querySelector("dialog.pdf-export-dialog")?.matches(":modal") ?? false,
  record: () => ({ emitted, clicked, created, printed }),
  /** Which of the created object URLs still resolve. */
  live: () => Promise.all(created.map(url => realFetch(url).then(() => true, () => false))),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
