// The browser check of the grain overlay (index.ts) in Chromium: the
// DrawGrainFilter mount fills the filter with SVG-namespace primitives, keeps
// their numbers on the settings without rebuilding them, the layer goes and
// comes back with the grain switch, and unmount leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts") });
}, 60_000);
afterAll(() => check?.close());

type Primitive = { tag: string; svg: boolean; attrs: Record<string, string> };

test("the mount builds the filter, follows the settings, and unmount leaves nothing", async () => {
  const { call } = check;
  const base = await call("counts");
  await call("mount", { enabled: true, frequency: 0.8, contrast: 1, blendMode: "overlay" });
  const filter = await call<Array<Primitive>>("filter");
  expect(filter.map((primitive) => primitive.tag)).toEqual([
    "feTurbulence", "feColorMatrix", "feComponentTransfer", "feFuncR", "feFuncG", "feFuncB", "feFuncA",
  ]);
  expect(filter.every((primitive) => primitive.svg)).toBe(true);
  expect(filter[0]!.attrs).toEqual({ baseFrequency: "0.8", numOctaves: "2", seed: "7", stitchTiles: "stitch", type: "fractalNoise" });
  expect(filter[3]!.attrs).toEqual({ type: "linear", slope: "1", intercept: "0" });

  // New numbers patch the same primitives.
  await call("markTurbulence");
  await call("setGrain", { enabled: true, frequency: 1.2, contrast: 2, blendMode: "multiply" });
  const next = await eventually(() => call<Array<Primitive>>("filter"), (now) => now[0]!.attrs.baseFrequency === "1.2");
  expect(next[3]!.attrs).toEqual({ type: "linear", slope: "0.9", intercept: String(-0.5 * 0.45 + 0.55) });
  expect(await call("turbulenceMarked")).toBe(true);

  // Off removes the layer; on draws it again.
  await call("setGrain", { enabled: false });
  await eventually(() => call<number>("layers"), (count) => count === 0);
  await call("setGrain", { enabled: true, frequency: 0.5 }, true);
  await eventually(() => call<Array<Primitive>>("filter"), (now) => now[0]?.attrs.baseFrequency === "0.5");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
