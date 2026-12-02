// The page of the shell's browser checks (AppShell, TopbarActions): the routed
// shell as App wires it — RouterShell with the docs tree, the topbar actions
// and an inspector — following the hash through ShellWindow.
import { Component, Subscription, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Effect, Exit, Schema, Scope, Stream } from "effect";
import { listenerCounts } from "../../../../../docs-viewer/src/effect-ui/testing/probes";
import { readHashPath, ShellWindow } from "../../_lib/hash-route";
import { RouterShell } from "../RouterShell";
import { TopbarActions } from "../TopbarActions";

const tree: DocsTreeNode[] = [
  { name: "guides", path: "guides", kind: "bundle", children: [{ name: "intro", path: "guides/intro", kind: "bundle" }] },
  { name: "reference", path: "reference", kind: "dir", children: [{ name: "auth", path: "reference/auth", kind: "bundle" }] },
];

const ProbeMessage = UiSchema.TaggedEnum({
  ChangedHash: { path: Schema.NullOr(Schema.String) },
  ClickedStyle: {},
  RequestedCloseInspector: {},
  ReportedSlot: {},
});

const StyleButton = Html.ref("StyleButton", "button");

const ShellProbe = Html.component({
  name: "ShellProbe",
  props: Schema.Struct({ initialPath: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({ path: Schema.NullOr(Schema.String), open: Schema.Boolean, slot: Schema.Boolean }),
  message: ProbeMessage,
}).make({
  init: ($) => ({ path: $.props.initialPath, open: false, slot: false }),
  update: {
    ChangedHash: ($, { path }) => $.evolve({ path }),
    ClickedStyle: ($) => $.evolve({ open: (open) => !open }),
    RequestedCloseInspector: ($) => $.evolve({ open: false }),
    ReportedSlot: ($) => $.evolve({ slot: true }),
  },
  subscriptions: () => [
    Subscription.make("hashchange", null, () =>
      Stream.unwrap(Effect.gen(function*() {
        const shellWindow = yield* ShellWindow;
        return shellWindow.hashPaths.pipe(Stream.map((path) => ProbeMessage.ChangedHash({ path })));
      }))),
  ],
  view: (h, model) =>
    h.div.attr("data-slot-reported", model.slot ? "true" : "false").children(
      RouterShell(h, {
        props: {
          tree,
          treeError: null,
          selectedPath: model.path,
          isStatic: false,
          persistSidebar: false,
          initialCollapsed: false,
          shortcut: "Ctrl+\\",
          inspector: { title: "Style", open: model.open },
        },
        onEmit: { RequestedCloseInspector: () => ProbeMessage.RequestedCloseInspector() },
        slots: {
          appName: "Docs",
          title: model.path ?? "Docs",
          actions: TopbarActions(h, {
            isStatic: false,
            siteConfig: {},
            styleAvailable: true,
            styleButton: StyleButton,
            styleOpen: model.open,
            sidePeekOpen: false,
            exportReady: true,
            onTopbarSlot: () => ProbeMessage.ReportedSlot(),
            onStyle: ProbeMessage.ClickedStyle(),
            onExport: ProbeMessage.ClickedStyle(),
          }),
          inspector: [h.div.class("docs-style-inspector").children(h.input.attrs({ "aria-label": "Knob" }))],
          children: [h.p.children("Body")],
        },
      }),
    ),
}).pipe(Component.provide(ShellWindow.layer));

const container = document.getElementById("root")!;
// Typed, so the mount's fallback requirements are none rather than unknown.
const MOUNT_OPTIONS: BrowserHost.MountOptions<Html.Elements> = { head: false };
let scope: Scope.Closeable | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(
      BrowserHost.mountEffect(ShellProbe, { initialPath: readHashPath() }, container, MOUNT_OPTIONS).pipe(Scope.provide(scope)),
    );
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
