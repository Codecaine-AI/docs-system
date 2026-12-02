import { join } from "node:path";
import type { Resvg as ResvgClass } from "@resvg/resvg-js";
import type { DocDocument, Issue } from "@codecaine-ai/docs-model";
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

let resvgPromise: Promise<typeof ResvgClass> | undefined;
function loadResvg(): Promise<typeof ResvgClass> {
  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const from = packageRoot ? join(packageRoot, "..", "docs-server", "src") : import.meta.dir;
  resvgPromise ??= import(Bun.resolveSync("@resvg/resvg-js", from)).then(
    (mod) => mod.Resvg as typeof ResvgClass,
  );
  return resvgPromise;
}

/** Rasterize an SVG string to a bounded PNG using resvg. */
export async function rasterizeSvgToPng(
  svg: string,
  options: { maxEdge?: number; maxBytes?: number } = {},
): Promise<RenderedImage> {
  const maxEdge = options.maxEdge ?? RENDER_IMAGE_MAX_EDGE;
  const maxBytes = options.maxBytes ?? RENDER_IMAGE_MAX_BYTES;
  const Resvg = await loadResvg();
  const resolved = resolveCssVariables(svg);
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

/** Render a Sequence document to PNG via resvg. */
export async function renderSequenceBlockPng(sequence: SequenceDocument): Promise<RenderedImage> {
  return rasterizeSvgToPng(renderSequenceSvgString(sequence));
}

type CanvasDocumentInput = Parameters<typeof renderDocumentToSvg>[0];

/** Render a Canvas document to PNG via its static SVG renderer and resvg. */
export async function renderCanvasBlockPng(canvas: CanvasDocumentInput): Promise<RenderedImage> {
  const { svg } = renderDocumentToSvg(canvas);
  return rasterizeSvgToPng(svg);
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
    const budgetMs = options.budgetMs ?? DEFAULT_RENDER_BUDGET_MS;
    const log = options.logger ?? ((msg: string) => console.error(msg));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`render budget exceeded (${budgetMs}ms)`)), budgetMs);
      });
      return await Promise.race([renderer(input), timeout]);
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

/** Create a RenderRegistry pre-populated with the built-in Sequence and Canvas resvg renderers. */
export function createDefaultRenderRegistry(): RenderRegistry {
  const registry = new RenderRegistry();
  registry.register("sequence", async (input) => {
    if (!input.sidecar) return null;
    return renderSequenceBlockPng(input.sidecar as SequenceDocument);
  });
  registry.register("canvas", async (input) => {
    if (!input.sidecar) return null;
    return renderCanvasBlockPng(input.sidecar as CanvasDocumentInput);
  });
  return registry;
}
