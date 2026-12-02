// The page of index.browser.test.ts: the page content of a static page, whose
// frame carries the MarkChangedTargets mount, over a few blocks, one of them
// inside an editor's contenteditable.
import type { Renderer } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { listenerCounts } from "../../../../../../../docs-viewer/src/effect-ui/testing/probes";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { DocPageContent } from "./index";

const DOC: DocDocument = { schemaVersion: 1, id: "doc", title: "Doc", root: "root", blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } } };

const ProbeProps = Schema.Struct({ ids: Schema.Array(Schema.String), token: Schema.String, blocks: Schema.Array(Schema.String) });
type ProbeProps = typeof ProbeProps.Type;

const MarkProbe = Html.component({ name: "MarkProbe", props: ProbeProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(DocPageContent(h, {
      isLoading: false,
      path: "guide",
      title: "Guide",
      titleEpoch: 0,
      error: null,
      doc: DOC,
      mode: "edit",
      canvasEpoch: 0,
      labPanelVisible: false,
      labPanelWidth: 300,
      isStatic: true,
      sidePeekOpen: true,
      centered: false,
      highlightedIds: h.props.ids,
      markToken: h.props.token,
      backlinks: [],
      onCommitTitle: () => undefined as never,
      body: h.div.key("body").children(
        h.props.blocks.map((id) => h.div.key(id).attr("data-block-id", id).children(id)),
        h.div.key("canvas").attr("data-canvas-object-id", "node-1").children("node"),
        h.div.key("editor").attr("data-doc-editor", "true").children(h.div.attr("data-block-id", "in-editor").children("editor block")),
      ),
      labPanel: null,
    })),
});

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, unknown, ProbeProps> | undefined;

const api = {
  mount: async (props: ProbeProps) => {
    scope = Scope.makeUnsafe("sequential");
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(MarkProbe, props, container, { head: false }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, unknown, ProbeProps>;
  },
  setProps: (props: ProbeProps) => root?.setProps(props),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  marked: () => [...document.querySelectorAll("[data-docs-changed]")].map((element) =>
    element.getAttribute("data-block-id") ?? element.getAttribute("data-canvas-object-id")
  ),
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
