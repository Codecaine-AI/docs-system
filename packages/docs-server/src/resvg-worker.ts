import { join } from "node:path";
import type { Resvg as ResvgClass } from "@resvg/resvg-js";

declare const self: Worker;

let resvgPromise: Promise<typeof ResvgClass> | undefined;
function loadResvg(): Promise<typeof ResvgClass> {
  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const from = packageRoot ? join(packageRoot, "..", "docs-server", "src") : import.meta.dir;
  resvgPromise ??= import(Bun.resolveSync("@resvg/resvg-js", from)).then(
    (mod) => mod.Resvg as typeof ResvgClass,
  );
  return resvgPromise;
}

interface RasterRequest {
  id: number;
  svg: string;
  maxEdge: number;
  maxBytes: number;
}

self.onmessage = async (event: MessageEvent<RasterRequest>) => {
  const { id, svg, maxEdge, maxBytes } = event.data;
  try {
    const Resvg = await loadResvg();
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
