// The page of index.browser.test.ts: the annotate surface around a small doc,
// with its pinned target held by a probe page as DocPage holds it.
import type { Renderer } from "@effect/ui";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Exit, Schema, Scope } from "effect";
import { listenerCounts, timerCount } from "../../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { DocSelection } from "../../types";
import { AnnotateSurface } from "./index";

const DOC: DocDocument = {
  schemaVersion: 1,
  id: "doc",
  title: "Doc",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1", "p2", "p3"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Hello world" }], children: [] },
    p2: { id: "p2", type: "paragraph", props: {}, text: [{ insert: "Second block" }], children: [] },
    p3: { id: "p3", type: "paragraph", props: {}, text: [{ insert: "Staged block" }], children: [] },
  },
};

const ProbeMessage = UiSchema.TaggedEnum({
  RequestedSelection: { selection: DocSelection },
  RequestedClearSelection: {},
});

const SurfaceProbe = Html.component({
  name: "SurfaceProbe",
  props: Schema.Struct({}),
  model: Schema.Struct({ selection: Schema.NullOr(DocSelection) }),
  message: ProbeMessage,
}).make({
  init: () => ({ selection: null }),
  update: {
    RequestedSelection: ($, { selection }) => $.evolve({ selection }),
    RequestedClearSelection: ($) => $.evolve({ selection: null }),
  },
  view: (h, model) =>
    h.div.attr("data-selection", model.selection ? JSON.stringify(model.selection) : "").children(
      AnnotateSurface(h, {
        props: {
          doc: DOC,
          path: "guide",
          stagedBlockIds: new Set(["p3"]),
          selection: model.selection,
          resolveToken: "h1:0",
          className: "relative",
        },
        onEmit: {
          RequestedSelection: ({ selection }) => ProbeMessage.RequestedSelection({ selection }),
          RequestedClearSelection: () => ProbeMessage.RequestedClearSelection(),
        },
        slots: {
          children: [
            h.div.key("p1").attr("data-block-id", "p1").children(h.p.children("Hello world")),
            h.div.key("p2").attr("data-block-id", "p2").children(
              h.p.children("Second block"),
              h.textarea.attr("aria-label", "Note"),
            ),
            h.div.key("staged").attr("data-docs-staged-after", "A1").children(
              h.div.attr("data-block-id", "p3").children(h.p.children("Staged block")),
            ),
          ],
        },
      }),
    ),
});

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, unknown, unknown> | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(SurfaceProbe, {}, container, { head: false }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, unknown, unknown>;
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
    root = undefined;
  },
  /** Selects the first `length` characters of a block's text, as a Cmd+drag leaves it, and releases with `meta`. */
  releaseRange: (blockId: string, length: number, meta: boolean) => {
    const block = document.querySelector(`[data-block-id="${blockId}"] p`)!;
    const range = document.createRange();
    range.setStart(block.firstChild!, 0);
    range.setEnd(block.firstChild!, length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    block.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, metaKey: meta, button: 0 }));
    return selection.isCollapsed;
  },
  blockBox: (blockId: string) => {
    const surface = document.querySelector<HTMLElement>("[data-annotation-targeting]")!.getBoundingClientRect();
    const block = document.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`)!.getBoundingClientRect();
    return { top: block.top - surface.top, left: block.left - surface.left, width: block.width, height: block.height };
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts(), timers: timerCount() }),
  isMounted: () => root !== undefined,
};
(globalThis as unknown as { __t: typeof api }).__t = api;
