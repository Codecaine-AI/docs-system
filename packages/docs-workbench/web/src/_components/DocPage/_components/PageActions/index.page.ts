// The page of index.browser.test.ts: a probe page that puts its page actions
// in a topbar slot outside its own tree, as DocPage does with App's slot. The
// probe names its slot by id: an element prop that changes to another element
// is compared field by field by the runtime, which a live DOM node defeats.
import type { Renderer } from "@effect/ui";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { listenerCounts } from "../../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { PageActionsPortal, PageActionsProps } from "./index";

const ProbeProps = Schema.Struct({ slot: Schema.String, actions: PageActionsProps });
type ProbeProps = typeof ProbeProps.Type;

const ProbeMessage = UiSchema.TaggedEnum({ RequestedUndo: {}, RequestedMode: { mode: Schema.String } });

const PageActionsProbe = Html.component({
  name: "PageActionsProbe",
  props: ProbeProps,
  model: Schema.Array(Schema.String),
  message: ProbeMessage,
}).make({
  init: () => [],
  update: {
    RequestedUndo: ($) => [...$.model, "undo"],
    RequestedMode: ($, { mode }) => [...$.model, `mode:${mode}`],
  },
  view: (h, events) =>
    h.div.attr("data-events", events.join(",")).children(
      PageActionsPortal(h, {
        target: document.getElementById(h.props.slot)!,
        actions: h.props.actions,
        onEvent: (event) => (event._tag === "RequestedUndo" ? ProbeMessage.RequestedUndo() : ProbeMessage.RequestedMode({ mode: event.mode })),
      }),
    ),
});

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;
let root: Renderer.Root<unknown, unknown, ProbeProps> | undefined;
let props: ProbeProps | undefined;

const api = {
  mount: async (actions: PageActionsProps) => {
    props = { slot: "slot-a", actions };
    scope = Scope.makeUnsafe("sequential");
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(PageActionsProbe, props, container, { head: false }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, unknown, ProbeProps>;
  },
  setActions: (actions: Partial<PageActionsProps>) => {
    props = { ...props!, actions: { ...props!.actions, ...actions } };
    root?.setProps(props);
  },
  moveTo: (id: string) => {
    props = { ...props!, slot: id };
    root?.setProps(props);
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
