import { afterEach, describe, expect, it } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import { descriptors } from "../components/stack/descriptor";
import { mountView, type Mounted } from "../effect-ui/testing/mount";
import type { DocBlockRenderContext } from "../render/block-registry";

const mounts: Array<Mounted<unknown, unknown>> = [];
afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

const ctx: DocBlockRenderContext = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: () => null,
};

async function renderStack(props: Record<string, unknown>) {
  const block: DocBlock = { id: "s1", type: "stack", props, children: [] };
  const mounted = await mountView((h) => descriptors[0]!.render(h, block, ctx));
  mounts.push(mounted as Mounted<unknown, unknown>);
  const container = mounted.container;
  return { container, getByRole: (role: string) => container.querySelector<HTMLElement>(`[role="${role}"]`)! };
}

describe("stack renderer", () => {
  it("nests children in a named container and draws arrows and rule lines between siblings", async () => {
    const { container, getByRole } = await renderStack({
      nodes: [
        {
          name: "Docs framework",
          detail: "host-agnostic",
          color: "blue",
          uses: true,
          children: [{ name: "docs-viewer", badge: "product", detail: "DocBlockRenderer · TipTap editor", uses: "DocsClient" }, { name: "docs-model" }],
        },
        { name: "External" },
      ],
      boundaries: [{ after: "Docs framework", rule: "docs-model imports canvas only via agent-schema" }],
    });

    expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    expect(container.querySelector("[data-stack][data-visual-surface]")).not.toBeNull();
    const group = container.querySelector('[data-stack-group][data-color="blue"]');
    expect(group?.querySelector("[data-stack-chip-name]")?.textContent).toBe("Docs framework");
    // A container's detail is the header's hover title, not drawn text.
    expect(group?.querySelector("[data-stack-head]")?.getAttribute("title")).toBe("host-agnostic");
    expect(group?.querySelector("[data-stack-head]")?.textContent).toBe("Docs framework");
    expect([...group!.querySelectorAll("[data-stack-name]")].map((n) => n.textContent)).toEqual(["docs-viewer", "docs-model"]);
    // A role marks its card (edge + corner word, hover title); the detail is plain text.
    const card = group!.querySelector("[data-stack-box]")!;
    expect(card.hasAttribute("data-role")).toBe(true);
    expect(card.getAttribute("title")).toBe("product");
    expect(card.querySelector("[data-stack-role]")?.textContent).toBe("product");
    expect(card.querySelector("[data-stack-detail]")?.textContent).toBe("DocBlockRenderer, TipTap editor");
    expect(group!.querySelectorAll("[data-stack-box]")[1]!.hasAttribute("data-role")).toBe(false);
    expect(group?.querySelector("[data-stack-uses-label]")?.textContent).toBe("DocsClient");

    // The container's unlabelled arrow crosses the rule line, which draws it.
    const boundary = getByRole("separator");
    expect(boundary.textContent).toBe("docs-model imports canvas only via agent-schema");
    expect(boundary.hasAttribute("data-crossed")).toBe(true);
    expect(boundary.previousElementSibling).toBe(group);
  });

  it("renders the invalid placeholder when nodes is missing", async () => {
    const { container } = await renderStack({});
    expect(container.textContent).toContain("Invalid Stack block");
  });
});
