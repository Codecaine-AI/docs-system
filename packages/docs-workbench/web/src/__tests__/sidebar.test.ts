import { afterEach, describe, expect, it } from "bun:test";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { mountComponent, type Mounted } from "../../../../docs-viewer/src/effect-ui/testing/mount";

import { Sidebar, type SidebarProps } from "../_components/RouterShell/_components/Sidebar";

/**
 * Sidebar expansion: a fresh load collapses every branch except the
 * ancestors of the open doc, navigating into a collapsed branch reveals it,
 * and double-clicking a row collapses everything off that row's path.
 */

const tree: DocsTreeNode[] = [
  {
    name: "guides",
    path: "guides",
    kind: "dir",
    children: [{ name: "intro", path: "guides/intro", kind: "bundle" }],
  },
  {
    name: "reference",
    path: "reference",
    kind: "dir",
    children: [
      {
        name: "api",
        path: "reference/api",
        kind: "dir",
        children: [{ name: "auth", path: "reference/api/auth", kind: "bundle" }],
      },
    ],
  },
];

let mounted: Mounted<SidebarProps, unknown> | undefined;

async function render(props: SidebarProps) {
  mounted = await mountComponent(Sidebar, props);
  return mounted;
}

function row(path: string): HTMLElement {
  return mounted!.container.querySelector(`[data-docs-tree-path="${path}"]`)!;
}

function expanded(path: string): string | null {
  return mounted!.container
    .querySelector(`[data-docs-tree-kind="dir"][data-docs-tree-path="${path}"]`)!
    .getAttribute("aria-expanded");
}

async function click(element: HTMLElement) {
  element.click();
  await mounted!.settle();
}

async function doubleClick(element: HTMLElement) {
  element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await mounted!.settle();
}

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe("Sidebar", () => {
  it("collapses every branch when no doc is open", async () => {
    await render({ tree, selectedPath: null });
    expect(expanded("guides")).toBe("false");
    expect(expanded("reference")).toBe("false");
  });

  it("expands only the ancestors of the open doc", async () => {
    await render({ tree, selectedPath: "reference/api/auth" });
    expect(expanded("guides")).toBe("false");
    expect(expanded("reference")).toBe("true");
    expect(expanded("reference/api")).toBe("true");
  });

  it("reveals a collapsed branch when navigation moves into it", async () => {
    await render({ tree, selectedPath: "guides/intro" });
    expect(expanded("reference")).toBe("false");
    await mounted!.setProps({ tree, selectedPath: "reference/api/auth" });
    await mounted!.settle();
    expect(expanded("reference")).toBe("true");
    expect(expanded("reference/api")).toBe("true");
    expect(expanded("guides")).toBe("true");
  });

  it("double-clicking a folder collapses everything off its path", async () => {
    await render({ tree, selectedPath: "guides/intro" });
    await click(row("reference"));
    await click(row("reference/api"));
    expect(expanded("guides")).toBe("true");

    await doubleClick(row("reference"));
    expect(expanded("guides")).toBe("false");
    expect(expanded("reference")).toBe("true");
    expect(expanded("reference/api")).toBe("false");
  });

  it("double-clicking a doc keeps only its ancestors open", async () => {
    await render({ tree, selectedPath: "reference/api/auth" });
    await click(row("guides"));

    await doubleClick(row("reference/api/auth"));
    expect(expanded("guides")).toBe("false");
    expect(expanded("reference")).toBe("true");
    expect(expanded("reference/api")).toBe("true");
  });

  it("exposes the expanded state of a bundle with nested docs", async () => {
    const nested: DocsTreeNode[] = [{
      name: "Guide",
      path: "guide",
      kind: "bundle",
      children: [{ name: "Setup", path: "guide/setup", kind: "bundle" }],
    }];
    await render({ tree: nested, selectedPath: null });
    const toggle = () => mounted!.container.querySelector<HTMLButtonElement>("button[aria-label='Toggle Guide children']")!;
    const setup = () => mounted!.container.querySelector("a[data-docs-tree-path='guide/setup']");
    const state = () => toggle().getAttribute("aria-expanded");
    const initiallyCollapsed = state();
    expect(setup()).toBeNull();

    await click(toggle());
    const open = state();
    expect(setup()?.textContent).toBe("Setup");

    await click(toggle());
    expect(setup()).toBeNull();
    expect([initiallyCollapsed, open, state()]).toEqual(["false", "true", "false"]);
  });

  it("re-applies on a repeat double-click of the same row", async () => {
    await render({ tree, selectedPath: null });
    await click(row("guides"));
    await doubleClick(row("reference"));
    await click(row("guides"));
    expect(expanded("guides")).toBe("true");

    await doubleClick(row("reference"));
    expect(expanded("guides")).toBe("false");
  });
});
