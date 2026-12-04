import { join } from "node:path";
import type { Resvg as ResvgClass } from "@resvg/resvg-js";
import { readChartSpec, type ChartSpec, type DocDocument, type Issue } from "@codecaine-ai/docs-model";
import { isChartEmpty, renderChartSvg, svgToString, type SvgNode } from "@codecaine-ai/docs-model/chart-render";
import { renderDocumentToSvg } from "@codecaine-ai/canvas/render";
import { renderSequenceSvgString, type SequenceDocument } from "@codecaine-ai/sequence";
import type { RenderedImage } from "./component-lints";

export type { RenderedImage } from "./component-lints";

/** Default per-block render budget in milliseconds. Overruns fail open. */
export const DEFAULT_RENDER_BUDGET_MS = 2000;

/** The longest edge of a rendered diagram image. */
export const RENDER_IMAGE_MAX_EDGE = 1568;

/** The largest PNG a tool result carries (3 MB raw, ~4 MB base64). */
export const RENDER_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

export interface BlockRenderInput {
  blockId: string;
  blockType: string;
  doc?: DocDocument;
  sidecar?: unknown;
  issues?: readonly Issue[];
  /** Per-call render budget in milliseconds, passed down to cancellable renderers. */
  budgetMs?: number;
}

export type BlockRenderer = (input: BlockRenderInput) => Promise<RenderedImage | null>;

/**
 * Resolve CSS variables with fallbacks (innermost first) for headless SVG rasterization.
 */
export function resolveCssVariables(svg: string): string {
  let out = svg;
  for (let previous = ""; previous !== out; ) {
    previous = out;
    out = out.replace(/var\(--[\w-]+\s*,\s*([^()]*)\)/g, (_, fallback: string) => fallback.trim());
  }
  return out;
}

/** A whole attribute value that is a CSS variable with a fallback, such as `var(--docs-chart-ink, #64748b)`. */
const CSS_VARIABLE_VALUE = /^\s*var\(--[\w-]+\s*,[\s\S]*\)\s*$/;

/**
 * Resolve each paint attribute of the form var(--name, fallback) to its
 * fallback (nested var() fallbacks too) on the tree, before serialization.
 * Text nodes and the accessible-name attributes keep their author text.
 */
export function resolveSvgNodeVariables(node: SvgNode): SvgNode {
  const attrs: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(node.attrs)) {
    const authored = key.startsWith("aria-") || key.startsWith("data-");
    attrs[key] = !authored && typeof value === "string" && CSS_VARIABLE_VALUE.test(value) ? resolveCssVariables(value) : value;
  }
  return {
    tag: node.tag,
    attrs,
    children: node.children.map((child) => (typeof child === "string" ? child : resolveSvgNodeVariables(child))),
  };
}

let resvgPromise: Promise<typeof ResvgClass> | undefined;
function loadResvg(): Promise<typeof ResvgClass> {
  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const from = packageRoot ? join(packageRoot, "..", "docs-server", "src") : import.meta.dir;
  resvgPromise ??= import(Bun.resolveSync("@resvg/resvg-js", from)).then(
    (mod) => mod.Resvg as typeof ResvgClass,
  );
  return resvgPromise;
}

/** Rasterize an SVG string in-process using resvg. */
async function rasterizeSvgInProcess(
  resolved: string,
  maxEdge: number,
  maxBytes: number,
): Promise<RenderedImage> {
  const Resvg = await loadResvg();
  const resvgOptions = {
    font: { loadSystemFonts: true, defaultFontFamily: "Helvetica", sansSerifFamily: "Helvetica" },
  };
  const natural = new Resvg(resolved, resvgOptions);
  let zoom = Math.min(2, maxEdge / Math.max(natural.width, natural.height, 1));
  for (;;) {
    const rendered = new Resvg(resolved, {
      ...resvgOptions,
      fitTo: { mode: "zoom", value: zoom },
    }).render();
    const png = rendered.asPng();
    if (png.byteLength <= maxBytes || zoom < 0.1) {
      return {
        data: Buffer.from(png).toString("base64"),
        mimeType: "image/png",
        width: rendered.width,
        height: rendered.height,
      };
    }
    zoom /= 2;
  }
}

let workerRequestId = 0;

/**
 * Self-contained inline worker source so resvg rasterization stays cancellable
 * in both unbundled source trees and single-file Bun bundles (no sidecar worker file to ship).
 */
const RESVG_WORKER_SOURCE = `
let resvgPromise;
function loadResvg(resolveFrom) {
  resvgPromise ??= import(Bun.resolveSync("@resvg/resvg-js", resolveFrom)).then((m) => m.Resvg);
  return resvgPromise;
}
self.onmessage = async (event) => {
  const { id, svg, maxEdge, maxBytes, resolveFrom } = event.data;
  try {
    const Resvg = await loadResvg(resolveFrom);
    const resvgOptions = {
      font: { loadSystemFonts: true, defaultFontFamily: "Helvetica", sansSerifFamily: "Helvetica" },
    };
    const natural = new Resvg(svg, resvgOptions);
    let zoom = Math.min(2, maxEdge / Math.max(natural.width, natural.height, 1));
    for (;;) {
      const rendered = new Resvg(svg, {
        ...resvgOptions,
        fitTo: { mode: "zoom", value: zoom },
      }).render();
      const png = rendered.asPng();
      if (png.byteLength <= maxBytes || zoom < 0.1) {
        self.postMessage({
          id,
          ok: true,
          image: {
            data: Buffer.from(png).toString("base64"),
            mimeType: "image/png",
            width: rendered.width,
            height: rendered.height,
          },
        });
        return;
      }
      zoom /= 2;
    }
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
`;

/**
 * Rasterize an SVG string to a bounded PNG using resvg inside a cancellable inline Blob Worker
 * when a budget is supplied, so CPU-bound rasterization can be terminated on budget overrun
 * in both source and single-file bundled runtimes.
 */
export async function rasterizeSvgToPng(
  svg: string,
  options: {
    maxEdge?: number;
    maxBytes?: number;
    budgetMs?: number;
    /** false: the caller resolved its CSS variables already, so the whole-string resolver must not touch its text. */
    resolveVariables?: boolean;
  } = {},
): Promise<RenderedImage> {
  const maxEdge = options.maxEdge ?? RENDER_IMAGE_MAX_EDGE;
  const maxBytes = options.maxBytes ?? RENDER_IMAGE_MAX_BYTES;
  const resolved = options.resolveVariables === false ? svg : resolveCssVariables(svg);
  const budgetMs = options.budgetMs;

  if (budgetMs === undefined || typeof Worker === "undefined" || typeof Blob === "undefined") {
    return rasterizeSvgInProcess(resolved, maxEdge, maxBytes);
  }

  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const resolveFrom = packageRoot ? join(packageRoot, "..", "docs-server", "src") : import.meta.dir;
  const id = ++workerRequestId;
  const blobUrl = URL.createObjectURL(new Blob([RESVG_WORKER_SOURCE], { type: "application/javascript" }));
  return new Promise<RenderedImage>((resolvePromise, rejectPromise) => {
    let settled = false;
    let worker: Worker;
    try {
      worker = new Worker(blobUrl);
    } catch {
      URL.revokeObjectURL(blobUrl);
      void rasterizeSvgInProcess(resolved, maxEdge, maxBytes).then(resolvePromise, rejectPromise);
      return;
    }
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { worker.terminate(); } catch { /* ignore */ }
      URL.revokeObjectURL(blobUrl);
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => rejectPromise(new Error(`render budget exceeded (${budgetMs}ms)`)));
    }, budgetMs);
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; image?: RenderedImage; error?: string }>) => {
      if (event.data.id !== id) return;
      if (event.data.ok && event.data.image) {
        finish(() => resolvePromise(event.data.image!));
      } else {
        finish(() => rejectPromise(new Error(event.data.error ?? "resvg worker failed")));
      }
    };
    worker.onerror = () => {
      // If a host cannot boot the worker (e.g. restricted runtime), fall back in-process;
      // RenderRegistry still enforces elapsed > budgetMs on return.
      finish(() => {
        void rasterizeSvgInProcess(resolved, maxEdge, maxBytes).then(resolvePromise, rejectPromise);
      });
    };
    worker.postMessage({ id, svg: resolved, maxEdge, maxBytes, resolveFrom });
  });
}

/** Render a Sequence document to PNG via resvg. */
export async function renderSequenceBlockPng(
  sequence: SequenceDocument,
  options: { budgetMs?: number } = {},
): Promise<RenderedImage> {
  return rasterizeSvgToPng(renderSequenceSvgString(sequence), options);
}

type CanvasDocumentInput = Parameters<typeof renderDocumentToSvg>[0];

/** Render a Canvas document to PNG via its static SVG renderer and resvg. */
export async function renderCanvasBlockPng(
  canvas: CanvasDocumentInput,
  options: { budgetMs?: number } = {},
): Promise<RenderedImage> {
  const { svg } = renderDocumentToSvg(canvas);
  return rasterizeSvgToPng(svg, options);
}

/** The page color a chart sits on. Heatmap value halos use the same token. */
const CHART_PAGE_FILL = "var(--docs-page, #fdfdfd)";

/**
 * The SVG markup resvg draws for a chart: the wide (720 unit) chart, sized in
 * pixels and laid on the page color, so the PNG shows the chart as a reader
 * sees it on a light page. Its paint variables resolve to their light values
 * on the tree, so chart text reaches resvg as the author wrote it.
 */
export function chartRasterSvg(spec: ChartSpec): string {
  const node = renderChartSvg(spec, { layout: "wide", legend: true });
  const [, , width, height] = String(node.attrs.viewBox).split(/\s+/).map(Number);
  const page: SvgNode = { tag: "rect", attrs: { x: 0, y: 0, width: width!, height: height!, fill: CHART_PAGE_FILL }, children: [] };
  return svgToString(resolveSvgNodeVariables({ ...node, attrs: { ...node.attrs, width: width!, height: height! }, children: [page, ...node.children] }));
}

/** Render a chart spec to PNG via the pure chart SVG renderer and resvg. CSS variables resolve to their light values. */
export async function renderChartBlockPng(
  spec: ChartSpec,
  options: { budgetMs?: number } = {},
): Promise<RenderedImage> {
  return rasterizeSvgToPng(chartRasterSvg(spec), { ...options, resolveVariables: false });
}

/**
 * Registry of block-type renderers with per-block timeout budgeting and fail-open semantics.
 * A renderer error or budget overrun logs the reason and returns null so writes still save.
 */
export class RenderRegistry {
  private readonly renderers = new Map<string, BlockRenderer>();

  register(blockType: string, renderer: BlockRenderer): this {
    this.renderers.set(blockType, renderer);
    return this;
  }

  has(blockType: string): boolean {
    return this.renderers.has(blockType);
  }

  async renderBlock(
    input: BlockRenderInput,
    options: { budgetMs?: number; logger?: (message: string) => void } = {},
  ): Promise<RenderedImage | null> {
    const renderer = this.renderers.get(input.blockType);
    if (!renderer) return null;
    const budgetMs = options.budgetMs ?? input.budgetMs ?? DEFAULT_RENDER_BUDGET_MS;
    const log = options.logger ?? ((msg: string) => console.error(msg));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = performance.now();
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`render budget exceeded (${budgetMs}ms)`)), budgetMs);
      });
      const result = await Promise.race([renderer({ ...input, budgetMs }), timeout]);
      const elapsed = performance.now() - started;
      if (elapsed > budgetMs) {
        log(`render-registry: skipped ${input.blockType} block ${input.blockId}: render budget exceeded (${budgetMs}ms, took ${Math.round(elapsed)}ms)`);
        return null;
      }
      return result;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      log(`render-registry: skipped ${input.blockType} block ${input.blockId}: ${reason}`);
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async renderTouched(
    inputs: readonly BlockRenderInput[],
    options: { budgetMs?: number; logger?: (message: string) => void } = {},
  ): Promise<Array<{ blockId: string; image: RenderedImage }>> {
    const out: Array<{ blockId: string; image: RenderedImage }> = [];
    for (const input of inputs) {
      const image = await this.renderBlock(input, options);
      if (image) out.push({ blockId: input.blockId, image });
    }
    return out;
  }
}

/** Create a RenderRegistry pre-populated with the built-in Sequence, Canvas and Chart resvg renderers. */
export function createDefaultRenderRegistry(): RenderRegistry {
  const registry = new RenderRegistry();
  registry.register("sequence", async (input) => {
    if (!input.sidecar) return null;
    return renderSequenceBlockPng(input.sidecar as SequenceDocument, { budgetMs: input.budgetMs });
  });
  registry.register("canvas", async (input) => {
    if (!input.sidecar) return null;
    return renderCanvasBlockPng(input.sidecar as CanvasDocumentInput, { budgetMs: input.budgetMs });
  });
  // A chart keeps its spec in block props. An invalid or empty spec draws nothing: the write reports its issues.
  registry.register("chart", async (input) => {
    const block = input.doc?.blocks[input.blockId];
    if (block?.type !== "chart") return null;
    const read = readChartSpec(block.props);
    if (!read.ok || isChartEmpty(read.spec)) return null;
    return renderChartBlockPng(read.spec, { budgetMs: input.budgetMs });
  });
  return registry;
}
