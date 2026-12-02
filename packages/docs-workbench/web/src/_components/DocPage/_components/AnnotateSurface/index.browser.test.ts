// The browser check of the annotate surface's TrackAnnotateTargets mount in
// Chromium: hovering a block draws the ring and its label chip on the block's
// real box, a click pins the block (the selected ring replaces the hover
// ring), staged blocks and controls are not targetable, a Cmd release over a
// text selection pins a text range while a plain release pins nothing,
// Escape inside the surface drops the pin, and unmount leaves no listener,
// timer or node behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../../../../../../../docs-viewer/src/effect-ui/testing/browser-check";

const css = `.relative { position: relative; } #root { width: 640px; } p { margin: 12px 0; }`;

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts"), css });
}, 60_000);
afterAll(() => check?.close());

type Box = { top: number; left: number; width: number; height: number };
const ringBox = (selector: string) =>
  check.page.locator(selector).evaluate((ring: HTMLElement) => ({
    top: Number.parseFloat(ring.style.top),
    left: Number.parseFloat(ring.style.left),
    width: Number.parseFloat(ring.style.width),
    height: Number.parseFloat(ring.style.height),
  }));
// The ring sits 3px outside the target's box on every side.
const around = (box: Box): Box => ({ top: box.top - 3, left: box.left - 3, width: box.width + 6, height: box.height + 6 });
const selection = () => check.page.locator("[data-selection]").getAttribute("data-selection");

test("hover, click, range and Escape target the doc's blocks, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  await hasCount(page.locator('[data-block-id="p1"]'), 1);

  // Hover: the dotted ring wraps the block's real box, with the registry label and a text preview.
  await page.locator('[data-block-id="p1"] p').hover();
  await hasText(page.locator('[data-annotation-ui="hover-chip"]'), "Paragraph: Hello world");
  expect(await ringBox('[data-annotation-ui="hover-ring"]')).toEqual(around(await call<Box>("blockBox", "p1")));

  // Controls and staged regions are not targets.
  await page.getByLabel("Note").hover();
  await hasCount(page.locator('[data-annotation-ui="hover-ring"]'), 0);
  await page.locator('[data-block-id="p3"] p').hover();
  await page.waitForTimeout(50);
  expect(await page.locator('[data-annotation-ui="hover-ring"]').count()).toBe(0);
  await page.locator('[data-block-id="p3"] p').click();
  await page.waitForTimeout(50);
  expect(await selection()).toBe("");

  // Click pins the block: the selected ring draws and the hover ring stands down.
  await page.locator('[data-block-id="p1"] p').click();
  await eventually(selection, (value) => value === JSON.stringify({ kind: "block", blockId: "p1", label: "Paragraph: Hello world" }));
  await hasCount(page.locator('[data-annotation-ui="selected-ring"]'), 1);
  expect(await page.locator('[data-annotation-ui="hover-ring"]').count()).toBe(0);
  expect(await ringBox('[data-annotation-ui="selected-ring"]')).toEqual(around(await call<Box>("blockBox", "p1")));

  // Escape inside the surface drops the pin.
  await page.getByLabel("Note").focus();
  await page.keyboard.press("Escape");
  await eventually(selection, (value) => value === "");
  await hasCount(page.locator('[data-annotation-ui="selected-ring"]'), 0);

  // A plain release over a text selection pins nothing; a Cmd release pins the range and clears the selection.
  expect(await call("releaseRange", "p2", 6, false)).toBe(false);
  await page.waitForTimeout(50);
  expect(await selection()).toBe("");
  expect(await call("releaseRange", "p2", 6, true)).toBe(true);
  await eventually(selection, (value) => value === JSON.stringify({ kind: "text-range", blockId: "p2", start: 0, end: 6, quote: "Second" }));

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
