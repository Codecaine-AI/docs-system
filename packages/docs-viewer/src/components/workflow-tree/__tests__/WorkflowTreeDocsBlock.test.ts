import { afterEach, describe, expect, it } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import { descriptors } from "../descriptor";
import { mountView, type Mounted } from "../../../effect-ui/testing/mount";
import type { DocBlockRenderContext } from "../../../render/block-registry";
import { GRAPH } from "./fixture";

const mounts: Array<Mounted<unknown, unknown>> = [];
afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

const ctx: DocBlockRenderContext = { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null };

async function renderTree(props: Record<string, unknown>) {
  const block: DocBlock = { id: "w1", type: "workflow-tree", props, children: [] };
  const mounted = await mountView((h) => descriptors[0]!.render(h, block, ctx));
  mounts.push(mounted as Mounted<unknown, unknown>);
  const container = mounted.container;
  return { container, row: (id: string) => container.querySelector<HTMLElement>(`[data-wt-row="${id}"]`)! };
}

describe("workflow-tree renderer", () => {
  it("renders one row per node in order, each closed row showing only its title", async () => {
    const { container, row } = await renderTree(GRAPH as unknown as Record<string, unknown>);
    const rows = [...container.querySelectorAll<HTMLElement>("[data-wt-row]")];
    expect(rows.map((r) => r.getAttribute("data-wt-row"))).toEqual(GRAPH.nodes.map((n) => n.id));
    // The active row has one continuous fill across its rail and text.
    const tree = container.querySelector("[data-workflow-tree]");
    expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    for (const node of rows) {
      expect(node.querySelector("[data-wt-rail]")?.closest("[data-visual-surface]")).toBe(tree);
      expect(node.querySelector("[data-wt-title]")?.closest("[data-visual-surface]")).toBe(tree);
    }
    const a1 = row("a1");
    expect(a1.querySelector("summary")?.textContent).toBe("Lane Rail With Rows");
    expect(a1.querySelector("details")?.hasAttribute("open")).toBe(false);
  });

  it("makes a node with points a <details> whose body holds the bullets", async () => {
    const { row } = await renderTree(GRAPH as unknown as Record<string, unknown>);
    const details = row("a1").querySelector("details[data-wt-node]")!;
    expect(details.querySelector("summary [data-wt-chevron]")).not.toBeNull();
    expect([...details.querySelectorAll(":scope > ul[data-wt-points] > li")].map((li) => li.textContent)).toEqual(["A narrow lane graph", "One row per node"]);
    expect(row("a1").hasAttribute("data-expandable")).toBe(true);
  });

  it("gives a node without points a plain row with no chevron", async () => {
    const { row } = await renderTree(GRAPH as unknown as Record<string, unknown>);
    const c1 = row("c1");
    expect(c1.querySelector("details")).toBeNull();
    expect(c1.querySelector("[data-wt-chevron]")).toBeNull();
    expect(c1.hasAttribute("data-expandable")).toBe(false);
    expect(c1.querySelector("[data-wt-node]")?.textContent).toBe("Node Graph With Inspector");
  });

  it("marks status, depth and the active step", async () => {
    const { row } = await renderTree(GRAPH as unknown as Record<string, unknown>);
    expect(row("b1").getAttribute("data-status")).toBe("dropped");
    expect(row("b1").querySelector("[data-wt-stub]")).not.toBeNull();
    expect(row("ship").getAttribute("data-status")).toBe("planned");
    expect(row("r2").getAttribute("aria-current")).toBe("step");
    expect(row("r2").querySelector("[data-wt-halo]")).not.toBeNull();
    expect(["fork", "a1", "d1"].map((id) => row(id).getAttribute("data-depth"))).toEqual(["0", "1", "2"]);
    // Each depth level indents the row's text by 16px past the rail.
    expect(["a1", "d1"].map((id) => row(id).style.getPropertyValue("--wt-gutter"))).toEqual(["136px", "152px"]);
  });

  it("renders a blank graph and guards props that are not arrays", async () => {
    expect((await renderTree({ lanes: [], nodes: [] })).container.querySelectorAll("[data-wt-row]").length).toBe(0);
    const { container } = await renderTree({ nodes: "nope" });
    expect(container.querySelector("[data-workflow-tree]")).toBeNull();
    expect(container.textContent).toContain("Invalid Workflow tree block");
  });
});
