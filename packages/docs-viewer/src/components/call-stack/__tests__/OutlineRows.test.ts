import { afterEach, describe, expect, it } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import type { DocBlockRenderContext } from "../../../render/block-registry";
import { descriptors as callStackDescriptors } from "../descriptor";
import { descriptors as componentTreeDescriptors } from "../../component-tree/descriptor";
import { mountView } from "../../../effect-ui/testing/mount";

const RENDER_CTX: DocBlockRenderContext = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: () => null,
};

let mounted: Awaited<ReturnType<typeof mountView>> | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

async function renderBlock(type: "call-stack" | "component-tree", props: Record<string, unknown>): Promise<Element | null> {
  const block: DocBlock = { id: "rows", type, props, children: [] };
  const descriptor = (type === "call-stack" ? callStackDescriptors : componentTreeDescriptors)[0]!;
  mounted = await mountView((h) => descriptor.render(h, block, RENDER_CTX));
  return mounted.container.querySelector('[data-block-id="rows"]');
}

/** One summary per row: guide kinds, then the row's code text. */
function rowSummaries(wrapper: Element | null): string[] {
  return [...(wrapper?.querySelectorAll("[data-outline-row]") ?? [])].map((row) => {
    const guides = [...row.querySelectorAll("[data-g]")].map((guide) => guide.getAttribute("data-g")).join(",");
    return `${guides || "-"} ${row.querySelector(".docs-tree__code")?.textContent ?? ""}`;
  });
}

describe("call-stack rows", () => {
  const frames = [
    {
      text: "runDaemon()",
      source: "packages/docs-mcp/src/daemon.ts:7",
      frames: [
        { text: "createService({ globalRoot })", change: "removed" },
        { text: "createService({ codeThemesRoot })", change: "added", comment: "state dir" },
        { text: "!codeThemesRoot", kind: "branch", frames: [{ text: "set.status = 409" }] },
      ],
    },
  ];

  it("draws joined guides, a diff gutter, a comment column and a source column", async () => {
    const wrapper = await renderBlock("call-stack", { frames });
    expect(rowSummaries(wrapper)).toEqual([
      "- runDaemon()",
      "tee createService({ globalRoot })",
      "tee createService({ codeThemesRoot })",
      "end ?!codeThemesRoot",
      "blank,end set.status = 409",
    ]);
    const rows = [...(wrapper?.querySelectorAll("[data-outline-row]") ?? [])];
    expect(rows.map((row) => row.getAttribute("data-change"))).toEqual([null, "removed", "added", null, null]);
    expect(rows.map((row) => row.querySelector(".docs-tree__mark")?.textContent)).toEqual([
      "",
      "\u2212removed",
      "+added",
      "",
      "",
    ]);
    expect(rows[2]!.querySelector(".docs-tree__note")?.textContent).toBe("state dir");
    const source = rows[0]!.querySelector("[data-outline-source]");
    expect(source?.getAttribute("title")).toBe("packages/docs-mcp/src/daemon.ts:7");
    // The basename is what shows; the folder is there for assistive tech, not hidden in a tooltip.
    expect(source?.textContent).toBe("packages/docs-mcp/src/daemon.ts:7");
    expect(source?.querySelector(".docs-tree__sr")?.textContent).toBe("packages/docs-mcp/src/");
    expect(wrapper?.querySelector("figcaption")?.textContent).toBe("Call stack");
  });

  it("leads a branch row with ? (once) and colors its condition as code", async () => {
    const wrapper = await renderBlock("call-stack", {
      frames: [{ text: "? tries > 3", kind: "branch", frames: [{ text: "go()" }] }],
    });
    const branch = wrapper?.querySelector('[data-outline-row="branch"] .docs-tree__code');
    expect(branch?.textContent).toBe("?tries > 3");
    expect(branch?.querySelector('[data-outline-token="number"]')?.textContent).toBe("3");
  });

  it("omits the gutter when no frame changed", async () => {
    const wrapper = await renderBlock("call-stack", { frames: [{ text: "main()" }] });
    expect(wrapper?.querySelector("[data-diff]")).toBeNull();
    expect(wrapper?.querySelector(".docs-tree__mark")).toBeNull();
  });

  it("marks the frame's first call as its callee, then keywords, properties and literals by role", async () => {
    const wrapper = await renderBlock("call-stack", {
      frames: [{ text: 'return store.apply(args.ops, 409, "x", wrap(y))' }],
    });
    const tokens = [...(wrapper?.querySelectorAll("[data-outline-token]") ?? [])]
      .filter((node) => node.getAttribute("data-outline-token") !== "punct")
      .map((node) => `${node.getAttribute("data-outline-token")}:${node.textContent}`);
    expect(tokens).toEqual(["control:return", "callee:apply", "prop:ops", "number:409", 'string:"x"', "call:wrap"]);
  });
  it("sets each backtick span of a comment in the code font and leaves an unpaired backtick as text", async () => {
    const wrapper = await renderBlock("call-stack", { frames: [{ text: "judge()", comment: "skipped when `!judgeUp`, a ` stays" }] });
    const note = wrapper?.querySelector(".docs-tree__note");
    expect(note?.textContent).toBe("skipped when !judgeUp, a ` stays");
    expect([...(note?.querySelectorAll("code") ?? [])].map((code) => code.textContent)).toEqual(["!judgeUp"]);
  });
  it("leads a loop branch with the loop mark, and a condition or an array predicate guard with ?", async () => {
    const wrapper = await renderBlock("call-stack", {
      frames: [
        { text: "for (const block of blocks)", kind: "branch", frames: [{ text: "check(block)" }] },
        { text: "jobs.map(async (job) => …)", kind: "branch" },
        { text: "!result.ok", kind: "branch" },
        { text: "!jobs.every((job) => job.ok)", kind: "branch", frames: [{ text: "return failure(job)" }] },
        { text: "items.some((item) => item.stale)", kind: "branch" },
      ],
    });
    const marks = [...(wrapper?.querySelectorAll("[data-branch-mark]") ?? [])].map((mark) => mark.getAttribute("data-branch-mark"));
    expect(marks).toEqual(["loop", "loop", "condition", "condition", "condition"]);
  });
});

describe("component-tree rows", () => {
  it("tells components, intrinsic tags, props and hooks apart", async () => {
    const wrapper = await renderBlock("component-tree", {
      nodes: [
        {
          text: "<DocPage path={path}>",
          nodes: [
            { text: "useCodeTheme()", kind: "hook" },
            { text: '<dialog className="x">' },
          ],
        },
      ],
    });
    const tokens = [...(wrapper?.querySelectorAll("[data-outline-token]") ?? [])]
      .filter((node) => node.getAttribute("data-outline-token") !== "punct")
      .map((node) => `${node.getAttribute("data-outline-token")}:${node.textContent}`);
    expect(tokens).toEqual([
      "tagpunct:<",
      "type:DocPage",
      "prop:path",
      "brace:{",
      "brace:}",
      "tagpunct:>",
      "hook:useCodeTheme",
      "tagpunct:<",
      "tag:dialog",
      "prop:className",
      'string:"x"',
      "tagpunct:>",
    ]);
    expect(wrapper?.querySelector("figcaption")?.textContent).toBe("Component tree");
  });

  it("names each source by the shortest path tail that tells the block's files apart", async () => {
    const shell = "packages/docs-workbench/web/src/_components";
    const wrapper = await renderBlock("component-tree", {
      nodes: [
        {
          text: "<RouterShell>",
          source: `${shell}/RouterShell/index.tsx:37`,
          nodes: [
            { text: "<AppShell>", source: `${shell}/RouterShell/index.tsx:50` },
            { text: "<Sidebar />", source: `${shell}/AppShell/_components/Sidebar/index.tsx:39` },
            { text: "<DocEditor />", source: "packages/docs-viewer/src/editor/DocEditor.tsx:12" },
          ],
        },
      ],
    });
    const chips = [...(wrapper?.querySelectorAll("[data-outline-source]") ?? [])].map((chip) => {
      const hidden = chip.querySelector(".docs-tree__sr")?.textContent ?? "";
      return { shown: chip.textContent!.slice(hidden.length), title: chip.getAttribute("title") };
    });
    expect(chips).toEqual([
      { shown: "RouterShell/index.tsx:37", title: `${shell}/RouterShell/index.tsx:37` },
      { shown: "RouterShell/index.tsx:50", title: `${shell}/RouterShell/index.tsx:50` },
      { shown: "Sidebar/index.tsx:39", title: `${shell}/AppShell/_components/Sidebar/index.tsx:39` },
      { shown: "DocEditor.tsx:12", title: "packages/docs-viewer/src/editor/DocEditor.tsx:12" },
    ]);
  });
});
