// The page of InteractionSurfaceDocsBlock.browser.test.ts: one Interaction Surface block whose
// operations are native disclosures with the SyncDisclosureExpanded mount.
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { listenerCounts, timerCount } from "../../../effect-ui/testing/probes";
import { InteractionSurfaceBlock } from "../InteractionSurfaceDocsBlock";

const item = (id: string) => ({ id, kind: "code-review", instructions: "Review the diff.", provision: "none", evidence: ["findings"] });

let scope: Scope.Closeable | undefined;

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(
      BrowserHost.mountEffect(InteractionSurfaceBlock, {
        id: "surface",
        title: "Plan operations",
        operations: [
          {
            name: "plan.read",
            kind: "query",
            description: "Read one plan.",
            params: [{ name: "id", type: "string", description: "The plan id." }],
            exampleCall: 'plan.read({\n  id: "p1",\n})',
            returns: "Plan",
            returnShape: { fields: [{ name: "steps", type: "Step[]" }], example: JSON.stringify({ steps: [item("s1"), item("s2"), item("s3"), item("s4")] }) },
          },
          { name: "plan.write", params: [{ name: "plan", type: "Plan" }] },
        ],
      }, document.getElementById("root")!, { head: false }).pipe(Scope.provide(scope)),
    );
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
    scope = undefined;
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts(), timers: timerCount() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
