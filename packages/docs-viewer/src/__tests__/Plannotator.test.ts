import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocAnnotation } from "@codecaine-ai/docs-model/annotations-schema";
import Plannotator, {
  type PlannotatorEvents,
  type PlannotatorProps,
  type PlannotatorSelection,
} from "../annotate/Plannotator";
import { mountComponent, type Mounted } from "../effect-ui/testing/mount";

const mounts: Array<Mounted<PlannotatorProps, PlannotatorEvents>> = [];
const render = async (props: PlannotatorProps) => {
  const mounted = await mountComponent<PlannotatorProps, PlannotatorEvents>(Plannotator, props);
  mounts.push(mounted);
  return mounted;
};

afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

const doc: DocDocument = {
  schemaVersion: 1,
  id: "doc-1",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Hello" }], children: [] },
  },
};

function blockAnnotation(overrides: Partial<DocAnnotation> = {}): DocAnnotation {
  return {
    id: "c1",
    target: { kind: "block", blockId: "p1" },
    body: "Please clarify this.",
    intent: "note",
    author: "ford",
    status: "open",
    createdAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("Plannotator", () => {
  it("renders existing annotations grouped by target with open counts", async () => {
    await render({
        annotations: [
          blockAnnotation(),
          blockAnnotation({ id: "c2", status: "resolved", body: "Looks good now." }),
        ],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
    expect(screen.getByText("1 open")).toBeTruthy();
    expect(screen.getByText("Please clarify this.")).toBeTruthy();
    expect(screen.getByText("Looks good now.")).toBeTruthy();
    expect(screen.getByText("Resolved")).toBeTruthy();
  });

  it("shows a composer when a selection is active and submits with the chosen intent", async () => {
    let received: { target: unknown; body: string; intent: string } | null = null;
    const selection: PlannotatorSelection = { kind: "block", blockId: "p1", label: "Intro paragraph" };

    const mounted = await render({
        annotations: [],
        document: doc,
        selection: selection,
        onAddAnnotation: async (input) => {
          received = input;
        },
        onResolveAnnotation: async () => {},
      });

    expect(screen.getByText(/Annotating: Intro paragraph/)).toBeTruthy();

    fireEvent.click(screen.getByText("Agent request"));
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "Please refactor this block." } });
    await mounted.settle();
    fireEvent.click(screen.getByText("Post annotation"));

    await waitFor(() => {
      expect(received).toEqual({
        target: { kind: "block", blockId: "p1" },
        body: "Please refactor this block.",
        intent: "agent-request",
      });
    });
  });

  it.each([
    ["renders a target-removed badge and reason for dangling block targets, without crashing", async () => {
      await render({
        annotations: [blockAnnotation({ target: { kind: "block", blockId: "missing-block" } })],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
      expect(screen.getByText("Target removed")).toBeTruthy();
      expect(screen.getByText(/no longer exists/)).toBeTruthy();
    }],
    ["renders a target-removed badge for a canvas-object annotation whose canvas is absent from the LOADED index", async () => {
      await render({
        annotations: [
            blockAnnotation({
              id: "c3",
              target: { kind: "canvas-object", canvasSrc: "./assets/canvases/x.canvas.json", objectId: "shape-1" },
            }),
          ],
        document: doc,
        canvases: {},
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
      expect(screen.getByText("Target removed")).toBeTruthy();
    }],
    ["renders a target-removed badge when the canvas is loaded but the object is missing", async () => {
      await render({
        annotations: [
            blockAnnotation({
              id: "c5",
              target: { kind: "canvas-object", canvasSrc: "./assets/canvases/x.canvas.json", objectId: "deleted-shape" },
            }),
          ],
        document: doc,
        canvases: {
            "./assets/canvases/x.canvas.json": {
              objectIds: new Set(["shape-1"]),
              connectionIds: new Set(),
            },
          },
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
      expect(screen.getByText("Target removed")).toBeTruthy();
      expect(screen.getByText(/Canvas object "deleted-shape" no longer exists/)).toBeTruthy();
    }],
  ])("%s", (_title: string, run: () => Promise<void>) => run());

  it.each([
    ["does NOT mark a canvas-object annotation dangling while the canvas index is still loading (canvases undefined)", async () => {
      await render({
        annotations: [
            blockAnnotation({
              id: "c6",
              target: { kind: "canvas-object", canvasSrc: "./assets/canvases/x.canvas.json", objectId: "shape-1" },
            }),
          ],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
      expect(screen.queryByText("Target removed")).toBeNull();
    }],
    ["does not mark a canvas-object annotation dangling when its canvas + object are present", async () => {
      await render({
        annotations: [
            blockAnnotation({
              id: "c4",
              target: { kind: "canvas-object", canvasSrc: "./assets/canvases/x.canvas.json", objectId: "shape-1" },
            }),
          ],
        document: doc,
        canvases: {
            "./assets/canvases/x.canvas.json": {
              objectIds: new Set(["shape-1"]),
              connectionIds: new Set(),
            },
          },
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
      });
      expect(screen.queryByText("Target removed")).toBeNull();
    }],
  ])("%s", (_title: string, run: () => Promise<void>) => run());

  it("shows a Run agent button for an open agent-request annotation when onRunAgent is provided", async () => {
    await render({
        annotations: [blockAnnotation({ intent: "agent-request" })],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
        onRunAgent: async () => ({ ok: true, summary: "Done.", patchId: "p1", changedIds: [] }),
      });
    expect(screen.getByText("Run agent")).toBeTruthy();
  });

  it("does not show a Run agent button for a note-intent annotation even when onRunAgent is provided", async () => {
    await render({
        annotations: [blockAnnotation({ intent: "note" })],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
        onRunAgent: async () => ({ ok: true, summary: "Done.", patchId: "p1", changedIds: [] }),
      });
    expect(screen.queryByText("Run agent")).toBeNull();
  });

  it("shows an Undo button for an annotation with an agentRun when onUndoPatch is provided, and calls it with the patchId", async () => {
    let undonePatchId: string | null = null;
    await render({
        annotations: [
          blockAnnotation({
            agentRun: { sessionId: "s1", patchId: "patch-1", summary: "Did the thing." },
          }),
        ],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
        onUndoPatch: async (patchId) => {
          undonePatchId = patchId;
          return { ok: true };
        },
      });
    expect(screen.getByText("Undo")).toBeTruthy();
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => {
      expect(undonePatchId).toBe("patch-1");
    });
  });

  it("renders an inline error via data-plannotator-agent-error when onRunAgent resolves ok:false", async () => {
    await render({
        annotations: [blockAnnotation({ intent: "agent-request" })],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
        onRunAgent: async () => ({ ok: false, detail: "Something broke." }),
      });
    fireEvent.click(screen.getByText("Run agent"));
    await waitFor(() => {
      expect(document.querySelector("[data-plannotator-agent-error]")).toBeTruthy();
    });
    expect(screen.getByText("Something broke.")).toBeTruthy();
  });

  it("renders an inline error via data-plannotator-agent-error when onUndoPatch resolves ok:false", async () => {
    await render({
        annotations: [
          blockAnnotation({
            agentRun: { sessionId: "s1", patchId: "patch-1", summary: "Did the thing." },
          }),
        ],
        document: doc,
        selection: null,
        onAddAnnotation: async () => {},
        onResolveAnnotation: async () => {},
        onUndoPatch: async () => ({ ok: false, detail: "Undo failed." }),
      });
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => {
      expect(document.querySelector("[data-plannotator-agent-error]")).toBeTruthy();
    });
    expect(screen.getByText("Undo failed.")).toBeTruthy();
  });

  it("emits RequestedClearSelection from the composer's Cancel", async () => {
    const mounted = await render({
      annotations: [],
      document: doc,
      selection: { kind: "block", blockId: "p1", label: "Intro paragraph" },
      onAddAnnotation: async () => {},
      onResolveAnnotation: async () => {},
    });
    fireEvent.click(screen.getByText("Cancel"));
    await mounted.settle();
    expect(mounted.emitted).toEqual([{ _tag: "RequestedClearSelection" }]);
  });

  it("emits RequestedFocusTarget from a target's label only when focusesTargets is set", async () => {
    const off = await render({
      annotations: [blockAnnotation()],
      document: doc,
      selection: null,
      onAddAnnotation: async () => {},
      onResolveAnnotation: async () => {},
    });
    expect((screen.getByText("Block p1") as HTMLButtonElement).disabled).toBe(true);
    await off.unmount();
    mounts.splice(0);

    const on = await render({
      annotations: [blockAnnotation()],
      document: doc,
      selection: null,
      focusesTargets: true,
      onAddAnnotation: async () => {},
      onResolveAnnotation: async () => {},
    });
    fireEvent.click(screen.getByText("Block p1"));
    await on.settle();
    expect(on.emitted).toEqual([{ _tag: "RequestedFocusTarget", target: { kind: "block", blockId: "p1" } }]);
  });

  it("renders the panel again with new props", async () => {
    const mounted = await render({
      annotations: [],
      document: doc,
      selection: null,
      onAddAnnotation: async () => {},
      onResolveAnnotation: async () => {},
      emptyState: "Nothing here.",
    });
    expect(screen.getByText("Nothing here.")).toBeTruthy();
    await mounted.setProps({
      annotations: [blockAnnotation()],
      document: doc,
      selection: null,
      onAddAnnotation: async () => {},
      onResolveAnnotation: async () => {},
    });
    expect(screen.queryByText("Nothing here.")).toBeNull();
    expect(screen.getByText("Please clarify this.")).toBeTruthy();
  });
});
