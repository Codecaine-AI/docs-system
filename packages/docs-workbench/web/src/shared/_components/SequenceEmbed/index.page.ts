// The page of index.browser.test.ts: the sequence embed mounted with
// BrowserHost inside a stand-in editor that counts the presses reaching it,
// and its React mount entry (index.react.tsx) in a React root, as
// docs-publish mounts it.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { loginFlow, type SequenceDocument } from "@codecaine-ai/sequence";
import { Effect, Exit, Scope } from "effect";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { connectedListeners, listenerCounts } from "../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { StandaloneSequenceEmbed, StandaloneSequenceEmbedEvents, type StandaloneSequenceEmbedProps } from "./index";
import { StandaloneSequenceEmbed as StandaloneSequenceEmbedEntry } from "./index.react";

const editor = document.getElementById("editor")!;
const container = document.getElementById("root")!;
let editorPresses = 0;
editor.addEventListener("mousedown", () => void editorPresses++);
editor.addEventListener("click", () => void editorPresses++);

let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, never, StandaloneSequenceEmbedProps> | undefined;
let reactRoot: Root | undefined;
let reactHost: HTMLElement | undefined;
const emitted: Array<string> = [];
const textMeasureRegistry = () =>
  (globalThis as unknown as Record<symbol, { listeners: Set<() => void> } | undefined>)[Symbol.for("@codecaine-ai/text-measure/registry@1")];

const api = {
  mount: async (props: Omit<StandaloneSequenceEmbedProps, "initialDocument"> & { readonly sample?: boolean }) => {
    emitted.length = 0;
    editorPresses = 0;
    scope = Scope.makeUnsafe("sequential");
    const { sample, ...rest } = props;
    const initialDocument: SequenceDocument | undefined = sample ? loginFlow : undefined;
    root = await Effect.runPromise(
      BrowserHost.mountEffect(StandaloneSequenceEmbed, { ...rest, initialDocument }, container, {
        head: false,
        onEmit: (event: StandaloneSequenceEmbedEvents) => void emitted.push(event._tag),
      }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, StandaloneSequenceEmbedProps>;
  },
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
      reactRoot!.render(createElement(StandaloneSequenceEmbedEntry, {
        id: "published",
        initialDocument: loginFlow,
        initiallyOpen: true,
        expansionSource: source,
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
  editorPresses: () => editorPresses,
  bodyOverflow: () => document.body.style.overflow,
  activeLabel: () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id ?? null,
  transform: () => document.querySelector<HTMLElement>(".docs-sequence-expanded")?.style.transform ?? null,
  counts: () => ({
    nodes: document.getElementsByTagName("*").length,
    connected: listenerCounts().connected,
    textMeasure: textMeasureRegistry()?.listeners.size ?? 0,
  }),
  connectedListeners: () => connectedListeners(),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
