// The browser check of the Style rail (index.ts) in Chromium: the stored pane
// shows at the first frame, a mouse drag on a slider ends with the slider, its
// label and the host on the same value, each input renders the host's answer
// within its task and fast, an imported theme file reaches the host, Export downloads the
// theme, and unmount leaves no node or listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts"), production: true });
}, 60_000);
afterAll(() => check?.close());

const fontSizeRow = () => check.page.locator("label", { hasText: "Font size" });

test("the stored pane shows at the first frame, and unmount leaves nothing", async () => {
  const base = await check.call("counts");
  await check.call("mount", "layout.sidebar");
  await eventually(() => check.call<string | null>("firstFrameTitle"), (title) => title !== null);
  expect(await check.call("firstFrameTitle")).toBe("Sidebar");
  await check.call("unmount");
  expect(await check.call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);

test("a mouse drag on a slider ends with the slider, its label and the host on one value", async () => {
  const { page } = check;
  await check.call("mount", "theme.typography");
  const slider = fontSizeRow().locator("input[type='range']");
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 20; step++) await page.mouse.move(box.x + (box.width * step) / 30, box.y + box.height / 2);
  await page.mouse.up();
  const value = await slider.inputValue();
  expect(Number(value)).toBeGreaterThan(12);
  await hasText(fontSizeRow().locator(".text-ui-2xs"), `${value}px`);
  expect(await check.call<{ fontSize: number }>("host")).toMatchObject({ fontSize: Number(value) });
  expect(await fontSizeRow().locator(".style-rail-row-override-dot").getAttribute("data-overridden")).toBe("true");
  await check.call("unmount");
  expect(check.errors).toEqual([]);
}, 30_000);

test("each slider input renders within its task, keeps its value, and stays fast", async () => {
  await check.call("mount", "theme.typography");
  await check.call("drag", 50);
  const result = await check.call<{ snapped: number; median: number; p95: number }>("drag", 300);
  console.log(`slider input to host render: median ${result.median.toFixed(2)} ms, p95 ${result.p95.toFixed(2)} ms`);
  expect(result.snapped).toBe(0);
  // main (React) measured 0.9 to 1.0 ms median on this page's shape.
  expect(result.median).toBeLessThan(4);
  await check.call("unmount");
  expect(check.errors).toEqual([]);
}, 60_000);

test("an imported theme file reaches the host, and Export downloads the theme", async () => {
  const { page } = check;
  await check.call("mount", null);
  await page.locator("input[type='file']").setInputFiles({
    name: "theme.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ dark: true, settings: { typography: { fontSize: 20 } } })),
  });
  await eventually(() => check.call<{ fontSize: number; dark: boolean }>("host"), (host) => host.dark && host.fontSize === 20);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export theme" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("docs-theme.json");
  await check.call("unmount");
  expect(check.errors).toEqual([]);
}, 30_000);
