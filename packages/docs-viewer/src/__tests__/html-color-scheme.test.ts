// The HTML block's frame takes the page's color scheme from the host at first
// render, so a dark page loads the artifact once, and then follows the root's
// `.dark` class.
import { afterEach, expect, test } from "bun:test";
import { HtmlBlock } from "../components/rich-text/html";
import { mountComponent } from "../effect-ui/testing/mount";

let cleanup: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** Waits up to 1 s for `ready`: a loaded CI runner can need more than a few ticks for the theme observer. */
const until = async (ready: () => boolean) => {
  const end = Date.now() + 1_000;
  while (!ready() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
};

test("a dark page sets the frame's srcdoc once, dark, and a later theme toggle updates it", async () => {
  const root = document.documentElement;
  root.classList.add("dark");
  cleanup.push(() => root.classList.remove("dark"));

  // Every srcdoc the frame gets after it is in the document.
  const writes: Array<string | null> = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof HTMLIFrameElement) {
        writes.push(record.target.getAttribute("srcdoc"));
      }
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["srcdoc"] });
  cleanup.push(() => observer.disconnect());

  const mounted = await mountComponent(HtmlBlock, { html: "<p>Diagram</p>", title: "Diagram", colorScheme: "dark" });
  cleanup.push(mounted.unmount);
  await flush();

  const frame = mounted.container.querySelector("iframe")!;
  expect(frame.getAttribute("srcdoc")).toContain("color-scheme:dark");
  expect(writes).toEqual([]);

  root.classList.remove("dark");
  await until(() => writes.length > 0);
  await flush();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain("color-scheme:light");
  expect(mounted.container.querySelector("iframe")).toBe(frame);
});
