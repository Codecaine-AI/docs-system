// The sequence embed in happy-dom. Mounts do not run here, so the dialog's
// show and motion, the scroll lock, closing (button and Escape), focus return,
// and the measured pan/zoom (fit, wheel, drag) are covered by
// shared/_components/SequenceEmbed/index.browser.test.ts.
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { within } from "@testing-library/dom";
import { layoutSequence, type SequenceDocument } from "@codecaine-ai/sequence";
import { activeBackend, useTableBackend } from "@codecaine-ai/text-measure";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { mountComponent, type Mounted } from "../../../../docs-viewer/src/effect-ui/testing/mount";
import {
  StandaloneSequenceEmbed,
  StandaloneSequenceEmbedEvents,
  type StandaloneSequenceEmbedProps,
} from "../shared/_components/SequenceEmbed";

let mounted: Mounted<StandaloneSequenceEmbedProps, StandaloneSequenceEmbedEvents> | undefined;
const mount = async (props: StandaloneSequenceEmbedProps) => {
  mounted = await mountComponent(StandaloneSequenceEmbed, props);
  return { ...mounted, view: within(document.body) };
};

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const SAMPLE_SEQUENCE = {
  version: 1,
  id: "flow",
  title: "Login flow",
  participants: [
    { id: "a", name: "user", kind: "participant" },
    { id: "b", name: "service", kind: "participant" },
  ],
  items: [
    { kind: "message", id: "m1", from: "a", to: "b", line: "sync", text: "sign in" },
  ],
  style: {},
} as unknown as SequenceDocument;

// Accented labels: the table backend has no kerning outside ASCII, so the
// table and HarfBuzz backends lay this diagram out at different widths.
const ACCENTED_SEQUENCE = {
  ...SAMPLE_SEQUENCE,
  participants: [
    { id: "a", name: "Ünïcödé façade résumé naïveté coöperation", kind: "participant" },
    { id: "b", name: "Ångström ölçüm sürüm", kind: "participant" },
  ],
  items: [{ kind: "message", id: "m1", from: "a", to: "b", line: "sync", text: "Résumé → façade: Œuvre naïve, «Tête-à-tête»" }],
} as unknown as SequenceDocument;

const switchBackend = (name: string) => (name === "harfbuzz" ? useHarfBuzz() : Promise.resolve(useTableBackend()));
/** Switches to the other measuring backend (the fonts arriving), runs `check` after the re-render, then restores the original. */
async function withBackendSwitch(settle: () => Promise<void>, check: () => void) {
  const original = activeBackend().name;
  try {
    await switchBackend(original === "harfbuzz" ? "table" : "harfbuzz");
    await settle();
    check();
  } finally {
    await switchBackend(original);
    await settle();
  }
}

const sidecar = (sequence: unknown) =>
  Response.json({
    sequence_path: "guide/assets/sequences/flow.sequence.json",
    sequence_document_path: "docs/guide/assets/sequences/flow.sequence.json",
    content_hash: "hash",
    sequence,
  });

const withFetch = async (respond: () => Response, run: (requested: Array<string>) => Promise<void>) => {
  const requested: Array<string> = [];
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign((input: RequestInfo | URL) => {
      requested.push(String(input));
      return Promise.resolve(respond());
    }, { preconnect: globalThis.fetch.preconnect }),
  );
  try {
    await run(requested);
  } finally {
    fetchMock.mockRestore();
  }
};

const settleLoad = async (settle: () => Promise<void>) => {
  for (let i = 0; i < 5; i++) await settle();
};

/** The dialog, which has no `open` attribute here: its show() runs in a mount. */
const dialogNamed = (name: string) => document.querySelector<HTMLDialogElement>(`dialog[aria-label="${name}"]`);

describe("StandaloneSequenceEmbed central Studio sequences", () => {
  it("renders a plain Open in Sequence Studio affordance (no iframe, no preview)", async () => {
    const { container, view } = await mount({ id: "sequence-block", sequenceId: "auth-handshake", title: "Auth handshake" });

    expect(view.getByText("Auth handshake")).toBeTruthy();
    const studioLink = view.getByRole("link", { name: "Open in Sequence Studio" }) as HTMLAnchorElement;
    expect(studioLink.href).toBe("http://localhost:3998/");
    expect(studioLink.target).toBe("_blank");
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    const card = container.querySelector('[data-docs-block-type="sequence"]');
    expect(card?.classList.contains("border-[color:var(--docs-sequence-border,var(--border))]")).toBe(true);
    expect(card?.getAttribute("data-sequence-id")).toBe("auth-handshake");
  });
});

describe("StandaloneSequenceEmbed sidecar src loading", () => {
  it("fetches the sidecar, validates it, and renders the read-only viewer with its zoom controls", () =>
    withFetch(() => sidecar(SAMPLE_SEQUENCE), async (requested) => {
      const { container, view, settle } = await mount({ id: "sequence-block", src: "guide/assets/sequences/flow.sequence.json" });
      await settleLoad(settle);

      expect(view.getByText("sign in")).toBeTruthy();
      expect(requested).toEqual(["api/sequence?src=guide%2Fassets%2Fsequences%2Fflow.sequence.json"]);
      const section = container.querySelector('[data-docs-block-type="sequence"]');
      expect(section?.getAttribute("data-source-id")).toBe("sequence-block");
      expect(section?.classList.contains("docs-sequence-preview")).toBe(true);
      expect(container.querySelector(".docs-sequence-preview-button > [data-visual-surface] > svg.sequence-diagram")).toBeTruthy();
      expect(container.querySelector(".docs-sequence-expand[aria-hidden] svg")).toBeTruthy();
      expect(section?.textContent).not.toContain("View larger");
      expect(section?.textContent).not.toContain("Login flow");
      expect(section?.textContent).toContain("user");
      expect(section?.textContent).toContain("service");

      view.getByRole("button", { name: "Open Login flow in full-screen viewer" }).click();
      await settle();
      const dialog = dialogNamed("Login flow sequence viewer");
      expect(dialog?.classList.contains("docs-sequence-dialog")).toBe(true);
      expect(dialog?.getAttribute("data-docs-viewer")).toBe("");
      // The viewer is the preview's next sibling.
      expect(dialog?.previousElementSibling).toBe(section);
      const controls = within(dialog!);
      const zoomLevel = () => controls.getByRole("status", { hidden: true, name: "Zoom level" }).textContent;
      expect(zoomLevel()).toBe("100%");
      controls.getByRole("button", { hidden: true, name: "Zoom in" }).click();
      await settle();
      expect(zoomLevel()).toBe("125%");
      controls.getByRole("button", { hidden: true, name: "Fit" }).click();
      await settle();
      expect(zoomLevel()).toBe("100%");
      expect(dialog?.querySelector(".docs-sequence-viewport > .docs-sequence-expanded[data-visual-surface] > svg.sequence-diagram")).toBeTruthy();
      expect(dialog?.querySelector(".seq-title")).toBeNull();
      expect(dialog?.querySelector("header")?.textContent).toContain("Login flow");
      expect(SAMPLE_SEQUENCE.title).toBe("Login flow");
    }));

  it("names a diagram without a usable title and never paints the source id", async () => {
    const { view, container } = await mount({
      id: "s", title: "  ", initialDocument: { ...SAMPLE_SEQUENCE, title: "", id: "internal-42" },
    });
    expect(view.getByRole("button", { name: "Open Sequence diagram in full-screen viewer" })).toBeTruthy();
    expect(container.textContent).not.toContain("internal-42");
  });

  it("surfaces schema validation failures instead of rendering", () =>
    withFetch(() => sidecar({ version: 1, id: "bad" }), async () => {
      const { view, settle } = await mount({ id: "sequence-block", src: "guide/assets/sequences/bad.sequence.json" });
      await settleLoad(settle);
      expect(view.getByText("Sequence failed to load")).toBeTruthy();
    }));
});

describe("StandaloneSequenceEmbed full-screen pan and zoom", () => {
  function parseTransform(element: Element) {
    const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec((element as HTMLElement).style.transform);
    if (!match) throw new Error(`unexpected transform: ${(element as HTMLElement).style.transform}`);
    return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
  }

  it("keeps a view the user moved when the fonts arriving re-size the diagram", async () => {
    const { view, settle } = await mount({ id: "sequence-block", initialDocument: ACCENTED_SEQUENCE });
    view.getByRole("button", { name: "Open Login flow in full-screen viewer" }).click();
    await settle();
    const viewport = document.querySelector<HTMLElement>(".docs-sequence-viewport")!;
    const layer = viewport.querySelector<HTMLElement>(".docs-sequence-expanded")!;
    within(dialogNamed("Login flow sequence viewer")!).getByRole("button", { hidden: true, name: "Zoom in" }).click();
    await settle();
    viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await settle();
    const moved = parseTransform(layer);
    expect(moved.zoom).toBeCloseTo(1.25, 6);
    expect(moved.x).toBeLessThan(0);
    const width = layer.style.width;
    await withBackendSwitch(settle, () => {
      expect(layer.style.width).not.toBe(width);
      expect(parseTransform(layer)).toEqual(moved);
      expect(document.querySelector("output[aria-label='Zoom level']")?.textContent).toBe("125%");
    });
  });
});

describe("StandaloneSequenceEmbed text measurement", () => {
  it("re-sizes the full-screen frame when the measuring backend switches (the fonts arriving)", async () => {
    const { view, settle } = await mount({ id: "sequence-block", initialDocument: ACCENTED_SEQUENCE });
    view.getByRole("button", { name: "Open Login flow in full-screen viewer" }).click();
    await settle();
    const frame = document.querySelector(".docs-sequence-expanded") as HTMLElement;
    const frameWidth = () => Number.parseFloat(frame.style.width);
    const before = frameWidth();
    expect(before).toBe(layoutSequence(ACCENTED_SEQUENCE).width);
    await withBackendSwitch(settle, () => {
      const relaid = layoutSequence(ACCENTED_SEQUENCE).width;
      expect(relaid).not.toBe(before);
      expect(frameWidth()).toBe(relaid);
    });
  });
});
