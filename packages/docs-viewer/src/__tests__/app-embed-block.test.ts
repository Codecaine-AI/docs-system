import { afterEach, describe, expect, it } from "bun:test";
import { validateDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { checkStateProps } from "../../../docs-model/src/components/validate";
import { AppEmbedBlock, type AppEmbedBlockProps } from "../components/rich-text/AppEmbedDocsBlock";
import type { AppEmbedHost, AppEmbedRef } from "../components/rich-text/app-embed-host";
import { AppEmbedEditorNodeView } from "../components/rich-text/app-embed-editor-node-view";
import { descriptors } from "../components/rich-text/descriptors";
import { docToPM, pmToDoc } from "../editor/core/convert";
import type { DocEditorNodeViewContextValue } from "../editor/views/node-view-context";
import { mountComponent, mountView } from "../effect-ui/testing/mount";
import { makeDocBlockRenderer } from "../render/doc-block-view";

// The read renderer over the rich-text blocks: the same renderer DocBlockRenderer binds to the whole registry.
const DocBlockRenderer = makeDocBlockRenderer((type) => descriptors.find((descriptor) => descriptor.type === type) ?? null);

// The root happydom.ts preload never fetches an iframe's page.
let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

/** Waits for the renders, Subscriptions and mounts a step started. */
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** Mounts app embed blocks as a view, and returns the container and a re-render. */
async function renderBlocks(...blocks: Array<AppEmbedBlockProps>) {
  const mounted = await mountView((h) => blocks.map((props, index) => h.div.key(String(index)).children(AppEmbedBlock(h, props))));
  unmount = mounted.unmount;
  return {
    container: mounted.container,
    rerender: async (...next: Array<AppEmbedBlockProps>) => {
      await mounted.setProps({ view: (h) => next.map((props, index) => h.div.key(String(index)).children(AppEmbedBlock(h, props))) });
      await flush();
    },
  };
}

const buttonNamed = (container: HTMLElement, name: string | RegExp) =>
  [...container.querySelectorAll("button")].find((button) => {
    const label = button.getAttribute("aria-label") ?? button.textContent ?? "";
    return typeof name === "string" ? label === name : name.test(label);
  });
const linkNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("a")].find((link) => link.textContent?.trim() === name);
const click = async (element: HTMLElement | undefined) => {
  element!.click();
  await flush();
};

/** A host serving every app at `https://apps.test/<app>/<view>?<params>`, with a change channel per app. */
function fakeHost(options: { available?: (ref: AppEmbedRef) => boolean } = {}) {
  const resolved: AppEmbedRef[] = [];
  const listeners = new Map<string, Set<() => void>>();
  let version = 0;
  const host: AppEmbedHost = {
    resolve(ref) {
      resolved.push(ref);
      if (options.available && !options.available(ref)) return null;
      const query = [ref.params, version ? `v=${version}` : ""].filter(Boolean).join("&");
      return { src: `https://apps.test/${ref.app}/${ref.view ?? ""}${query ? `?${query}` : ""}` };
    },
    subscribe(ref, onChange) {
      const set = listeners.get(ref.app) ?? new Set();
      set.add(onChange);
      listeners.set(ref.app, set);
      return () => set.delete(onChange);
    },
  };
  return {
    host,
    resolved,
    listenerCount: (app: string) => listeners.get(app)?.size ?? 0,
    async change(app: string, bump = true) {
      if (bump) version += 1;
      for (const listener of [...(listeners.get(app) ?? [])]) listener();
      await flush();
    },
  };
}

const embed = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-docs-block-type="app-embed"][data-source-id="${id}"]`) as HTMLElement;

/**
 * Before Start: the layer over the body that holds the title and Start group.
 * happy-dom has no layout, so placement is read from the layer's utilities: a
 * column anchored at the body's top (not centred), one large section gap down,
 * centred across. Returns the group.
 */
function startGroupNearTop(block: HTMLElement): HTMLElement {
  const body = block.lastElementChild as HTMLElement;
  const layer = body.lastElementChild as HTMLElement;
  const classes = [...layer.classList];
  expect(classes).toEqual(expect.arrayContaining(["absolute", "inset-0", "flex-col", "justify-start", "items-center", "pt-[var(--ds-space-12)]"]));
  expect(classes).not.toContain("justify-center");
  const group = layer.firstElementChild as HTMLElement;
  expect([...group.children].map((child) => child.textContent)).toEqual(["Map", "Start"]);
  return group;
}

const hasBacking = (element: HTMLElement) => [...element.classList].some((name) => name.startsWith("bg-"));

/** The block's controls in tab order (document order; none sets a tabindex). */
const tabStops = (block: HTMLElement) =>
  [...block.querySelectorAll<HTMLElement>("a[href], button, iframe")].map(
    (element) => element.getAttribute("aria-label") ?? element.getAttribute("title") ?? element.textContent?.trim(),
  );

describe("app-embed state", () => {
  it("validates closed typed props and the 240 to 2000 height range", () => {
    expect(checkStateProps("app-embed", { app: "graph" })).toEqual([]);
    expect(checkStateProps("app-embed", {
      codebase: "ent_kb", app: "graph", view: "map", params: "q=1", title: "Map", height: 480, poster: "./assets/images/map.png",
    })).toEqual([]);
    for (const invalid of [{}, { app: "graph", height: 100 }, { app: "graph", height: 2400 }, { app: "graph", url: "http://127.0.0.1:5173" }, { app: "graph", title: 3 }]) {
      expect(checkStateProps("app-embed", invalid as Record<string, unknown>).length).toBeGreaterThan(0);
    }
  });

  it("validates as a doc block and round-trips through the editor schema", () => {
    const raw = {
      schemaVersion: 1, id: "doc", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["app"] },
        app: { id: "app", type: "app-embed", props: { app: "graph", view: "map", height: 600 }, children: [] },
      },
    };
    const result = validateDocDocument(raw);
    expect(result.ok).toBe(true);
    const doc = (result as { ok: true; document: DocDocument }).document;
    expect(doc.blocks.app!.type).toBe("app-embed");
    expect(pmToDoc(docToPM(doc), doc, () => "new-id").blocks.app).toEqual(doc.blocks.app);
  });
});

describe("AppEmbedBlock", () => {
  it("shows the quiet unavailable state with the name alone when there is no host or resolve returns null", async () => {
    const { container, rerender } = await renderBlocks({ id: "a", app: "graph", view: "map", title: "Knowledge map" });
    const block = embed(container, "a");
    expect(block.getAttribute("data-app-embed-state")).toBe("unavailable");
    expect(block.textContent).toContain("App not available here");
    expect(block.textContent).toContain("Knowledge map");
    expect(block.textContent).not.toContain("graph · map");
    expect(container.querySelector("iframe")).toBeNull();
    expect(buttonNamed(container, /start/i)).toBeUndefined();

    const { host, resolved } = fakeHost({ available: () => false });
    await rerender({ id: "a", app: "graph", view: "map", title: "Knowledge map", host });
    // The host gets the reference without its empty parts, once for the render.
    expect(resolved).toEqual([{ app: "graph", view: "map" }]);
    expect(embed(container, "a").getAttribute("data-app-embed-state")).toBe("unavailable");
  });

  it("renders the unavailable state through DocBlockRenderer when the host provides no resolver", async () => {
    const doc: DocDocument = {
      schemaVersion: 1, id: "doc", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["app"] },
        app: { id: "app", type: "app-embed", props: { app: "graph", title: "Map" }, children: [] },
      },
    };
    const mounted = await mountComponent(DocBlockRenderer, { document: doc });
    unmount = mounted.unmount;
    expect(embed(mounted.container, "app").textContent).toContain("App not available here");
  });

  it("uses the app id as the name when the poster has no title", async () => {
    const { host } = fakeHost();
    const { container } = await renderBlocks({ id: "a", app: "graph", view: "map", host });
    expect(embed(container, "a").textContent).toBe("graphStart");
    await click(buttonNamed(container, "Start graph"));
    expect(container.querySelector("iframe")?.title).toBe("graph");
  });

  it("shows the poster with the title and one Start near its top, then mounts the sandboxed iframe with Stop and Open in new window", async () => {
    const { host } = fakeHost();
    const { container } = await renderBlocks(
      { id: "a", app: "graph", view: "map", params: "q=1", title: "Map", height: 300, poster: "/assets/map.png", host },
    );
    const poster = container.querySelector("img")!;
    expect(poster.getAttribute("src")).toBe("/assets/map.png");
    expect(container.querySelector("iframe")).toBeNull();
    // Start is the panel's only control before it runs, in a group layered over the poster on a readable card.
    expect(tabStops(embed(container, "a"))).toEqual(["Start Map"]);
    const group = startGroupNearTop(embed(container, "a"));
    expect(embed(container, "a").textContent).toBe("MapStart");
    expect(group.parentElement!.previousElementSibling).toBe(poster);
    expect(hasBacking(group)).toBe(true);

    await click(buttonNamed(container, "Start Map"));
    // Live: the head's Open and Stop come before the app's frame.
    expect(embed(container, "a").textContent).toBe("Open in new windowStop");
    expect(tabStops(embed(container, "a"))).toEqual(["Open in new window", "Stop", "Map"]);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("https://apps.test/graph/map?q=1");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock allow-downloads");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(frame.getAttribute("allow")).toBe("fullscreen; autoplay");
    expect(frame.getAttribute("loading")).toBe("lazy");
    expect(container.querySelector("img")).toBeNull();
    const open = linkNamed(container, "Open in new window")!;
    expect(open.getAttribute("href")).toBe("https://apps.test/graph/map?q=1");
    expect(open.getAttribute("target")).toBe("_blank");

    await click(buttonNamed(container, /stop/i));
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("keeps the full height without a poster but puts the title and Start near the top, and clamps the height", async () => {
    const { host } = fakeHost();
    const { container } = await renderBlocks({ id: "a", app: "graph", view: "map", title: "Map", height: 5000, host });
    expect(container.querySelector("img")).toBeNull();
    const body = embed(container, "a").lastElementChild as HTMLElement;
    expect(body.style.height).toBe("2000px");
    // The stack reads title and Start from the top of the body, not its middle or foot.
    const group = startGroupNearTop(embed(container, "a"));
    expect(group.contains(buttonNamed(container, "Start Map")!)).toBe(true);
    expect(hasBacking(group)).toBe(false);
    expect(tabStops(embed(container, "a"))).toEqual(["Start Map"]);
  });

  it("keeps one live embed per window: starting one stops the other", async () => {
    const { host, listenerCount } = fakeHost();
    const { container } = await renderBlocks(
      { id: "first", app: "graph", title: "First", host },
      { id: "second", app: "board", title: "Second", host },
    );
    await click(buttonNamed(container, "Start First"));
    expect(embed(container, "first").getAttribute("data-app-embed-state")).toBe("live");

    await click(buttonNamed(container, "Start Second"));
    expect(embed(container, "first").getAttribute("data-app-embed-state")).toBe("idle");
    expect(embed(container, "second").getAttribute("data-app-embed-state")).toBe("live");
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(listenerCount("graph")).toBe(0);
    expect(listenerCount("board")).toBe(1);

    // Restarting the first stops the second again.
    await click(buttonNamed(container, "Start First"));
    expect(embed(container, "second").getAttribute("data-app-embed-state")).toBe("idle");
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
  });

  it.each([
    ["without a host subscription", false],
    ["with a host subscription", true],
  ])("stops a running app when its authored reference changes %s", async (_label, subscribed) => {
    const fake = fakeHost();
    const host: AppEmbedHost = subscribed ? fake.host : { resolve: fake.host.resolve };
    const doc = (app: string, title: string): DocDocument => ({
      schemaVersion: 1,
      id: "doc",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["app"] },
        app: { id: "app", type: "app-embed", props: { app, title }, children: [] },
      },
    });
    const hostProps = { appEmbeds: host };
    const mounted = await mountComponent(DocBlockRenderer, { document: doc("graph", "Graph"), host: hostProps });
    unmount = mounted.unmount;
    const { container } = mounted;
    await click(buttonNamed(container, "Start Graph"));
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("https://apps.test/graph/");

    await mounted.setProps({ document: doc("graph", "Renamed Graph"), host: hostProps });
    await flush();
    expect(container.querySelector("iframe")).toBe(frame);
    expect(frame?.title).toBe("Renamed Graph");

    await mounted.setProps({ document: doc("board", "Board"), host: hostProps });
    await flush();
    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(linkNamed(container, "Open in new window")).toBeUndefined();
    expect(fake.listenerCount("graph")).toBe(0);

    await click(buttonNamed(container, "Start Board"));
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("https://apps.test/board/");
    expect(linkNamed(container, "Open in new window")!.getAttribute("href")).toBe("https://apps.test/board/");
    expect(fake.listenerCount("board")).toBe(subscribed ? 1 : 0);
  });

  it("reloads a live embed when the host reports a change and ignores changes while stopped", async () => {
    const fake = fakeHost();
    const { container } = await renderBlocks({ id: "a", app: "graph", view: "map", title: "Map", host: fake.host });
    // Stopped: nothing listens, so a change does nothing.
    expect(fake.listenerCount("graph")).toBe(0);
    await fake.change("graph");
    expect(container.querySelector("iframe")).toBeNull();

    await click(buttonNamed(container, "Start Map"));
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("https://apps.test/graph/map?v=1");
    expect(fake.listenerCount("graph")).toBe(1);

    // A change re-resolves and sets the same frame's src again.
    await fake.change("graph");
    expect(container.querySelector("iframe")).toBe(frame);
    expect(frame.getAttribute("src")).toBe("https://apps.test/graph/map?v=2");
    expect(linkNamed(container, "Open in new window")!.getAttribute("href")).toBe("https://apps.test/graph/map?v=2");

    // An unchanged URL is still set again, which reloads the frame.
    const writes: string[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(frame), "src")!;
    Object.defineProperty(frame, "src", {
      configurable: true,
      get: () => descriptor.get!.call(frame),
      set: (value: string) => { writes.push(value); descriptor.set!.call(frame, value); },
    });
    await fake.change("graph", false);
    expect(writes).toEqual(["https://apps.test/graph/map?v=2"]);

    await click(buttonNamed(container, /stop/i));
    expect(fake.listenerCount("graph")).toBe(0);
  });
});

describe("app-embed editor node view", () => {
  const mountNode = async (blockProps: Record<string, unknown>, context: DocEditorNodeViewContextValue = {}) => {
    const mounted = await mountComponent(AppEmbedEditorNodeView, {
      attrs: { blockId: "app", blockProps, blockText: null },
      node: "docAppEmbed",
      view: 0,
      editable: true,
      context,
    });
    unmount = mounted.unmount;
    return mounted.container;
  };

  it("reads the host's resolver and asset URLs from the editor node-view context", async () => {
    const { host } = fakeHost();
    const container = await mountNode(
      { app: "graph", title: "Map", poster: "./assets/images/map.png" },
      { appEmbeds: host, resolveAssetSrc: (src) => `/api/asset?path=${src}` },
    );
    expect(container.querySelector("img")!.getAttribute("src")).toBe("/api/asset?path=./assets/images/map.png");
    expect(container.querySelector("img[data-visual-surface]")).not.toBeNull();
    expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    await click(buttonNamed(container, "Start Map"));
    expect(container.querySelector("iframe")!.getAttribute("src")).toBe("https://apps.test/graph/");
    expect(container.querySelector("iframe[data-visual-surface]")).not.toBeNull();
    expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
  });

  it("shows the unavailable state when the editor host has no resolver", async () => {
    const container = await mountNode({ app: "graph", view: "map" });
    expect(embed(container, "app").textContent).toContain("App not available here");
    expect(container.querySelector("[data-visual-surface]")).toBeNull();
  });
});
