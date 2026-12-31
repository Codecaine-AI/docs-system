// The browser check of the canvas embed (index.ts) in Chromium: the lazy
// LazyCanvasViewer child renders canvas's Effect UI viewer (bare and inert
// inline, interactive in the viewer, where a wheel zooms and a drag pans), the RunCanvasViewer
// mount opens and closes the full-screen viewer with the scroll lock, Escape
// and focus return, object clicks reach the parent while selectable, a
// text-measure backend switch keeps the view the user moved, and unmount
// leaves no connected listener, node or text-measure listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../../docs-viewer/src/effect-ui/testing/browser-check";

// The few layout rules the viewer needs without the app's Tailwind build.
const css = `${readFileSync(new URL("../../../../../../docs-viewer/src/styles/diagram.css", import.meta.url), "utf8")}
  ${readFileSync(new URL(import.meta.resolve("@codecaine-ai/design-system/tokens.css")), "utf8")}
  .h-8 { height: var(--ds-space-8); } .w-8 { width: var(--ds-space-8); }
  .fixed { position: fixed; } .inset-\\[var\\(--docs-viewer-inset\\,0\\)\\] { inset: 0; }
  .flex { display: flex; } .flex-col { flex-direction: column; } .flex-1 { flex: 1 1 0%; } .min-h-0 { min-height: 0; }
  .h-14 { height: 56px; } .relative { position: relative; } .absolute { position: absolute; } .inset-0 { inset: 0; }
  .bg-background { background: white; } .z-\\[100\\] { z-index: 100; }
  #root { width: 640px; }
`;

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts"), css });
}, 60_000);
afterAll(() => check?.close());

type Counts = { nodes: number; connected: number; textMeasure: number };
const leakFree = (counts: Counts & Record<string, unknown>) => ({ nodes: counts.nodes, connected: counts.connected, textMeasure: counts.textMeasure });

test("the inert preview opens the interactive viewer, which closes back to its trigger, and unmount leaves nothing", async () => {
  const { page, call } = check;
  // A first mount loads the canvas chunk: its module-level listeners are added once, at load.
  await call("mount", { id: "canvas-block", canvasId: "synthetic" });
  await eventually(() => page.locator('[data-mdx-block="Canvas"]').count(), (count) => count === 1, 10_000);
  await call("unmount");
  const base = leakFree(await call("counts"));
  await call("setBodyOverflow", "clip");
  await call("mount", { id: "canvas-block", canvasId: "synthetic", view: "input-context", title: "Interview inputs" });

  // The lazy viewer renders the bare static viewer inside the inert frame.
  const inline = page.locator('[inert] > [data-canvas-frame="true"] > [data-mdx-block="Canvas"]');
  await eventually(() => inline.count(), (count) => count === 1, 10_000);
  expect(await inline.getAttribute("data-canvas-viewer-interactive")).toBeNull();
  expect(await page.locator("[inert] [data-canvas-viewer-controls]").count()).toBe(0);
  expect(await page.getByRole("button", { name: /User brief/i }).count()).toBe(0);

  // The overlay opens the viewer: the interactive surface with its controls, and the page scroll locked.
  await page.getByRole("button", { name: "Open Interview inputs in full-screen viewer" }).click();
  const dialog = page.getByRole("dialog", { name: "Interview inputs canvas viewer" });
  await eventually(() => dialog.locator('[data-canvas-viewer-interactive="true"]').count(), (count) => count === 1, 10_000);
  expect(await dialog.locator("[data-canvas-viewer-controls]").count()).toBe(1);
  expect(await dialog.getByRole("button", { name: /User brief/i }).count()).toBe(1);
  expect(await call("bodyOverflow")).toBe("hidden");
  expect(await call("activeLabel")).toBe("Close canvas viewer");

  // Escape closes it through the motion, unlocks the scroll and returns focus to the overlay.
  await page.keyboard.press("Escape");
  await eventually(() => dialog.count(), (count) => count === 0);
  expect(await call("bodyOverflow")).toBe("clip");
  expect(await call("activeLabel")).toBe("Open Interview inputs in full-screen viewer");
  expect(await call("emitted")).toEqual(["ClosedViewer"]);

  // The corner button opens it too, and Close returns focus to that button.
  await page.getByRole("button", { name: "Open canvas viewer" }).click();
  await eventually(() => dialog.count(), (count) => count === 1);
  await dialog.getByRole("button", { name: "Close canvas viewer" }).click();
  await eventually(() => dialog.count(), (count) => count === 0);
  expect(await call("activeLabel")).toBe("Open canvas viewer for Interview inputs");

  // Unmount while open: the scroll unlocks and both viewers unmount.
  await page.getByRole("button", { name: "Open canvas viewer" }).click();
  await eventually(() => dialog.locator('[data-canvas-viewer-interactive="true"]').count(), (count) => count === 1, 10_000);
  await call("unmount");
  expect(await call("bodyOverflow")).toBe("clip");
  await call("setBodyOverflow", "");
  expect(leakFree(await call("counts"))).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

const worldTransform = () =>
  check.page.evaluate(() => document.querySelector<HTMLElement>('[role="dialog"] .interactive-canvas-world-layer')?.style.transform ?? "");
const scaleOf = (transform: string) => Number(/scale\(([^)]+)\)/.exec(transform)?.[1] ?? Number.NaN);

test("in the full-screen viewer a wheel zooms toward the cursor and a drag pans, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = leakFree(await call("counts"));
  await call("mount", { id: "canvas-block", canvasId: "synthetic", title: "Interview inputs" });
  await page.getByRole("button", { name: "Open Interview inputs in full-screen viewer" }).click();
  const dialog = page.getByRole("dialog", { name: "Interview inputs canvas viewer" });
  await eventually(() => dialog.locator('[data-canvas-viewer-interactive="true"]').count(), (count) => count === 1, 10_000);
  const fitted = await eventually(worldTransform, (transform) => transform.includes("scale"));
  const box = (await dialog.locator(".interactive-canvas-shell").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // wheelZoom: a plain wheel zooms in.
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -100);
  const zoomed = await eventually(worldTransform, (transform) => transform !== fitted);
  expect(scaleOf(zoomed)).toBeGreaterThan(scaleOf(fitted));

  // A plain drag pans at the same zoom.
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 3 });
  await page.mouse.up();
  const panned = await eventually(worldTransform, (transform) => transform !== zoomed);
  expect(scaleOf(panned)).toBe(scaleOf(zoomed));

  await call("unmount");
  await call("setBodyOverflow", "");
  expect(leakFree(await call("counts"))).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

test("a text-measure backend switch keeps the view the user moved in the viewer", async () => {
  const { page, call } = check;
  await call("mount", { id: "canvas-block", canvasId: "synthetic", title: "Interview inputs" });
  await page.getByRole("button", { name: "Open Interview inputs in full-screen viewer" }).click();
  const dialog = page.getByRole("dialog", { name: "Interview inputs canvas viewer" });
  const zoomLevel = dialog.getByRole("button", { name: /^Zoom level/ });
  await eventually(() => zoomLevel.count(), (count) => count === 1, 10_000);
  const fitted = await zoomLevel.getAttribute("aria-label");
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  const moved = await eventually(() => zoomLevel.getAttribute("aria-label"), (label) => label !== fitted);
  await call("switchBackend");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await zoomLevel.getAttribute("aria-label")).toBe(moved);
  await call("unmount");
  expect(check.errors).toEqual([]);
}, 60_000);

test("a selectable embed keeps the inline viewer live and reports object clicks", async () => {
  const { page, call } = check;
  const base = leakFree(await call("counts"));
  await call("mount", { id: "canvas-block", canvasId: "synthetic", selectable: true });
  expect(await page.locator("[inert]").count()).toBe(0);
  const brief = page.locator("[data-canvas-frame]").getByRole("button", { name: /User brief/i });
  await eventually(() => brief.count(), (count) => count === 1, 10_000);
  await brief.click();
  await eventually(() => call<Array<string>>("emitted"), (events) => events.length === 1);
  expect(await call("emitted")).toEqual(["SelectedObject:user-brief"]);
  expect(await page.getByRole("dialog").count()).toBe(0);
  const expand = page.getByRole("button", { name: "Open canvas viewer for Synthetic Interview Flow" });
  const frame = (await page.locator("[data-canvas-frame]").boundingBox())!;
  expect((await expand.boundingBox())!.x).toBeGreaterThanOrEqual(frame.x + frame.width);
  await page.locator("[data-canvas-frame]").hover();
  await expand.click();
  await eventually(() => page.getByRole("dialog").count(), (count) => count === 1);
  await page.keyboard.press("Escape");
  await eventually(() => page.getByRole("dialog").count(), (count) => count === 0);
  expect(await call("activeLabel")).toBe("Open canvas viewer for Synthetic Interview Flow");
  await brief.click();
  await eventually(() => call<Array<string>>("emitted"), (events) => events.length === 3);
  expect(await call("emitted")).toEqual(["SelectedObject:user-brief", "ClosedViewer", "SelectedObject:user-brief"]);

  // A new reference mounts a fresh board.
  await call("setProps", { id: "canvas-block", canvasId: "missing-board" });
  await eventually(() => page.getByRole("link", { name: "Open Canvas Studio" }).count(), (count) => count === 1);
  await call("unmount");
  expect(leakFree(await call("counts"))).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);
