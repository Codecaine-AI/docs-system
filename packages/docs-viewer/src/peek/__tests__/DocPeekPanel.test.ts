import { afterEach, describe, expect, it } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { collapseLegacyOverviewPath, type SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import { DocsBackend, type DocsClient } from "../../client";
import { mountComponent, type Mounted } from "../../effect-ui/testing/mount";
import { DocPeekPanel, type DocPeekEmbeds, type DocPeekPanelEvents, type DocPeekPanelProps } from "../DocPeekPanel";
import {
  DOC_PEEK_CLOSE_EVENT,
  DOC_REFERENCE_NAVIGATE_EVENT,
  type DocBundle,
  type DocReferenceNavigateDetail,
} from "../peek-state";

/**
 * Side-peek behavior end to end (panel + Commands + reducer) against a stub
 * DocsClient: a peek-intent navigation event opens the drawer with the
 * target's rendered content, Escape closes it, navigate intent bypasses the
 * panel entirely (RequestedNavigate), a second peek replaces the content, and
 * a client without `getDocBundle` downgrades peeks to full navigation.
 */

let mounted: Mounted<DocPeekPanelProps, DocPeekPanelEvents> | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const refA: SpectreRef = { kind: "doc", path: "guides/a", label: "Doc A" };
const refB: SpectreRef = { kind: "doc", path: "guides/b", label: "Doc B" };

function makeDoc(id: string, title: string, body: string): DocDocument {
  return {
    schemaVersion: 1,
    id,
    title,
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
      p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: body }], children: [] },
    },
  };
}

const BUNDLES: Record<string, DocDocument> = {
  "guides/a": makeDoc("doc-a", "Doc A", "Hello from A"),
  "guides/b": makeDoc("doc-b", "Doc B", "Hello from B"),
};

function stubClient(): DocsClient {
  return {
    getDocsTree: async () => ({ tree: [] }),
    getDocBundle: async (_projectId, path) => {
      const doc = BUNDLES[path];
      return doc ? { doc, documentPath: `${path}/doc.json` } : null;
    },
  };
}

// Renders and Commands settle on macrotasks: give the load's promise chain a few turns.
async function settle() {
  for (let turn = 0; turn < 4; turn++) await mounted!.settle();
}

async function dispatchNavigateEvent(detail: DocReferenceNavigateDetail) {
  document.dispatchEvent(new CustomEvent(DOC_REFERENCE_NAVIGATE_EVENT, { detail }));
  await settle();
}

async function closeEvent() {
  document.dispatchEvent(new CustomEvent(DOC_PEEK_CLOSE_EVENT));
  await settle();
}

async function pressEscape() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle();
}

async function click(label: string) {
  const button = panel().querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!button) throw new Error(`no ${label} button`);
  button.click();
  await settle();
}

async function renderPanel(
  props: Partial<DocPeekPanelProps> = {},
  client: DocsClient | null = stubClient(),
) {
  mounted = await mountComponent(DocPeekPanel, { projectId: "proj-1", ...props }, { layer: DocsBackend.layer(client) });
  await settle();
}

const navigations = () =>
  mounted!.emitted.flatMap((event) => (event._tag === "RequestedNavigate" ? [event.ref] : []));
const visibility = () =>
  mounted!.emitted.flatMap((event) => (event._tag === "Opened" ? [true] : event._tag === "Closed" ? [false] : []));

function panel(): HTMLElement {
  const aside = document.querySelector("aside");
  if (!aside) throw new Error("panel <aside> not rendered");
  return aside as HTMLElement;
}

const hasText = (text: string) => (panel().textContent ?? "").includes(text);
const isOpen = () => panel().hasAttribute("data-doc-peek-panel");

describe("DocPeekPanel", () => {
  it("opens on a peek-intent event and renders the target doc read-only", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    expect(isOpen()).toBe(true);
    expect(panel().getAttribute("aria-hidden")).toBe("false");
    expect(hasText("Hello from A")).toBe(true);
    expect(navigations()).toEqual([]);
  });

  it("reports visibility changes to the host", async () => {
    await renderPanel();
    expect(visibility().at(-1)).toBe(false);

    await dispatchNavigateEvent({ ref: refA, intent: "peek" });
    expect(visibility().at(-1)).toBe(true);

    await click("Close preview");
    expect(visibility()).toEqual([false, true, false]);
  });

  it("renders the fixed page title above the doc content, matching the main surface", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    // Same furniture as DocPage: an h1 carrying the host-global
    // `docs-page-title` class, whose text is doc.json's title, not the folder name.
    const title = panel().querySelector("h1.docs-page-title");
    if (!title) throw new Error("page title not rendered");
    expect(title.textContent).toBe("Doc A");
    // Read-only in a preview: no rename affordance.
    expect(title.getAttribute("contenteditable")).toBeNull();

    // It sits in the same spacing column as the content, ABOVE it, wrapped in
    // its own LANE div (DocPage parity). The lane — not the h1 — is the
    // content's sibling in the spacing column.
    const typography = panel().querySelector(".docs-markdown");
    if (!typography) throw new Error("typography wrapper not rendered");
    const titleLane = title.parentElement;
    if (!titleLane) throw new Error("title lane not rendered");
    expect(titleLane.parentElement).toBe(typography.parentElement);
    // The cap is on the lane and the lane carries the doc's base font size,
    // because the measure is in `ch`.
    expect(titleLane.className).toContain("max-w-[var(--style-content-width,60ch)]");
    expect(titleLane.className).toContain("text-[length:var(--style-font-size,18px)]");
    expect(title.compareDocumentPosition(typography) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the close (X) button closes the peek", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });
    expect(hasText("Hello from A")).toBe(true);

    await click("Close preview");
    expect(isOpen()).toBe(false);
    expect(hasText("Hello from A")).toBe(false);
    expect(navigations()).toEqual([]);
  });

  it("closes on Escape", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });
    expect(hasText("Hello from A")).toBe(true);

    await pressEscape();
    expect(isOpen()).toBe(false);
    expect(hasText("Hello from A")).toBe(false);
  });

  it("forwards navigate intent to RequestedNavigate without opening", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "navigate" });

    expect(navigations()).toEqual([refA]);
    expect(isOpen()).toBe(false);
    expect(hasText("Hello from A")).toBe(false);
  });

  it("replaces the peeked content when a second doc ref is peeked", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });
    expect(hasText("Hello from A")).toBe(true);

    await dispatchNavigateEvent({ ref: refB, intent: "peek" });
    expect(hasText("Hello from B")).toBe(true);
    expect(hasText("Hello from A")).toBe(false);
  });

  it("closes and hands an unknown bundle path to RequestedNavigate, never a not-found preview", async () => {
    await renderPanel();
    const ghost: SpectreRef = { kind: "doc", path: "guides/missing", label: "Ghost" };
    await dispatchNavigateEvent({ ref: ghost, intent: "peek" });

    expect(navigations()).toEqual([ghost]);
    expect(isOpen()).toBe(false);
    expect(hasText("Doc not found.")).toBe(false);
  });

  it("'Open in full' hands the peeked ref to RequestedNavigate and closes", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    await click("Open in full");
    expect(navigations()).toEqual([refA]);
    expect(isOpen()).toBe(false);
  });

  it.each([
    ["canonicalizes bundle-relative asset srcs against the peeked path before the host resolver", "./assets/images/foo.png", "guides/img/assets/images/foo.png"],
    ["passes docs-root-relative asset srcs to the host resolver unchanged", "shared/assets/bar.png", "shared/assets/bar.png"],
  ])("%s", async (_title, src, resolved) => {
    // The workbench passes a PLAIN resolver with no bundle context; the
    // panel must hand it the docs-root-relative form, never raw `./assets/…`.
    const withImage = makeDoc("doc-img", "Doc Img", "Body");
    withImage.blocks.root!.children.push("img1");
    withImage.blocks.img1 = { id: "img1", type: "image", props: { src, alt: "Foo" }, children: [] };
    BUNDLES["guides/img"] = withImage;
    try {
      const calls: string[] = [];
      const hostResolve = (value: string) => {
        calls.push(value);
        return `api/asset?path=${value}`;
      };
      await renderPanel({ resolveAssetSrc: hostResolve });
      await dispatchNavigateEvent({ ref: { kind: "doc", path: "guides/img", label: "Doc Img" }, intent: "peek" });

      expect(calls).toContain(resolved);
      expect(calls).not.toContain("./assets/images/foo.png");
      expect(document.querySelector("img[alt='Foo']")?.getAttribute("src")).toBe(`api/asset?path=${resolved}`);
    } finally {
      delete BUNDLES["guides/img"];
    }
  });

  it("draws canvas and sequence blocks with the host's embeds, and the unavailable card without them", async () => {
    const withEmbeds = makeDoc("doc-cv", "Doc Cv", "Body");
    withEmbeds.blocks.root!.children.push("c1", "s1");
    withEmbeds.blocks.c1 = { id: "c1", type: "canvas", props: { src: "./assets/flow.canvas.json", title: "Flow" }, children: [] };
    withEmbeds.blocks.s1 = { id: "s1", type: "sequence", props: { src: "./assets/login.sequence.json", title: "Login" }, children: [] };
    BUNDLES["guides/cv"] = withEmbeds;
    const peekCv = () => dispatchNavigateEvent({ ref: { kind: "doc", path: "guides/cv", label: "Doc Cv" }, intent: "peek" });
    try {
      const embeds: DocPeekEmbeds = {
        renderCanvas: (h, embed) => h.div.attr("data-testid", "canvas-embed").children(embed.src ?? ""),
        renderSequence: (h, embed) => h.div.attr("data-testid", "sequence-embed").children(embed.src ?? ""),
      };
      await renderPanel({ embeds });
      await peekCv();
      expect(panel().querySelector("[data-testid='canvas-embed']")?.textContent).toContain("flow.canvas.json");
      expect(panel().querySelector("[data-testid='sequence-embed']")?.textContent).toContain("login.sequence.json");
      expect(panel().querySelector("[data-canvas-embed-unavailable]")).toBeNull();
      await mounted!.unmount();

      await renderPanel();
      await peekCv();
      expect(panel().querySelector("[data-canvas-embed-unavailable]")).not.toBeNull();
      expect(panel().querySelector("[data-sequence-embed-unavailable]")).not.toBeNull();
    } finally {
      delete BUNDLES["guides/cv"];
    }
  });

  it("downgrades peek intent to RequestedNavigate when the client lacks getDocBundle", async () => {
    await renderPanel({}, { getDocsTree: async () => ({ tree: [] }) });
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    expect(navigations()).toEqual([refA]);
    expect(isOpen()).toBe(false);
    // The panel never opened on the way.
    expect(visibility()).toEqual([false]);
  });
});

describe("DocPeekPanel host loading and Escape", () => {
  const crossRef: SpectreRef = { kind: "doc", path: "other-project/guides/c", label: "Doc C" };
  const docC = () => ({ doc: makeDoc("doc-c", "Doc C", "Hello from C") });

  it("peeks through loadPeek with the ref as sent, even with no DocsClient", async () => {
    const asked: SpectreRef[] = [];
    await renderPanel({ loadPeek: async (ref) => (asked.push(ref), docC()) }, null);
    await dispatchNavigateEvent({ ref: crossRef, intent: "peek" });

    expect(asked).toEqual([crossRef]);
    expect(hasText("Hello from C")).toBe(true);
    expect(navigations()).toEqual([]);
  });

  it("prefers loadPeek over the client's getDocBundle", async () => {
    await renderPanel({ loadPeek: async () => docC() });
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    expect(hasText("Hello from C")).toBe(true);
    expect(hasText("Hello from A")).toBe(false);
  });

  it("a rejected loadPeek closes the panel and navigates to the ref", async () => {
    await renderPanel({ loadPeek: async () => { throw new Error("offline"); } }, null);
    await dispatchNavigateEvent({ ref: crossRef, intent: "peek" });

    expect(navigations()).toEqual([crossRef]);
    expect(isOpen()).toBe(false);
    expect(hasText("offline")).toBe(false);
  });

  it("with hostOwnsEscape, Escape leaves the panel open and the close event closes it", async () => {
    await renderPanel({ hostOwnsEscape: true });
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    await pressEscape();
    expect(isOpen()).toBe(true);

    await closeEvent();
    expect(isOpen()).toBe(false);
    expect(hasText("Hello from A")).toBe(false);
  });

  it("the close event also closes a panel that owns Escape itself", async () => {
    await renderPanel();
    await dispatchNavigateEvent({ ref: refA, intent: "peek" });

    await closeEvent();
    expect(isOpen()).toBe(false);
  });

  const bundle = (title: string): DocBundle => ({
    doc: {
      schemaVersion: 1,
      id: "guide",
      title,
      root: "root",
      blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
    },
  });

  it.each<[string, DocBundle | Error | null]>([
    ["an old document", bundle("Old guide")],
    ["an invalid document", { doc: {} }],
    ["a missing document", null],
    ["an error", new Error("Read failed")],
  ])("uses the second click on the same chip when the first read returns %s", async (_label, reply) => {
    const first = Promise.withResolvers<DocBundle | null>();
    const second = Promise.withResolvers<DocBundle | null>();
    const reads = [first.promise, second.promise];
    await renderPanel({ projectId: "docs", loadPeek: () => reads.shift() ?? Promise.resolve(null) }, null);
    const chip = () =>
      document.dispatchEvent(new CustomEvent(DOC_REFERENCE_NAVIGATE_EVENT, {
        detail: { intent: "peek", ref: { kind: "doc", path: "guide" } },
      }));

    chip();
    await settle();
    // Deliver the first reply in the same turn as the second click.
    chip();
    if (reply instanceof Error) first.reject(reply);
    else first.resolve(reply);
    await settle();
    second.resolve(bundle("Fresh guide"));
    await settle();

    expect({ title: panel().querySelector("h1")?.textContent ?? null, navigations: navigations() })
      .toEqual({ title: "Fresh guide", navigations: [] });
    expect(hasText("Loading preview…")).toBe(false);
  });
});

describe("collapseLegacyOverviewPath", () => {
  it("collapses repeated trailing overview segments and tolerates a trailing slash", () => {
    expect(collapseLegacyOverviewPath("10-guide/00-overview")).toBe("10-guide");
    expect(collapseLegacyOverviewPath("10-guide/00-overview/00-overview/")).toBe("10-guide");
  });

  it("leaves bare, mid-path, and differently-cased segments unchanged", () => {
    expect(collapseLegacyOverviewPath("00-overview")).toBe("00-overview");
    expect(collapseLegacyOverviewPath("00-overview/")).toBe("00-overview/");
    expect(collapseLegacyOverviewPath("a/00-overview/b")).toBe("a/00-overview/b");
    expect(collapseLegacyOverviewPath("a/00-Overview")).toBe("a/00-Overview");
  });
});
