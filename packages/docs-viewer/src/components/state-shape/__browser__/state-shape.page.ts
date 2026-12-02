// The page of StateShapeDocsBlock.browser.test.ts: two State Shape blocks side by side, so a
// check can see the page-wide Descriptions switch reach both and a pin stay in its own block.
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { listenerCounts, timerCount } from "../../../effect-ui/testing/probes";
import { StateShapeBlock, type StateShapeBlockProps } from "../StateShapeDocsBlock";

const step = (id: string) => ({ id, kind: "code-review", instructions: "Review the diff.", provision: "none", evidence: ["findings"] });

const first: StateShapeBlockProps = {
  id: "first",
  name: "Plan",
  source: { path: "packages/docs-model/src/plan.ts", symbol: "Plan" },
  fields: [
    { name: "title", type: "string", description: "The plan's `title`." },
    { name: "steps", type: "Step[]", fields: [{ name: "id", type: "string" }, { name: "kind", type: "string" }] },
  ],
  example: JSON.stringify({ title: "Ship it", steps: [step("s1"), step("s2"), step("s3"), step("s4")] }),
};

const second: StateShapeBlockProps = {
  id: "second",
  name: "Other",
  fields: [{ name: "note", type: "string", description: "A second block's description." }],
  example: JSON.stringify({ note: "x" }),
};

let scope: Scope.Closeable | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    const root = document.getElementById("root")!;
    const a = document.createElement("div");
    const b = document.createElement("div");
    a.id = "a";
    b.id = "b";
    root.append(a, b);
    await Effect.runPromise(BrowserHost.mountEffect(StateShapeBlock, first, a, { head: false, key: "a" }).pipe(Scope.provide(scope)));
    await Effect.runPromise(BrowserHost.mountEffect(StateShapeBlock, second, b, { head: false, key: "b" }).pipe(Scope.provide(scope)));
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
    document.getElementById("root")!.replaceChildren();
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts(), timers: timerCount() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
