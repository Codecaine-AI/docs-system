// The page of index.browser.test.ts: the canvas embed mounted with BrowserHost.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { connectedListeners, listenerCounts, timerCount } from "../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { StandaloneCanvasEmbed, StandaloneCanvasEmbedEvents, type StandaloneCanvasEmbedProps } from "./index";

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, never, StandaloneCanvasEmbedProps> | undefined;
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
