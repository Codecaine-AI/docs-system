// The page of index.browser.test.ts: the grain overlay in Chromium, so its
// DrawGrainFilter mount builds the SVG filter primitives for real.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { listenerCounts } from "../../../../../docs-viewer/src/effect-ui/testing/probes";
import { DEFAULT_STYLE_RAIL_SETTINGS } from "../../shared/style-rail-settings";
import { StyleRailOverlay, type StyleRailOverlayProps } from "./index";

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, never, StyleRailOverlayProps> | undefined;

const props = (grain: Partial<StyleRailOverlayProps["settings"]["grain"]>, dark = false): StyleRailOverlayProps => ({
  settings: { ...DEFAULT_STYLE_RAIL_SETTINGS, grain: { ...DEFAULT_STYLE_RAIL_SETTINGS.grain, ...grain } },
  dark,
});

const api = {
  mount: async (grain: Partial<StyleRailOverlayProps["settings"]["grain"]>) => {
    scope = Scope.makeUnsafe("sequential");
    root = await Effect.runPromise(
      BrowserHost.mountEffect(StyleRailOverlay, props(grain), container, { head: false }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, StyleRailOverlayProps>;
  },
  setGrain: (grain: Partial<StyleRailOverlayProps["settings"]["grain"]>, dark = false) => root?.setProps(props(grain, dark)),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
    root = undefined;
  },
  /** The filter's primitives: tag, namespace and attributes. */
  filter: () =>
    Array.from(container.querySelectorAll("#docs-grain-filter *")).map((element) => ({
      tag: element.tagName,
      svg: element.namespaceURI === "http://www.w3.org/2000/svg",
      attrs: Object.fromEntries(Array.from(element.attributes).map((attr) => [attr.name, attr.value])),
    })),
  /** The turbulence element stays one node across setting changes. */
  markTurbulence: () => {
    (container.querySelector("feTurbulence") as unknown as { mark?: boolean }).mark = true;
  },
  turbulenceMarked: () => (container.querySelector("feTurbulence") as unknown as { mark?: boolean } | null)?.mark === true,
  layers: () => container.querySelectorAll(".docs-grain-layer").length,
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
