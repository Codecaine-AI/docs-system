import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { resolveObjectURL } from "node:buffer";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import { PDFDocument } from "pdf-lib";
import { buildPdfHtml, createPrintContext } from "../_components/ExportDialog/pdf-document";
import { exportPages, pdfEntryPath } from "../_components/ExportDialog/pdf-selection";
import { ExportDialog, ExportDialogEvents } from "../_components/ExportDialog";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { mountComponent, type Mounted } from "../../../../docs-viewer/src/effect-ui/testing/mount";

const tree: DocsTreeNode[] = [{ name: "Guide", kind: "bundle", path: "10-guide", children: [
  { name: "Setup", kind: "bundle", path: "10-guide/10-setup" },
  { name: "Advanced", kind: "dir", path: "10-guide/20-advanced", children: [
    { name: "Setup", kind: "bundle", path: "10-guide/20-advanced/10-setup" },
    { name: "asset", kind: "file", path: "10-guide/20-advanced/asset" },
  ] },
] }];

let mounted: Mounted<{ tree: DocsTreeNode[]; currentPath: string | null }, ExportDialogEvents> | undefined;
const mountDialog = async (props: { tree: DocsTreeNode[]; currentPath: string | null }) => {
  mounted = await mountComponent(ExportDialog, props);
  return mounted;
};
/** A click or change, then the dialog's render. */
const click = async (element: Element) => { fireEvent.click(element); await mounted!.settle(); };
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});
describe("PDF selection", () => {
  test("preserves tree order, parent pages and full paths without legacy files", () => {
    expect(exportPages(tree).map(page => pdfEntryPath(page.path))).toEqual([
      "10-guide.pdf", "10-guide/10-setup.pdf", "10-guide/20-advanced/10-setup.pdf",
    ]);
    for (const path of ["../escape", "/absolute", "a/../b", "a\\b", "a//b", "a\n"]) expect(() => pdfEntryPath(path)).toThrow();
  });
  test("defaults to ZIP/current page, allows section and individual selection, disables empty exports", async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    await mountDialog({ tree, currentPath: "10-guide" });
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("zip");
    expect(screen.getByText("1 selected")).toBeTruthy();
    await click(screen.getByText("Select section"));
    expect(screen.getByText("3 selected")).toBeTruthy();
    await click(screen.getAllByLabelText("Setup")[0]!);
    expect(screen.getByText("2 selected")).toBeTruthy();
    await click(screen.getByText("Clear"));
    expect((screen.getByRole("button", { name: /^Export$/ }) as HTMLButtonElement).disabled).toBe(true);
    await click(screen.getByLabelText("Advanced"));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  test("blocks selection above 100 pages and clears the warning at 100", async () => {
    const pages: DocsTreeNode[] = Array.from({ length: 101 }, (_, index) => ({
      kind: "bundle",
      name: `Page ${index + 1}`,
      path: `page-${index + 1}`,
    }));
    const showModal = spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (
      this: HTMLDialogElement,
    ) {
      this.open = true;
    });
    try {
      await mountDialog({ tree: pages, currentPath: null });
      const submit = screen.getByRole("button", { name: "Export" });

      await click(screen.getByRole("button", { name: "Select all" }));
      expect(screen.getByRole("alert").textContent).toBe("Select up to 100 pages per export.");
      expect(submit).toHaveProperty("disabled", true);

      await click(screen.getByRole("checkbox", { name: "Page 101" }));
      expect(screen.getByText("100 selected")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(submit).toHaveProperty("disabled", false);
    } finally {
      showModal.mockRestore();
    }
  });
});

describe("PDF print document", () => {
  const SEQUENCE = {
    version: 1,
    id: "flow",
    title: "Login flow",
    participants: [
      { id: "a", name: "user", kind: "participant" },
      { id: "b", name: "service", kind: "participant" },
    ],
    items: [
      { kind: "message", id: "m1", from: "a", to: "b", line: "sync", text: "sign in" },
      { kind: "message", id: "m2", from: "b", to: "a", line: "return", text: "token" },
    ],
    style: {},
  };
  const page = (blocks: Record<string, unknown>) => ({
    schemaVersion: 1,
    id: "guide",
    title: "Guide",
    root: "root",
    blocks: { root: { id: "root", type: "paragraph", props: {}, children: Object.keys(blocks) }, ...blocks },
  });
  const sequenceBlock = (id: string, file: string) =>
    ({ id, type: "sequence", props: { src: `./assets/sequences/${file}`, title: id }, children: [] });
  const paragraph = (id: string, text: Array<{ insert: string; attributes?: Record<string, unknown> }>) =>
    ({ id, type: "paragraph", props: {}, text, children: [] });
  const FONT = new Uint8Array([1, 2, 3]);
  const FONT_DATA = "data:font/woff2;base64,AQID";

  const originalFetch = globalThis.fetch;
  const happyDOM = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
  const originalUrl = window.location.href;
  let styles: HTMLStyleElement | null = null;
  let requested: string[] = [];
  /** Serves bundles and sequence sidecars, then delegates other requests to the fixture response. */
  function serve(docs: Record<string, unknown>, respond: (url: string) => Promise<Response> = async () => new Response(new Blob([FONT], { type: "font/woff2" }))) {
    requested = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith("api/bundle")) return Response.json({ doc: docs[new URLSearchParams(url.split("?")[1]).get("path") ?? ""] });
      if (url.startsWith("api/sequence")) return Response.json({ sequence: SEQUENCE });
      return respond(url);
    }) as typeof fetch;
  }
  /** The app stylesheet a print context collects: the bundled faces, one cross-origin face, and the code font rule. */
  function installStyles() {
    happyDOM.setURL("http://docs.test/");
    styles = document.createElement("style");
    styles.textContent = [
      '@font-face { font-family: "Inter"; font-weight: 400; src: url("/fonts/Inter-Regular.woff2") format("woff2"); }',
      '@font-face { font-family: "IBM Plex Mono"; font-weight: 400; src: url("/fonts/IBMPlexMono-Regular.woff2") format("woff2"); }',
      '@font-face { font-family: "Elsewhere"; src: url("https://fonts.example/elsewhere.woff2") format("woff2"); }',
      ".docs-markdown { font-family: var(--font-tx02); }",
      ".docs-markdown code { font-family: var(--docs-font-code); }",
    ].join("\n");
    document.head.append(styles);
  }
  afterEach(() => {
    styles?.remove();
    styles = null;
    globalThis.fetch = originalFetch;
    happyDOM.setURL(originalUrl);
  });

  test("prints saved HTML text once and adds no visible title to new drawings", async () => {
    const drawing = (id: string, props: Record<string, string>) =>
      ({ id, type: "html", props: { html: "<b>Drawing</b>", ...props }, children: [] });
    serve({ guide: page({
      legacy: drawing("legacy", { title: "HTML diagram", caption: "Before <after> & now" }),
      named: drawing("named", { title: "Checkout flow" }),
      current: drawing("current", {}),
    }) });
    const html = new DOMParser().parseFromString(await buildPdfHtml("guide", createPrintContext()), "text/html");
    const block = (id: string) => html.querySelector(`[data-block-id="${id}"]`)!;
    expect(block("legacy").textContent?.match(/HTML diagram/g)).toHaveLength(1);
    expect(block("legacy").querySelector("figcaption")?.textContent).toBe("Before <after> & now");
    expect(block("named").textContent).toBe("Checkout flow");
    expect(block("current").textContent).toBe("");
    expect(html.querySelectorAll('iframe[sandbox=""]')).toHaveLength(3);
  });

  test("keeps video titles and captions when printing a playback note or a link", async () => {
    serve({ guide: page({
      local: { id: "local", type: "video", props: { src: "./assets/videos/demo.mp4", title: "Local title", caption: "Local note" }, children: [] },
      remote: { id: "remote", type: "video", props: { url: "https://vimeo.com/76979871", title: "Remote title", caption: "Remote note" }, children: [] },
    }) });
    const html = new DOMParser().parseFromString(await buildPdfHtml("guide", createPrintContext()), "text/html");
    expect(html.querySelector("video")).toBeNull();
    expect(html.body.textContent).toContain("view this page in Docs");
    for (const text of ["Local title", "Local note", "Remote title", "Remote note"]) {
      expect(html.body.textContent).toContain(text);
    }
  });

  test("inlines diagrams as SVG whose marker ids stay unique on the page", async () => {
    serve({ guide: page({ first: sequenceBlock("first", "a.sequence.json"), second: sequenceBlock("second", "b.sequence.json") }) });
    const html = new DOMParser().parseFromString(await buildPdfHtml("guide", createPrintContext()), "text/html");
    const diagrams = Array.from(html.querySelectorAll("figure .pdf-diagram > svg"));
    expect(diagrams).toHaveLength(2);
    expect(html.querySelector("figure img")).toBeNull();
    // The figure name stays accessible without a second heading over the sidecar drawing.
    expect(html.querySelector("body > article.pdf-document > h1")?.textContent).toBe("Guide");
    expect(html.querySelector("figure > figcaption")).toBeNull();
    expect(Array.from(html.querySelectorAll("figure"), figure => figure.getAttribute("aria-label"))).toEqual(["first", "second"]);
    expect(diagrams[0]?.textContent).toContain("sign in");
    expect(diagrams[0]?.textContent).not.toContain("Login flow");
    expect(html.querySelector("[data-pdf-diagram]")).toBeNull();
    const comments = html.createTreeWalker(html.body, NodeFilter.SHOW_COMMENT);
    expect(comments.nextNode()).toBeNull();
    const ids = Array.from(html.querySelectorAll("[id]"), element => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of diagrams) {
      const own = new Set(Array.from(svg.querySelectorAll("[id]"), element => element.id));
      const references = Array.from(svg.outerHTML.matchAll(/url\(#([^)]+)\)/g), match => match[1]!);
      expect(references.length).toBeGreaterThan(0);
      for (const reference of references) expect(own.has(reference)).toBe(true);
    }
  });

  test("a canvas view prints its section label once inside the drawing", async () => {
    const canvas = await Bun.file(new URL("../../../../../e2e/fixtures/corpus/40-embeds/assets/canvases/interaction-surfaces.canvas.json", import.meta.url)).json();
    const props = { src: "./assets/canvases/interaction-surfaces.canvas.json", view: "one-state-two-readers" };
    serve({ guide: page({ board: { id: "board", type: "canvas", props, children: [] } }) }, async () => Response.json({ canvas }));
    const html = new DOMParser().parseFromString(await buildPdfHtml("guide", createPrintContext()), "text/html");
    const figure = html.querySelector("figure")!;
    expect(figure.getAttribute("aria-label")).toBe("One state, two readers");
    expect(figure.querySelector("figcaption")).toBeNull();
    expect(figure.querySelector(".pdf-diagram svg")?.textContent?.match(/ONE STATE, TWO READERS/g)).toHaveLength(1);
  });

  test("a sequence without a block title keeps its sidecar name off the drawing", async () => {
    const block = sequenceBlock("first", "a.sequence.json");
    serve({ guide: page({ first: { ...block, props: { src: block.props.src } } }) });
    const html = new DOMParser().parseFromString(await buildPdfHtml("guide", createPrintContext()), "text/html");
    expect(html.querySelector("figure")?.getAttribute("aria-label")).toBe("Login flow");
    expect(html.querySelector(".pdf-diagram svg")?.textContent).not.toContain("Login flow");
  });

  test("embeds the font files each page renders, fetching each file once", async () => {
    installStyles();
    serve({
      prose: page({ p: paragraph("p", [{ insert: "Only prose." }]) }),
      code: page({ p: paragraph("p", [{ insert: "Call " }, { insert: "measure()", attributes: { code: true } }]) }),
    });
    const print = createPrintContext();
    const prose = await buildPdfHtml("prose", print);
    expect(prose).toContain(`font-family: Inter; font-weight: 400; src: url("${FONT_DATA}") format("woff2")`);
    expect(prose).not.toContain('font-family: "IBM Plex Mono"');
    expect(prose).not.toContain(".woff2\"");
    expect(prose).not.toContain("Elsewhere");
    const code = await buildPdfHtml("code", print);
    expect(code).toContain(`font-family: "IBM Plex Mono"; font-weight: 400; src: url("${FONT_DATA}") format("woff2")`);
    expect(requested.filter(url => url.endsWith(".woff2"))).toEqual([
      "http://docs.test/fonts/Inter-Regular.woff2",
      "http://docs.test/fonts/IBMPlexMono-Regular.woff2",
    ]);
    expect(print.missingFonts.size).toBe(0);
  });

  test("leaves out a font file that fails to load and reports it, instead of failing the export", async () => {
    installStyles();
    serve(
      { code: page({ p: paragraph("p", [{ insert: "Call " }, { insert: "measure()", attributes: { code: true } }]) }) },
      async url => (url.includes("Plex") ? new Response("missing", { status: 404 }) : new Response(new Blob([FONT], { type: "font/woff2" }))),
    );
    const print = createPrintContext();
    const html = await buildPdfHtml("code", print);
    expect(html).toContain(`src: url("${FONT_DATA}")`);
    expect(html).not.toContain("IBMPlexMono-Regular.woff2");
    expect(Array.from(print.missingFonts)).toEqual(["IBM Plex Mono 400"]);
  });

  test("closing during combined PDF packaging leaves no live download URL", async () => {
    const source = await PDFDocument.create();
    source.addPage();
    const sourceBytes = await source.save();
    serve({ "10-guide": page({ p: paragraph("p", [{ insert: "Fixture" }]) }) }, async url => {
      if (url !== "api/export-pdf") throw new Error(`Unexpected fixture request: ${url}`);
      return new Response(new Uint8Array(sourceBytes));
    });

    const packaged = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const save = PDFDocument.prototype.save;
    const pauseSave = spyOn(PDFDocument.prototype, "save").mockImplementation(async function (
      this: PDFDocument,
      options,
    ) {
      const bytes = await save.call(this, options);
      packaged.resolve();
      await release.promise;
      return bytes;
    });

    const createdUrls: string[] = [];
    const createObjectURL = URL.createObjectURL.bind(URL);
    const trackUrls = spyOn(URL, "createObjectURL").mockImplementation(blob => {
      const url = createObjectURL(blob);
      createdUrls.push(url);
      return url;
    });
    const download = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const showModal = spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (
      this: HTMLDialogElement,
    ) {
      this.open = true;
    });
    try {
      const dialog = await mountDialog({ tree, currentPath: "10-guide" });
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "combined" } });
      await dialog.settle();
      await click(screen.getByRole("button", { name: "Export" }));
      await packaged.promise;

      await click(screen.getByRole("button", { name: "Close export" }));
      expect(dialog.emitted).toEqual([ExportDialogEvents.RequestedClose()]);
      // The host stops rendering the dialog on RequestedClose.
      await dialog.unmount();
      mounted = undefined;
      expect(screen.queryByRole("dialog")).toBeNull();
      release.resolve();
      for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(download).not.toHaveBeenCalled();
      expect(createdUrls.filter(url => resolveObjectURL(url) !== undefined)).toEqual([]);
    } finally {
      release.resolve();
      createdUrls.forEach(URL.revokeObjectURL);
      showModal.mockRestore();
      download.mockRestore();
      trackUrls.mockRestore();
      pauseSave.mockRestore();
    }
  });

  test("a failed print shows the server's detail and frees the dialog", async () => {
    serve({ "10-guide": page({ p: paragraph("p", [{ insert: "Fixture" }]) }) }, async url => {
      if (url !== "api/export-pdf") throw new Error(`Unexpected fixture request: ${url}`);
      return Response.json({ detail: "Printer offline." }, { status: 503 });
    });
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    await mountDialog({ tree, currentPath: "10-guide" });
    await click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Printer offline."), { timeout: 10_000 });
    expect(screen.getByRole("alert").className).toBe("pdf-error");
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(false);
  }, 15_000);

  test("Cancel export releases the dialog while a request is stalled", async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    let stalled = false;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      if (String(input) === "api/bundle?path=cancel-probe") stalled = true;
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    await mountDialog({ tree: [{ name: "Probe", kind: "bundle", path: "cancel-probe" }], currentPath: "cancel-probe" });
    await click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("button", { name: "Exporting…" })).toHaveProperty("disabled", true);
    // The export loads its PDF modules lazily, which can take seconds in a loaded run.
    await waitFor(() => expect(stalled).toBe(true), { timeout: 10_000 });
    await click(screen.getByRole("button", { name: "Cancel export" }));
    expect(screen.getByRole("status").textContent).toBe("Export canceled.");
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(false);
  }, 15_000);
});
