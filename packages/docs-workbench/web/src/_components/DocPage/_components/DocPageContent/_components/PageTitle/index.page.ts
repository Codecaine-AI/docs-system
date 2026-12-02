// The page of index.browser.test.ts: the page title with its EditPageTitle
// mount, in a probe page that saves a committed title as DocPage does.
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { listenerCounts } from "../../../../../../../../../docs-viewer/src/effect-ui/testing/probes";
import { PageTitle } from "./index";

const ProbeMessage = UiSchema.TaggedEnum({ CommittedTitle: { title: Schema.String } });

const TitleProbe = Html.component({
  name: "TitleProbe",
  props: Schema.Struct({}),
  model: Schema.Struct({ title: Schema.String, commits: Schema.Array(Schema.String) }),
  message: ProbeMessage,
}).make({
  init: () => ({ title: "Rename", commits: [] }),
  update: {
    CommittedTitle: ($, { title }) => $.evolve({ title, commits: (commits) => [...commits, title] }),
  },
  view: (h, model) =>
    h.div.attr("data-commits", model.commits.join("|")).children(
      PageTitle(h, {
        path: "80-rename",
        title: model.title,
        titleEpoch: 0,
        isStatic: false,
        onCommit: (title) => ProbeMessage.CommittedTitle({ title }),
      }),
    ),
});

const container = document.getElementById("root")!;
let scope: Scope.Closeable | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(BrowserHost.mountEffect(TitleProbe, {}, container, { head: false }).pipe(Scope.provide(scope)));
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
