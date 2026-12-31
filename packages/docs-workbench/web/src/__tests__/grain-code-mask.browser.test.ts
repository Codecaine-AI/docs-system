import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "grain-code-mask.page.ts"),
    css: `
      body { margin: 0; background: white }
      img { display: block; width: 40px; height: 20px }
      .docs-grain-layer { position: fixed; inset: 0; background: black; pointer-events: none; z-index: 100 }
    `,
  });
}, 60_000);
afterEach(async () => {
  await check.call("unmount");
  expect(check.errors).toEqual([]);
});
afterAll(() => check?.close(), 30_000);
const holes = () => check.call<number[][]>("holes");

test("draws the union over code, marked surfaces and document images, leaving captions and shell icons alone", async () => {
  await check.call("mount", `
    <img alt="">
    <div data-docs-content><figure style="margin:0"><img alt=""><figcaption style="height:20px">Caption</figcaption></figure></div>
    <div class="docs-markdown"><aside><p style="margin:0"><img alt=""></p></aside></div>
    <div data-code-surface style="width:80px;height:40px;position:relative">
      <div data-code-surface style="height:10px"></div>
      <div data-visual-surface style="position:absolute;left:40px;top:20px;width:80px;height:40px"></div>
    </div>
    <div data-visual-surface style="visibility:hidden;height:12px"></div>
  `);
  expect(await holes()).toEqual([[0, 20, 40, 20], [0, 60, 40, 20], [0, 80, 80, 40], [40, 100, 80, 40]]);
  // A solid test overlay lets us check the composite, including the overlap,
  // independently of how the browser serializes the mask.
  const shot = await check.page.screenshot({ clip: { x: 0, y: 0, width: 150, height: 150 } });
  const pixels = await check.page.evaluate(async (png) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    return [[10, 10], [10, 30], [10, 50], [10, 70], [20, 90], [60, 110], [100, 130], [20, 130]]
      .map(([x, y]) => ctx.getImageData(x!, y!, 1, 1).data[0]);
  }, shot.toString("base64"));
  expect(pixels).toEqual([0, 255, 0, 255, 255, 255, 255, 0]);
});

test("clips each axis independently and follows nested scrollports, borders and viewport resizing", async () => {
  const { page, call } = check;
  await call("mount", `
    <div style="position:absolute;left:40px;top:20px;width:80px;height:20px;overflow:clip visible;border:5px solid">
      <div style="position:absolute;left:10px;top:40px;width:30px;height:60px;overflow:visible clip">
        <div data-visual-surface style="position:absolute;left:-40px;top:-30px;width:200px;height:120px"></div>
      </div>
    </div>
    <div id="scroll" style="position:absolute;left:100px;top:160px;width:90px;height:50px;overflow:auto;border:4px solid">
      <div style="height:25px"></div><div data-code-surface style="width:70px;height:60px"></div><div style="height:80px"></div>
    </div>
  `);
  expect(await holes()).toEqual([[45, 65, 80, 60], [104, 189, 70, 25]]);
  await page.locator("#scroll").evaluate((node) => { node.scrollTop = 40; });
  expect(await holes()).toEqual([[45, 65, 80, 60], [104, 164, 70, 45]]);
  const size = page.viewportSize()!;
  try {
    await page.setViewportSize({ width: 155, height: 188 });
    expect(await holes()).toEqual([[45, 65, 80, 60], [104, 164, 51, 24]]);
  } finally {
    await page.setViewportSize(size);
  }
});

test("a fixed viewer escapes the page scroller, clips panned content and hides the preview under its header", async () => {
  const { page, call } = check;
  await call("mount", `
    <div style="width:40px;height:40px;overflow:hidden">
      <div data-visual-surface style="width:40px;height:40px"></div>
      <div data-docs-viewer style="position:fixed;inset:0;transform-origin:top left">
        <header>Title</header>
        <div style="position:absolute;left:100px;top:90px;width:110px;height:80px;overflow:hidden;border:5px solid">
          <img alt="" style="position:absolute;left:-50px;top:-90px;width:250px;height:180px">
        </div>
      </div>
    </div>
  `);
  expect(await holes()).toEqual([[105, 95, 110, 80]]);
  const viewer = page.locator("[data-docs-viewer]");
  // Like the real close motion, this runs through Element.animate with no
  // class/style mutations or CSS transition events. Seek during playback.
  await viewer.evaluate((node) => {
    node.addEventListener("click", () => requestAnimationFrame(() => node.animate(
      [{ transform: "scale(1)" }, { transform: "scale(.5)" }], { duration: 60_000, easing: "steps(2, end)" },
    )));
  });
  await viewer.click();
  await holes();
  await viewer.evaluate((node) => { node.getAnimations()[0]!.currentTime = 35_000; });
  expect(await holes()).toEqual([[78.75, 71.25, 82.5, 60]]);
  await viewer.evaluate((node) => node.getAnimations()[0]!.cancel());
  expect(await holes()).toEqual([[105, 95, 110, 80]]);
  await viewer.evaluate((node) => node.remove());
  expect(await holes()).toEqual([[0, 0, 40, 40]]);
});

test("remeasures on load, layout movement and marker changes, and clears stale masks on replacement or removal", async () => {
  const { page, call } = check;
  await call("mount", `
    <div style="height:400px">
      <img id="lead" alt="" style="width:60px;height:auto">
      <div id="drawing" style="width:100px;height:50px;background:red"></div>
    </div>
  `);
  expect(await holes()).toEqual([]);
  const drawing = page.locator("#drawing");
  await drawing.evaluate((node) => node.setAttribute("data-visual-surface", ""));
  expect(await holes()).toEqual([[0, 0, 100, 50]]);
  // The lead image is outside document content. Its intrinsic size moves the
  // drawing without resizing the drawing or its fixed-height ancestors.
  await page.locator("#lead").evaluate(async (node: HTMLImageElement) => {
    node.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"/>';
    await node.decode();
  });
  expect(await holes()).toEqual([[0, 30, 100, 50]]);
  // A CSSOM-only shift, with no DOM attribute change or load event.
  await page.evaluate(() => document.styleSheets[0]!.insertRule("#lead { margin-bottom: 20px }"));
  await eventually(holes, (now) => now[0]?.[1] === 50);
  await page.evaluate(() => document.styleSheets[0]!.insertRule("#drawing { width: 80px !important }"));
  await eventually(holes, (now) => now[0]?.[2] === 80);
  await drawing.evaluate((node) => node.removeAttribute("data-visual-surface"));
  expect(await holes()).toEqual([]);
  await drawing.evaluate((node) => node.setAttribute("data-code-surface", ""));
  expect(await holes()).toEqual([[0, 50, 80, 50]]);
  await page.locator(".docs-grain-layer").evaluate((node) => {
    const layer = document.createElement("div");
    layer.className = "docs-grain-layer";
    node.replaceWith(layer);
  });
  expect(await holes()).toEqual([[0, 50, 80, 50]]);
  await drawing.evaluate((node) => node.remove());
  expect(await holes()).toEqual([]);
  expect(await page.locator(".docs-grain-layer").evaluate((node) => node.getAttribute("style"))).toBe("");
});

test("tracks CSS transitions, stops when idle and releases the mask and listeners on teardown", async () => {
  const { page, call } = check;
  const base = await call("listenerCounts");
  await call("mount", `
    <style>
      @keyframes idle { from { background: white } to { background: black } }
      #motion { transition: transform 60s steps(2, end); animation: idle 1s infinite }
    </style>
    <div id="motion"><div data-visual-surface style="width:42px;height:30px"></div></div>
  `);
  expect(await holes()).toEqual([[0, 0, 42, 30]]);
  const target = page.locator("#motion");
  await target.evaluate((node) => { node.style.transform = "translateX(100px)"; });
  await holes();
  await target.evaluate((node) => { node.getAnimations().find((a) => a instanceof CSSTransition)!.currentTime = 35_000; });
  expect(await holes()).toEqual([[50, 0, 42, 30]]);
  await target.evaluate((node) => node.getAnimations().find((a) => a instanceof CSSTransition)!.finish());
  expect(await holes()).toEqual([[100, 0, 42, 30]]);
  const reads = await page.locator("[data-visual-surface]").evaluate(async (node) => {
    const rect = node.getBoundingClientRect.bind(node);
    let reads = 0;
    node.getBoundingClientRect = () => { reads++; return rect(); };
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    return reads;
  });
  expect(reads).toBe(0);
  await call("unmount");
  await target.evaluate((node) => { node.style.marginTop = "50px"; window.dispatchEvent(new Event("resize")); });
  expect(await holes()).toEqual([]);
  expect(await call("listenerCounts")).toEqual(base);
});
