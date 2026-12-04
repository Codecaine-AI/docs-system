import { inflateSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model";
import { readChartSpec } from "@codecaine-ai/docs-model";
import { chartRasterSvg, createDefaultRenderRegistry } from "../render-registry";

/** A doc that holds one chart block with these props. */
function chartDoc(props: Record<string, unknown>): DocDocument {
  return { blocks: { c1: { id: "c1", type: "chart", props } } } as unknown as DocDocument;
}

const BAR_PROPS = {
  chartType: "bar",
  title: "Weekly saves",
  summary: "W3 peaked.",
  focal: "W3",
  data: { categories: ["W1", "W2", "W3", "W4"], series: [{ name: "Saves", values: [12, 18, 31, 22] }] },
};

/** Decodes an 8-bit RGBA, non-interlaced PNG (the shape resvg writes) to its pixel rows. */
function decodeRgbaPng(base64: string): { width: number; height: number; pixel: (x: number, y: number) => string; colors: Set<string> } {
  const bytes = Buffer.from(base64, "base64");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  expect([bytes[24], bytes[25], bytes[28]]).toEqual([8, 6, 0]);
  const idat: Buffer[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString("ascii", at + 4, at + 8) === "IDAT") idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= 4 ? out[y * stride + i - 4]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const c = i >= 4 && y > 0 ? out[(y - 1) * stride + i - 4]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predictor = [0, a, b, (a + b) >> 1, paeth][filter]!;
      out[y * stride + i] = (x + predictor) & 0xff;
    }
  }
  const pixel = (x: number, y: number) => {
    const at = y * stride + x * 4;
    return `#${[out[at]!, out[at + 1]!, out[at + 2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  };
  const colors = new Set<string>();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) colors.add(pixel(x, y));
  return { width, height, pixel, colors };
}

describe("chart renderer in the default render registry", () => {
  test("draws a chart block from its props to a PNG in the light theme colors", async () => {
    const image = await createDefaultRenderRegistry().renderBlock({ blockId: "c1", blockType: "chart", doc: chartDoc(BAR_PROPS) });

    expect(image?.mimeType).toBe("image/png");
    const png = decodeRgbaPng(image!.data);
    // The wide layout is 720 units, drawn at 2x.
    expect(png.width).toBe(1440);
    // The page color #fdfdfd fills the corner, and the focal bar W3 is the light accent #d9572b.
    expect(png.pixel(0, 0)).toBe("#fdfdfd");
    expect(png.colors.has("#d9572b")).toBe(true);
  });

  test("chart text that looks like a CSS variable reaches resvg as written, and the paint still resolves", async () => {
    const props = { ...BAR_PROPS, data: { categories: ["var(--a,red)", "var(--b,red)", "W3"], series: [{ name: "Saves", values: [12, 18, 31] }] } };
    const read = readChartSpec(props);
    if (!read.ok) throw new Error("the spec must parse");
    const svg = chartRasterSvg(read.spec);
    expect(svg.match(/>var\(--[ab],red\)</g)).toEqual([">var(--a,red)<", ">var(--b,red)<"]);
    expect(svg).not.toContain("var(--docs-");

    const render = (categories: string[]) =>
      createDefaultRenderRegistry().renderBlock({ blockId: "c1", blockType: "chart", doc: chartDoc({ ...props, data: { ...props.data, categories } }) });
    const asWritten = await render(["var(--a,red)", "var(--b,red)", "W3"]);
    const asFallback = await render(["red", "red", "W3"]);
    expect(asWritten!.data).not.toBe(asFallback!.data);
    expect(decodeRgbaPng(asWritten!.data).colors.has("#d9572b")).toBe(true);
  });

  test("a 2-series bar PNG carries its legend, so each series name reads next to its color", async () => {
    const grouped = (names: [string, string]) => ({
      ...BAR_PROPS,
      focal: "Production",
      data: { categories: ["W1", "W2", "W3"], series: [{ name: names[0], values: [3, 5, 7] }, { name: names[1], values: [4, 6, 5] }] },
    });
    const read = readChartSpec(grouped(["Canary", "Production"]));
    if (!read.ok) throw new Error("the spec must parse");
    expect(chartRasterSvg(read.spec).match(/>(Canary|Production)<\/text>/g)).toEqual([">Canary</text>", ">Production</text>"]);

    const render = (names: [string, string]) =>
      createDefaultRenderRegistry().renderBlock({ blockId: "c1", blockType: "chart", doc: chartDoc({ ...grouped(names), focal: names[1] }) });
    const [named, swapped] = await Promise.all([render(["Canary", "Production"]), render(["Production", "Canary"])]);
    expect(named!.data).not.toBe(swapped!.data);
  });

  test.each([
    ["an unknown chart type", { ...BAR_PROPS, chartType: "pie" }],
    ["a bar chart with no data", { chartType: "bar", title: "Weekly saves", summary: "W3 peaked." }],
    ["a bar chart with no categories", { ...BAR_PROPS, focal: undefined, data: { categories: [], series: [] } }],
  ])("returns no PNG for %s", async (_name, props) => {
    const logs: string[] = [];
    const image = await createDefaultRenderRegistry().renderBlock(
      { blockId: "c1", blockType: "chart", doc: chartDoc(props) },
      { logger: (message) => logs.push(message) },
    );
    expect(image).toBeNull();
    expect(logs).toEqual([]);
  });

  test("a chart render over its budget returns no PNG and logs the overrun instead of throwing", async () => {
    const logs: string[] = [];
    const image = await createDefaultRenderRegistry().renderBlock(
      { blockId: "c1", blockType: "chart", doc: chartDoc(BAR_PROPS) },
      { budgetMs: 1, logger: (message) => logs.push(message) },
    );
    expect(image).toBeNull();
    expect(logs).toEqual([expect.stringContaining("skipped chart block c1: render budget exceeded (1ms")]);
  });
});
