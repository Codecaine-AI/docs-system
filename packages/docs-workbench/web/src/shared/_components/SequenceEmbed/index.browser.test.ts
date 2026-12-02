// The browser check of the sequence embed (index.ts) in Chromium: the
// RunSequenceViewer mount shows the dialog, locks the page scroll and lets
// pan/zoom fit a measured viewport; the wheel zooms toward the cursor, a drag
// pans with the grabbing state, the keys pan; Close and Escape close it
// through the motion with focus back on the preview; IsolatePreviewPresses
// keeps preview presses from the editor around it; a text-measure switch
// keeps a moved view; the React mount entry (index.react.tsx) reports its
// close; and unmount leaves no node or listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  // The embed's own stylesheet: the dialog fills the window and the viewport takes the rest.
  const css = `${readFileSync(join(import.meta.dir, "styles.css"), "utf8")}\n.border-b { border-bottom: 1px solid #ddd; } .p-3 { padding: 12px; } .flex { display: flex; }`;
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts"), css, body: '<div id="editor"><div id="root"></div></div>' });
}, 60_000);
afterAll(() => check?.close());

const parseTransform = (value: string | null) => {
  const match = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(value ?? "");
  if (!match) throw new Error(`unexpected transform: ${value}`);
  return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
};

type Counts = { nodes: number; connected: number; textMeasure: number };

test("the viewer fits, zooms toward the wheel, pans, closes back to the preview, and leaves nothing", async () => {
  const { page, call } = check;
  const base = await call<Counts>("counts");
  await call("mount", { id: "sequence-block", sample: true, title: "Login flow" });
  const preview = page.getByRole("button", { name: "Open Login flow in full-screen viewer" });
  await eventually(() => preview.count(), (count) => count === 1);

  // A press on the preview does not reach the editor around it.
  await preview.click();
  expect(await call("editorPresses")).toBe(0);
  const dialog = page.locator("dialog.docs-sequence-dialog");
  await eventually(() => dialog.evaluate((element) => (element as HTMLDialogElement).open), (open) => open);
  expect(await dialog.getAttribute("aria-label")).toBe("Login flow sequence viewer");
  expect(await call("bodyOverflow")).toBe("hidden");

  // Opens fitted and centered in the measured viewport, once the open motion has ended.
  await dialog.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  const viewport = dialog.locator(".docs-sequence-viewport");
  const level = dialog.getByRole("status", { name: "Zoom level" });
  const box = (await viewport.boundingBox())!;
  expect(box.width).toBe(await viewport.evaluate((element) => element.clientWidth));
  const width = await dialog.locator(".docs-sequence-expanded").evaluate((element) => Number.parseFloat((element as HTMLElement).style.width));
  const fitted = parseTransform(await eventually(() => call<string | null>("transform"), (value) => parseTransform(value).zoom !== 1));
  expect(await level.textContent()).toBe("100%");
  expect(fitted.x * 2 + width * fitted.zoom).toBeCloseTo(box.width, 0);

  // One wheel notch zooms ~1.35x toward the cursor, which keeps its content point.
  const cursor = { x: 300, y: 200 };
  const under = { x: (cursor.x - fitted.x) / fitted.zoom, y: (cursor.y - fitted.y) / fitted.zoom };
  await page.mouse.move(box.x + cursor.x, box.y + cursor.y);
  await page.mouse.wheel(0, -100);
  await eventually(() => level.textContent(), (text) => text === "135%");
  const zoomed = parseTransform(await call("transform"));
  expect(zoomed.x + under.x * zoomed.zoom).toBeCloseTo(cursor.x, 1);
  expect(zoomed.y + under.y * zoomed.zoom).toBeCloseTo(cursor.y, 1);

  // Fit restores the framing.
  await dialog.getByRole("button", { name: "Fit" }).click();
  await eventually(() => level.textContent(), (text) => text === "100%");
  expect(parseTransform(await call("transform"))).toEqual(fitted);

  // A left-button drag pans and shows the grabbing state while dragging.
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 70, { steps: 4 });
  await eventually(() => viewport.getAttribute("data-panning"), (value) => value === "true");
  await page.mouse.up();
  await eventually(() => viewport.getAttribute("data-panning"), (value) => value === null);
  const panned = parseTransform(await call("transform"));
  expect(panned.x - fitted.x).toBeCloseTo(40, 0);
  expect(panned.y - fitted.y).toBeCloseTo(-30, 0);
  expect(panned.zoom).toBe(fitted.zoom);
  await viewport.focus();
  await page.keyboard.press("ArrowLeft");
  await eventually(() => call<string | null>("transform"), (value) => parseTransform(value).x > panned.x);

  // A text-measure switch (the fonts arriving) keeps the view the user moved.
  const moved = await call<string | null>("transform");
  await call("switchBackend");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await call("transform")).toBe(moved);

  // Close returns focus to the preview and unlocks the scroll.
  await dialog.getByRole("button", { name: "Close sequence viewer" }).click();
  await eventually(() => dialog.count(), (count) => count === 0);
  expect(await call("bodyOverflow")).toBe("");
  expect(await call("activeLabel")).toBe("Open Login flow in full-screen viewer");
  expect(await call("emitted")).toEqual(["ClosedViewer"]);

  // Non-modal, so it gets no cancel event: Escape closes it.
  await preview.click();
  await eventually(() => dialog.count(), (count) => count === 1);
  await page.keyboard.press("Escape");
  await eventually(() => dialog.count(), (count) => count === 0);
  expect(await call("emitted")).toEqual(["ClosedViewer", "ClosedViewer"]);

  // Unmount while open.
  await preview.click();
  await eventually(() => dialog.count(), (count) => count === 1);
  await call("unmount");
  expect(await call("bodyOverflow")).toBe("");
  expect(await call<Counts>("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

test("the React mount entry opens over a published preview and reports the close", async () => {
  const { page, call } = check;
  const base = await call<Counts>("counts");
  await call("mountEntry");
  const dialog = page.locator('dialog[aria-label="Sequence diagram sequence viewer"]');
  await eventually(() => dialog.evaluate((element) => (element as HTMLDialogElement).open), (open) => open);
  expect(await call("bodyOverflow")).toBe("hidden");
  await page.keyboard.press("Escape");
  await eventually(() => dialog.count(), (count) => count === 0);
  expect(await call("emitted")).toEqual(["onViewerClose"]);
  expect(await call("activeLabel")).toBe("published-preview");
  await call("unmountEntry");
  // React DOM adds its document listeners once, on its first root.
  const after = await call<Counts>("counts");
  expect({ nodes: after.nodes, textMeasure: after.textMeasure }).toEqual({ nodes: base.nodes, textMeasure: base.textMeasure });
  expect(check.errors).toEqual([]);
}, 60_000);
