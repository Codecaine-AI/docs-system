import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser, BrowserType } from "playwright";
import { Config, Data, Effect, Option } from "effect";

let busy = false;

/** Reading the request body failed. */
export class PdfRequestReadError extends Data.TaggedError("PdfRequestReadError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

/** Chromium could not render the page. `cause` holds the Playwright error. */
class PdfRenderError extends Data.TaggedError("PdfRenderError")<{ readonly cause: unknown }> {}

/** An embedded HTML block is taller than one PDF sheet. */
class EmbeddedHtmlTooTall extends Data.TaggedError("EmbeddedHtmlTooTall")<{ readonly message: string }> {}

const playwright = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new PdfRenderError({ cause }) });

const json = (detail: string, status: number) => Response.json({ detail }, { status });

/** The docs-mcp managed runtime sets this so Playwright resolves beside the bundled service. */
const packageRootConfig = Config.option(Config.String("CODECAINE_DOCS_PACKAGE_ROOT"));

type PrintRequest = { readonly html: string; readonly pageNumbers: boolean };

/** Reads a bounded stream rather than trusting Content-Length. A Response is a refusal. */
const readPrintRequest = Effect.fn("readPrintRequest")(function* (request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return json("Missing print document.", 400);
  const read = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) => new PdfRequestReadError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
    });
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = yield* read(() => reader.read());
    if (done) break;
    size += value.byteLength;
    if (size > 20 * 1024 * 1024) {
      yield* read(() => reader.cancel());
      return json("This page exceeds the 20 MB PDF export limit.", 413);
    }
    chunks.push(value);
  }
  const body = yield* Effect.try({
    try: () => JSON.parse(Buffer.concat(chunks).toString()) as { html?: unknown; pageNumbers?: unknown } | null,
    catch: (cause) => new PdfRequestReadError({ message: "Print data is not JSON.", cause }),
  }).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  const html = body?.html;
  if (typeof html !== "string" || !html.trim()) return json("Missing print document.", 400);
  const print: PrintRequest = { html, pageNumbers: body?.pageNumbers !== false };
  return print;
});

/** Launches Chromium for one print. The finalizer closes it. */
const launchBrowser = (chromium: BrowserType) =>
  Effect.acquireRelease(
    playwright(() => chromium.launch({ headless: true, timeout: 20000 })).pipe(
      Effect.catch(() => playwright(() => chromium.launch({ headless: true, channel: "chrome", timeout: 20000 }))),
    ),
    (browser: Browser) => playwright(() => browser.close()).pipe(Effect.ignore),
  );

const renderPdf = Effect.fn("renderPdf")(function* (print: PrintRequest) {
  // Resolve at runtime: Playwright's browser assets cannot be bundled into
  // the central service's single-file managed runtime.
  const packageRoot = yield* packageRootConfig.pipe(Effect.orElseSucceed(() => Option.none<string>()));
  const { chromium } = yield* Effect.try({
    try: () => {
      const runtimeRequire = createRequire(Option.match(packageRoot, {
        onNone: () => import.meta.url,
        onSome: (root) => join(root, "../docs-workbench/package.json"),
      }));
      return runtimeRequire("playwright") as { chromium: BrowserType };
    },
    catch: (cause) => new PdfRenderError({ cause }),
  });
  const browser = yield* launchBrowser(chromium);
  const context = yield* playwright(() => browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block", viewport: { width: 688, height: 994 } }));
  yield* playwright(() => context.route("**/*", route => route.abort()));
  const page = yield* playwright(() => context.newPage());
  yield* playwright(() => page.emulateMedia({ media: "print", colorScheme: "light", reducedMotion: "reduce" }));
  yield* playwright(() => page.setContent(print.html, { waitUntil: "load", timeout: 30000 }));
  // Expand native disclosures and ensure embedded static HTML is not cropped.
  for (const frame of page.frames()) {
    // Stays async: Playwright serializes this callback and runs it in the page.
    yield* playwright(() => frame.evaluate(async () => {
      document.querySelectorAll("details").forEach(el => { el.open = true; });
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, img => img.decode()));
    }));
    if (frame !== page.mainFrame()) {
      const height = yield* playwright(() => frame.evaluate(() => Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)));
      if (height > 970) {
        return yield* new EmbeddedHtmlTooTall({ message: "Embedded HTML exceeds one PDF sheet. Split that HTML block into smaller blocks before exporting." });
      }
      const element = yield* playwright(() => frame.frameElement());
      yield* playwright(() => element.evaluate((el, height) => { (el as HTMLElement).style.height = `${height + 8}px`; }, height));
    }
  }
  const pdf = yield* playwright(() => page.pdf({ format: "A4", printBackground: true, margin: { top: "16mm", bottom: "18mm", left: "14mm", right: "14mm" },
    displayHeaderFooter: print.pageNumbers, headerTemplate: "<span></span>",
    // Templates cannot use the page's embedded faces; name a sans stack so the footer is not Times.
    footerTemplate: '<div style="font-family:Inter,ui-sans-serif,system-ui,sans-serif;font-size:9px;color:#666;text-align:center;width:100%"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  }));
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
}, (effect) => Effect.scoped(effect));

/** A render that runs past 60 s is stopped and its browser closed. */
const printPdf = (print: PrintRequest) =>
  renderPdf(print).pipe(
    Effect.timeoutOrElse({ duration: "60 seconds", orElse: () => Effect.fail(new PdfRenderError({ cause: "timed out" })) }),
    Effect.catchTag("EmbeddedHtmlTooTall", (error) => Effect.succeed(json(error.message, 500))),
    Effect.catchTag("PdfRenderError", (error) => {
      const missing = /executable|browser.*not found|doesn't exist/i.test(String(error.cause));
      return Effect.succeed(json(missing
        ? "PDF printing needs Chromium. Run bunx playwright install chromium in packages/docs-workbench, then retry."
        : "PDF rendering failed. Check that the page's embedded content fits a printable page, then retry.", 500));
    }),
  );

/** Offline printing only: no author scripts, network, cookies, or local files. */
export const handlePdfExportEffect = Effect.fn("handlePdfExport")(function* (request: Request, allowedOrigins: string[] = []) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && !allowedOrigins.includes(origin)) {
    return json("PDF export requires a same-origin request.", 403);
  }
  if (busy) return json("Another PDF is being generated. Try again shortly.", 429);
  const print = yield* readPrintRequest(request);
  if (print instanceof Response) return print;
  if (busy) return json("Another PDF is being generated. Try again shortly.", 429);
  // One print at a time: the check and the claim run in one synchronous step.
  busy = true;
  return yield* printPdf(print).pipe(Effect.ensuring(Effect.sync(() => { busy = false; })));
});

/** Promise facade for the route: the route is the runner. */
export function handlePdfExport(request: Request, allowedOrigins: string[] = []): Promise<Response> {
  return Effect.runPromise(handlePdfExportEffect(request, allowedOrigins));
}
