// One PDF export run, as a Stream of steps for the ExportDialog's ExportPages Command.
// This module imports no @effect/ui: it is the DOM and network work the Command body runs.
// pdf-document, pdf-lib and fflate load on the first run, so the dialog chunk stays small.
import { Effect, Exit, Queue, Stream } from "effect";
import { PdfExportFailure, attempt } from "./pdf-export-failure";
import { pdfEntryPathEffect } from "./pdf-selection";

export type ExportFormat = "zip" | "combined" | "separate";
export type ExportDownload = { readonly name: string; readonly url: string };
export type ExportPage = { readonly path: string; readonly name: string };

/** What a run reports: progress text, then a success or a failure. */
export type ExportStep =
  | { readonly _tag: "Progress"; readonly text: string }
  | { readonly _tag: "Succeeded"; readonly downloads: ReadonlyArray<ExportDownload>; readonly status: string }
  | { readonly _tag: "Failed"; readonly message: string };

type PdfFile = { readonly path: string; readonly bytes: Uint8Array };

/** The download files of `format`: one combined PDF with page numbers, one ZIP, or one PDF per page. */
const packFiles = (files: ReadonlyArray<PdfFile>, format: ExportFormat) =>
  attempt(async (): Promise<Array<{ name: string; bytes: Uint8Array; type: string }>> => {
    if (format === "combined") {
      const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
      const combined = await PDFDocument.create();
      for (const file of files) {
        const pdf = await PDFDocument.load(file.bytes);
        for (const page of await combined.copyPages(pdf, pdf.getPageIndices())) combined.addPage(page);
      }
      combined.setTitle("Docs export");
      const font = await combined.embedFont(StandardFonts.Helvetica);
      combined.getPages().forEach((page, index) => {
        const text = `${index + 1} / ${combined.getPageCount()}`;
        page.drawText(text, { x: (page.getWidth() - font.widthOfTextAtSize(text, 9)) / 2, y: 20, size: 9, font, color: rgb(.4, .4, .4) });
      });
      return [{ name: "docs.pdf", bytes: await combined.save(), type: "application/pdf" }];
    }
    if (format === "zip") {
      const { zip } = await import("fflate");
      const bytes = await new Promise<Uint8Array>((resolve, reject) => zip(Object.fromEntries(files.map(file => [file.path, file.bytes])), { level: 0 }, (error, data) => error ? reject(error) : resolve(data)));
      return [{ name: "docs-pdfs.zip", bytes, type: "application/zip" }];
    }
    return files.map((file, index) => ({ name: `${String(index + 1).padStart(2, "0")}-${file.path.split("/").at(-1)}`, bytes: file.bytes, type: "application/pdf" }));
  });

/**
 * Renders each page, prints it through `api/export-pdf`, packs the files in
 * `format`, makes one object URL per download and starts each download.
 * Interrupted, it stops its requests and font downloads, creates no further
 * URL, revokes the ones it made, and starts no download.
 */
const runExport = (pages: ReadonlyArray<ExportPage>, format: ExportFormat, progress: (text: string) => void) => {
  const created: ExportDownload[] = [];
  return Effect.gen(function*() {
    const controller = yield* Effect.acquireRelease(Effect.sync(() => new AbortController()), run => Effect.sync(() => run.abort()));
    const { buildPdfHtml, createPrintContext } = yield* attempt(() => import("./pdf-document"));
    const print = createPrintContext(controller.signal);
    const files: PdfFile[] = [];
    for (const [index, page] of pages.entries()) {
      progress(`Rendering ${index + 1} of ${pages.length}: ${page.name}`);
      const html = yield* attempt(() => buildPdfHtml(page.path, print));
      const response = yield* attempt(signal => fetch("api/export-pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ html, pageNumbers: format !== "combined" }), signal }));
      if (!response.ok) {
        const detail = yield* attempt((): Promise<{ detail?: string }> => response.json()).pipe(Effect.orElseSucceed(() => ({ detail: undefined })));
        return yield* new PdfExportFailure({ message: detail.detail || `PDF export failed (${response.status}).` });
      }
      const path = yield* pdfEntryPathEffect(page.path).pipe(Effect.mapError(error => new PdfExportFailure({ message: error.message })));
      files.push({ path, bytes: new Uint8Array(yield* attempt(() => response.arrayBuffer())) });
    }
    progress("Preparing download…");
    for (const { name, bytes, type } of yield* packFiles(files, format)) {
      created.push({ name, url: URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type })) });
    }
    for (const file of created) {
      const link = document.createElement("a"); link.href = file.url; link.download = file.name;
      document.body.append(link); link.click(); link.remove();
    }
    const missingFonts = Array.from(print.missingFonts);
    const status = `${files.length} ${files.length === 1 ? "page" : "pages"} exported.${missingFonts.length
      ? ` These fonts could not be embedded, so their text uses a fallback font: ${missingFonts.join(", ")}.`
      : ""}`;
    return { downloads: created, status };
  }).pipe(
    Effect.scoped,
    // The run hands its URLs to the dialog only on success.
    Effect.onExit(exit => (Exit.isSuccess(exit) ? Effect.void : Effect.sync(() => revokeDownloadUrls(created.map(file => file.url))))),
  );
};

/** The steps of one export. Interrupting the Stream interrupts the run, which then reports nothing more. */
export const exportSteps = (pages: ReadonlyArray<ExportPage>, format: ExportFormat): Stream.Stream<ExportStep> =>
  Stream.callback<ExportStep>(queue =>
    runExport(pages, format, text => Queue.offerUnsafe(queue, { _tag: "Progress", text })).pipe(
      Effect.match({
        onSuccess: ({ downloads, status }): ExportStep => ({ _tag: "Succeeded", downloads, status }),
        onFailure: ({ message }): ExportStep => ({ _tag: "Failed", message }),
      }),
      Effect.flatMap(step => Effect.sync(() => Queue.offerUnsafe(queue, step))),
      Effect.andThen(Queue.end(queue)),
    ));

/** Revokes download URLs the dialog no longer shows. */
export function revokeDownloadUrls(urls: ReadonlyArray<string>): void {
  urls.forEach(url => URL.revokeObjectURL(url));
}
