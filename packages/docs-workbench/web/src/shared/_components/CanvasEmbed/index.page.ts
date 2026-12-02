// The page of index.browser.test.ts: the canvas embed mounted with BrowserHost,
// and its React mount entry (index.react.tsx) in a React root, as docs-publish
// mounts it.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { connectedListeners, listenerCounts, timerCount } from "../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { StandaloneCanvasEmbed, StandaloneCanvasEmbedEvents, type StandaloneCanvasEmbedProps } from "./index";
import { StandaloneCanvasEmbed as StandaloneCanvasEmbedEntry } from "./index.react";
import { syntheticInteractiveCanvas } from "./synthetic-canvas";

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, never, StandaloneCanvasEmbedProps> | undefined;
let reactRoot: Root | undefined;
let reactHost: HTMLElement | undefined;
const emitted: Array<string> = [];
const textMeasureRegistry = () =>
  (globalThis as unknown as Record<symbol, { listeners: Set<() => void> } | undefined>)[Symbol.for("@codecaine-ai/text-measure/registry@1")];
const textMeasureListeners = () => textMeasureRegistry()?.listeners.size ?? 0;

const api = {
  mount: async (props: StandaloneCanvasEmbedProps) => {
    emitted.length = 0;
    scope = Scope.makeUnsafe("sequential");
    root = await Effect.runPromise(
      BrowserHost.mountEffect(StandaloneCanvasEmbed, props, container, {
        head: false,
        onEmit: (event: StandaloneCanvasEmbedEvents) =>
          void emitted.push(event._tag === "SelectedObject" ? `SelectedObject:${event.objectId}` : event._tag),
      }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, StandaloneCanvasEmbedProps>;
  },
  setProps: (props: StandaloneCanvasEmbedProps) => root?.setProps(props),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
    root = undefined;
  },
  /** docs-publish's openDiagram: the React entry, open at once over a published preview. */
  mountEntry: () => {
    emitted.length = 0;
    const source = document.createElement("button");
    source.id = "published-preview";
    source.textContent = "published preview";
    reactHost = document.createElement("div");
    document.body.append(source, reactHost);
    reactRoot = createRoot(reactHost);
    flushSync(() =>
      reactRoot!.render(createElement(StandaloneCanvasEmbedEntry, {
        id: "published",
        initialDocument: syntheticInteractiveCanvas,
        initiallyOpen: true,
        expansionSource: source,
        title: "Published",
        onViewerClose: () => void emitted.push("onViewerClose"),
      }))
    );
  },
  unmountEntry: () => {
    reactRoot?.unmount();
    reactHost?.remove();
    document.getElementById("published-preview")?.remove();
    reactRoot = undefined;
  },
  /** What a text-measure backend switch tells its listeners, as when the bundled fonts arrive. */
  switchBackend: () => {
    for (const listener of [...(textMeasureRegistry()?.listeners ?? [])]) listener();
  },
  emitted: () => [...emitted],
  bodyOverflow: () => document.body.style.overflow,
  setBodyOverflow: (value: string) => void (document.body.style.overflow = value),
  activeLabel: () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id ?? null,
  counts: () => ({
    nodes: document.getElementsByTagName("*").length,
    connected: listenerCounts().connected,
    textMeasure: textMeasureListeners(),
    timers: timerCount(),
  }),
  connectedListeners: () => connectedListeners(),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
