// The page of index.browser.test.ts: the Style rail in Chromium. The page is
// its host, as App is: it keeps the settings and the dark flag the rail
// requests and passes them back as props.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { listenerCounts } from "../../../../../docs-viewer/src/effect-ui/testing/probes";
import { projectStorageKey } from "../../data/project-storage";
import { DEFAULT_STYLE_RAIL_SETTINGS } from "../../shared/style-rail-settings";
import { StyleRailPanel, type StyleRailPanelEvents } from "./index";
import type { StyleRailPanelProps } from "./types";

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, never, StyleRailPanelProps> | undefined;
let props: StyleRailPanelProps = {
  settings: DEFAULT_STYLE_RAIL_SETTINGS,
  dark: false,
  themes: [{ id: "default", name: "Default", source: "builtin" }],
  activeThemeId: "default",
  canSaveStyleToRepo: true,
  codeTheme: { themes: [], activeId: null, busy: false, status: null },
  baselineVersion: 0,
};
/** The pane title at the first frame after the mount. */
let firstFrameTitle: string | null = null;

const onEmit = (event: StyleRailPanelEvents) => {
  if (event._tag === "RequestedSettings") props = { ...props, settings: event.settings };
  else if (event._tag === "RequestedDark") props = { ...props, dark: event.dark };
  else return;
  root?.setProps(props);
};

const fontSizeRow = () =>
  Array.from(container.querySelectorAll("label")).find((label) => label.textContent?.startsWith("Font size"))!;
/** What the rail shows for Font size: its value label, drawn from the host's props. */
const shown = () => fontSizeRow().querySelector(".text-ui-2xs")!.textContent;
const setValue = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const api = {
  mount: async (storedPane: string | null) => {
    window.localStorage.clear();
    if (storedPane !== null) window.localStorage.setItem(projectStorageKey("docs-style-rail-selected"), storedPane);
    props = { ...props, settings: DEFAULT_STYLE_RAIL_SETTINGS, dark: false };
    firstFrameTitle = null;
    requestAnimationFrame(() => {
      firstFrameTitle = container.querySelector("#style-rail-pane-title")?.textContent ?? null;
    });
    scope = Scope.makeUnsafe("sequential");
    root = await Effect.runPromise(
      BrowserHost.mountEffect(StyleRailPanel, props, container, { head: false, onEmit }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, StyleRailPanelProps>;
  },
  firstFrameTitle: () => firstFrameTitle,
  host: () => ({ fontSize: props.settings.typography.fontSize, dark: props.dark }),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
    root = undefined;
    window.localStorage.clear();
  },
  /**
   * `count` input events on the Font size slider, each a new value. Per event:
   * the time until the rail shows the value the host passed back (within the
   * task, before a frame), and whether the slider kept the value the user left.
   */
  drag: async (count: number) => {
    const times: Array<number> = [];
    let snapped = 0;
    for (let index = 0; index < count; index++) {
      const value = 12 + ((index * 0.5) % 16);
      const start = performance.now();
      setValue(fontSizeRow().querySelector("input")!, String(value));
      while (shown() !== `${value}px`) await Promise.resolve();
      times.push(performance.now() - start);
      if (fontSizeRow().querySelector("input")!.value !== String(value)) snapped++;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    times.sort((a, b) => a - b);
    return { snapped, median: times[Math.floor(count / 2)]!, p95: times[Math.floor(count * 0.95)]! };
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
