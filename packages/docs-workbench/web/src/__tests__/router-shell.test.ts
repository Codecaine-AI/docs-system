import { afterEach, describe, expect, it } from "bun:test";
import { Html } from "@effect/ui/html";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Schema } from "effect";
import { mountComponent, type Mounted } from "../../../../docs-viewer/src/effect-ui/testing/mount";

import { RouterShell, SIDEBAR_STORAGE_KEY, type RouterShellProps } from "../_components/RouterShell";
import { readInitialCollapsed } from "../_components/AppShell/sidebar-state";

/**
 * The workbench's app shell wiring: the docs tree in the sidebar, its
 * section rail when collapsed, the current page marked once, and the sidebar
 * state stored only where the host may persist (layout.md rule 4; a static
 * export and a theme-locked serve persist nothing).
 */

const tree: DocsTreeNode[] = [
  {
    name: "guides",
    path: "guides",
    kind: "bundle",
    children: [{ name: "intro", path: "guides/intro", kind: "bundle" }],
  },
  {
    name: "reference",
    path: "reference",
    kind: "dir",
    children: [{ name: "auth", path: "reference/auth", kind: "bundle" }],
  },
  { name: "notes.md", path: "notes.md", kind: "file" },
];

// A slotted component takes its slots from a parent: this host passes the
// test's, as App passes the topbar title and the page.
const ShellHost = Html.component({
  name: "ShellHost",
  props: Schema.Struct({ shell: Schema.declare((value: unknown): value is RouterShellProps => typeof value === "object") }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    RouterShell(h, {
      props: h.props.shell,
      slots: { appName: "Docs", title: "Intro", actions: null, inspector: null, children: [h.p.children("Body")] },
    }),
});

let mounted: Mounted<{ shell: RouterShellProps }, unknown> | undefined;

async function shell(props: { isStatic?: boolean; persistSidebar?: boolean } = {}) {
  const isStatic = props.isStatic ?? false;
  mounted = await mountComponent(ShellHost, { shell: {
    tree,
    treeError: null,
    selectedPath: "guides/intro",
    isStatic,
    persistSidebar: props.persistSidebar ?? true,
    // App reads this before its first paint (_lib/app-boot.ts).
    initialCollapsed: readInitialCollapsed(isStatic ? null : SIDEBAR_STORAGE_KEY),
    shortcut: "Ctrl+\\",
    inspector: null,
  } });
  return mounted;
}

async function pressToggleShortcut() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", code: "Backslash", metaKey: true, bubbles: true }));
  await mounted!.settle();
}

async function clickToggle() {
  document.querySelector<HTMLButtonElement>(".ds-sidebar-toggle")!.click();
  await mounted!.settle();
}

const shellState = () => document.querySelector(".ds-shell")?.getAttribute("data-sidebar");

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
});

describe("RouterShell", () => {
  it("renders the docs tree expanded, with one current page and its section active", async () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "expanded");
    await shell();
    expect(shellState()).toBe("expanded");
    const current = document.querySelectorAll('[aria-current="page"]');
    expect(current.length).toBe(1);
    expect(current[0]!.getAttribute("data-docs-tree-path")).toBe("guides/intro");
    expect(document.querySelector('[data-docs-tree-path="guides"]')!.getAttribute("data-active")).toBe("true");
    expect(document.querySelector("nav[aria-label='Docs sections']")).toBeNull();
  });

  it("collapses to a section rail with tooltips, landing links and the active section", async () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "collapsed");
    await shell();
    expect(shellState()).toBe("collapsed");
    const rows = [...document.querySelectorAll<HTMLAnchorElement>("nav[aria-label='Docs sections'] .ds-nav-item")];
    // The legacy markdown file is inert in the tree and left out of the rail.
    expect(rows.map((row) => row.getAttribute("title"))).toEqual(["guides", "reference"]);
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(["#/guides", "#/reference/auth"]);
    expect(rows[0]!.getAttribute("data-active")).toBe("true");
    expect(rows[1]!.getAttribute("data-active")).toBeNull();
    expect(document.querySelector("nav[aria-label='Docs tree']")).toBeNull();
  });

  it("stores an explicit toggle on a live, unlocked serve", async () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "expanded");
    await shell();
    await clickToggle();
    expect(shellState()).toBe("collapsed");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("collapsed");
    await pressToggleShortcut();
    expect(shellState()).toBe("expanded");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("expanded");
  });

  it("persists nothing on a theme-locked serve, but still toggles", async () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "expanded");
    await shell({ persistSidebar: false });
    await clickToggle();
    await pressToggleShortcut();
    await pressToggleShortcut();
    expect(shellState()).toBe("collapsed");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("expanded");
    expect(Object.keys(localStorage)).toEqual([SIDEBAR_STORAGE_KEY]);
  });

  it("neither reads nor writes the sidebar state on a static export", async () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, "collapsed");
    await shell({ isStatic: true, persistSidebar: true });
    // The origin's stored choice is ignored: the viewport default applies.
    expect(shellState()).toBe(window.matchMedia("(max-width: 800px)").matches ? "collapsed" : "expanded");
    await clickToggle();
    await pressToggleShortcut();
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("collapsed");
    expect(Object.keys(localStorage)).toEqual([SIDEBAR_STORAGE_KEY]);
  });
});
