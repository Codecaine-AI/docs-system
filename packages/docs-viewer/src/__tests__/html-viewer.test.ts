import { afterEach, expect, test } from "bun:test";
import { HtmlBlock, RESTORE_WINDOW_MS, type HtmlBlockProps } from "../components/rich-text/html";
import { mountComponent } from "../effect-ui/testing/mount";

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

/** Waits for the renders, mounts and motion a step started. */
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

async function renderBlock(props: HtmlBlockProps) {
  const mounted = await mountComponent(HtmlBlock, props);
  unmount = mounted.unmount;
  await flush();
  const container = mounted.container;
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent) === name)!;
  const click = async (name: string) => {
    button(name).click();
    await flush();
  };
  return { container, button, click };
}

async function report(frame: HTMLIFrameElement, width: number, height: number, source: Window | null = frame.contentWindow) {
  window.dispatchEvent(new MessageEvent("message", { source, origin: "null", data: { type: "docs-html-size", width, height } }));
  await flush();
}

const resize = async () => {
  window.dispatchEvent(new Event("resize"));
  await flush();
};

test("a titleless HTML frame and its expanded dialog have accessible names", async () => {
  const { container, click } = await renderBlock({ html: "<p>Diagram</p>" });
  expect(container.querySelector("iframe")?.title).toBe("HTML content");
  expect(container.querySelector("iframe[data-visual-surface]")).not.toBeNull();
  await click("Expand HTML content");
  expect(container.querySelector("iframe[data-visual-surface]")).not.toBeNull();
  expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
  expect(container.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("HTML content");
});

test.each([
  ["<svg><title>Bus &amp; rail &#x2192; North</title></svg>", "Bus & rail → North"],
  ['<figure aria-label="Bus&nbsp; &#38; rail &quot;map&quot;"></figure>', 'Bus & rail "map"'],
  ["<canvas aria-label='Map &amp;lt; &#x110000; &#55296;'></canvas>", "Map &lt; � �"],
  ['<svg aria-label="&nbsp;"><title>River &lt;img src=x&gt;</title></svg>', "River <img src=x>"],
  ["<h1>&#x1f68c; &amp; &#128646;</h1>", "🚌 & 🚆"],
])("a drawing names its frame and dialog from text decoded once: %s", async (html, name) => {
  const { container, click } = await renderBlock({ html });
  expect(container.querySelector("iframe")?.title).toBe(name);
  expect(container.textContent).toBe("");
  await click("Expand HTML content");
  expect(container.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(name);
  expect(container.querySelector("img")).toBeNull();
});

test("only the owning sandbox can resize the HTML preview", async () => {
  const { container } = await renderBlock({ html: "<p>Diagram</p>", title: "Diagram" });
  const frame = container.querySelector("iframe")!;
  await report(frame, 1400, 1000, window);
  expect(frame.style.height).toBe("400px");
  await report(frame, 1400, 1000);
  expect(frame.style.height).toBe("1000px");
  await report(frame, Infinity, 500);
  await report(frame, 100, -1);
  await report(frame, 100, 100001);
  expect(frame.style.height).toBe("1000px");
  await report(frame, 1400, 80);
  expect(frame.style.height).toBe("80px");
});

test("expansion, zoom, and Escape reuse the iframe and restore focus", async () => {
  const { container, button, click } = await renderBlock({ html: "<button>Counter</button>", title: "Counter", allowScripts: true });
  const frame = container.querySelector("iframe")!;
  const source = frame.getAttribute("srcdoc");
  expect(frame.title).toBe("Counter");
  expect(container.textContent).toBe("Counter");
  expect(container.querySelector("[data-media-tile], [data-media-title]")).toBeNull();
  const expand = button("Expand HTML content");
  expand.focus();
  await click("Expand HTML content");
  const dialog = container.querySelector("dialog")!;
  expect(dialog.open).toBe(true);
  expect(dialog.hasAttribute("data-docs-viewer")).toBe(true);
  expect(dialog.getAttribute("role")).toBe("dialog");
  expect(document.body.style.overflow).toBe("hidden");
  await click("100%");
  expect(container.querySelector('output[aria-label="Zoom level"]')?.textContent).toBe("100%");
  expect(container.querySelector("iframe")).toBe(frame);
  expect(frame.getAttribute("srcdoc")).toBe(source);
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: "null", data: { type: "docs-html-escape" } }));
  await flush();
  expect(container.querySelector("dialog")!.open).toBe(false);
  expect(container.querySelector("dialog")!.hasAttribute("data-docs-viewer")).toBe(false);
  expect(container.querySelector("iframe")).toBe(frame);
  expect(document.activeElement).toBe(button("Expand HTML content"));
  expect(document.body.style.overflow).not.toBe("hidden");

  // Escape anywhere on the page closes it too, since the viewer is not modal.
  await click("Expand HTML content");
  expect(container.querySelector("dialog")!.open).toBe(true);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await flush();
  expect(container.querySelector("dialog")!.open).toBe(false);
});

test("tall HTML keeps its scale inline, scrolls inside the capped area, and keeps its scroll across Expand", async () => {
  const { container, click } = await renderBlock({ html: "<p>Tall</p>", title: "Tall" });
  // Only the slot has a simulated layout width. A transformed screen rectangle
  // cannot tell us how much room the iframe has before the slide scales.
  const slot = container.querySelector("dialog")!.parentElement!;
  let width = 800;
  Object.defineProperty(slot, "clientWidth", { configurable: true, get: () => width });
  try {
    await resize();
    const frame = container.querySelector("iframe")!;
    const area = container.querySelector<HTMLElement>("[data-docs-html-area]")!;
    await report(frame, 800, 3000);
    const cap = Math.min(600, window.innerHeight * 0.7);
    expect(frame.style.transform).toBe("scale(1)");
    expect(parseFloat(area.style.height)).toBeCloseTo(cap);
    expect(area.style.overflowY).toBe("auto");
    await report(frame, 800, 200);
    expect(area.style.height).toBe("200px");
    expect(area.style.overflowY).toBe("hidden");
    await report(frame, 800, 3000);
    area.scrollTop = 700;
    await click("Expand HTML content");
    area.scrollTop = 0;
    await click("Close HTML viewer");
    // Closing returns the inline area to where the reader had scrolled it.
    expect(area.scrollTop).toBe(700);
    // The body scroll unlock can change the column width: the resize clears
    // the measurement and the browser clamps scrollTop to 0. The remeasure
    // brings the position back.
    width = 780;
    await resize();
    area.scrollTop = 0;
    await report(frame, 780, 3000);
    expect(area.scrollTop).toBe(700);
    // A scroll the reader starts inline ends the restore.
    area.dispatchEvent(new Event("wheel"));
    await flush();
    area.scrollTop = 40;
    width = 800;
    await resize();
    await report(frame, 800, 3000);
    expect(area.scrollTop).toBe(40);
    // Once the close reflow settles, a scroll with no input on the area (a
    // wheel over the iframe, find in page) is kept on the next size message.
    area.scrollTop = 900;
    await click("Expand HTML content");
    await click("Close HTML viewer");
    expect(area.scrollTop).toBe(900);
    await Bun.sleep(RESTORE_WINDOW_MS + 50);
    area.scrollTop = 40;
    await report(frame, 800, 3100);
    expect(area.scrollTop).toBe(40);
  } finally {
    Reflect.deleteProperty(slot, "clientWidth");
  }
});
