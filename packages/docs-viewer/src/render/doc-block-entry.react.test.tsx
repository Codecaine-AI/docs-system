import { afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { DocsClientProvider, type CanvasEmbedProps, type SequenceEmbedProps } from "../client.react";
import type { DocBlockDescriptor } from "./block-registry";
import { blockAttrs } from "./descriptor-helpers";
import { makeDocBlockRendererEntry } from "./doc-block-entry.react";
import { makeDocBlockRendererContent } from "./doc-block-view";

// The React mount entry of the read renderer, over a registry of the test's own.

const base = { targetKind: "test", label: "Test", agentDescription: "", patchOps: [] } as const;
const descriptors: Record<string, DocBlockDescriptor> = {
  paragraph: {
    ...base,
    type: "paragraph",
    render: (h, block, ctx) => h.div.key(block.id).attrs(blockAttrs(block)).children(h.p.children(ctx.renderText(h, block.text))),
  },
  canvas: {
    ...base,
    type: "canvas",
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        ctx.renderCanvas?.(h, { id: block.id, src: block.props["src"] as string | undefined, title: block.props["title"] as string | undefined }),
      ),
  },
  sequence: {
    ...base,
    type: "sequence",
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(ctx.renderSequence?.(h, { id: block.id, src: block.props["src"] as string | undefined })),
  },
  image: {
    ...base,
    type: "image",
    render: (h, block, ctx) => h.img.key(block.id).attr("src", ctx.resolveAssetSrc?.(String(block.props["src"])) ?? String(block.props["src"])),
  },
};
const DocBlockRenderer = makeDocBlockRendererEntry(makeDocBlockRendererContent((type) => descriptors[type] ?? null));

const block = (id: string, type: string, extra: Partial<DocBlock> = {}): DocBlock =>
  ({ id, type, props: {}, children: [], ...extra }) as DocBlock;
const doc = (blocks: ReadonlyArray<DocBlock>): DocDocument =>
  ({
    schemaVersion: 1,
    id: "doc-1",
    root: "root",
    blocks: Object.fromEntries([block("root", "paragraph", { children: blocks.map((b) => b.id) }), ...blocks].map((b) => [b.id, b])),
  }) as DocDocument;

const embedCalls: CanvasEmbedProps[] = [];
function FakeCanvasEmbed(props: CanvasEmbedProps) {
  embedCalls.push(props);
  return (
    <div data-testid="fake-canvas-embed" data-src={props.src}>
      <span>{props.title ?? "untitled canvas"}</span>
      <button type="button" data-canvas-object-id="user-brief" onClick={() => props.onObjectSelect?.("user-brief")}>
        user-brief
      </button>
    </div>
  );
}
const FakeSequenceEmbed = (props: SequenceEmbedProps) => <div data-testid="fake-sequence-embed" data-src={props.src} />;
// The Effect UI tree renders a prop change on a microtask.
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

afterEach(() => {
  embedCalls.length = 0;
  cleanup();
});

describe("the React mount entry of the read renderer", () => {
  test("renders the page inside the host's own element, in the same commit", () => {
    const { container } = render(<DocBlockRenderer document={doc([block("p1", "paragraph", { text: [{ insert: "Hello" }] })])} />);
    // The element the React renderer rendered, with the lanes as its children and nothing between.
    const root = container.firstElementChild!;
    expect(container.children.length).toBe(1);
    expect(root.getAttribute("data-doc-id")).toBe("doc-1");
    expect(root.getAttribute("data-doc-root")).toBe("root");
    expect([...root.children].map((lane) => lane.getAttribute("data-doc-block-type"))).toEqual(["paragraph"]);
    expect(root.querySelector('[data-block-id="p1"] p')!.textContent).toBe("Hello");
  });

  test("a new document updates the page in place, and unmount leaves nothing", async () => {
    const { container, rerender, unmount } = render(<DocBlockRenderer document={doc([block("p1", "paragraph", { text: [{ insert: "one" }] })])} />);
    const root = container.firstElementChild;
    const kept = container.querySelector('[data-block-id="p1"]');
    rerender(<DocBlockRenderer document={doc([block("p0", "paragraph"), block("p1", "paragraph", { text: [{ insert: "one!" }] })])} />);
    await settle();
    expect(container.firstElementChild).toBe(root!);
    expect([...container.querySelectorAll("[data-block-id]")].map((el) => el.getAttribute("data-block-id"))).toEqual(["p0", "p1"]);
    expect(container.querySelector('[data-block-id="p1"]')).toBe(kept!);
    expect(kept!.textContent).toBe("one!");
    unmount();
    await settle();
    expect(root!.childNodes.length).toBe(0);
  });

  test("the host's canvas embed shows in its block, with the bundle's src and the selection callback", async () => {
    const selections: Array<{ canvasSrc: string; objectId: string }> = [];
    const { container } = render(
      <DocsClientProvider canvasEmbed={FakeCanvasEmbed} sequenceEmbed={FakeSequenceEmbed}>
        <DocBlockRenderer
          document={doc([block("c1", "canvas", { props: { src: "./assets/a.canvas.json", title: "Flow" } }), block("s1", "sequence", { props: { src: "assets/b.json" } })])}
          projectId="proj-1"
          documentPath="docs/a.md"
          bundlePath="guides/intro"
          onCanvasObjectSelect={(input) => selections.push(input)}
        />
      </DocsClientProvider>,
    );
    await settle();
    const embed = container.querySelector('[data-block-id="c1"] [data-testid="fake-canvas-embed"]')!;
    expect(embed.getAttribute("data-src")).toBe("guides/intro/assets/a.canvas.json");
    expect(embed.textContent).toContain("Flow");
    // The embed keeps the entry's React context, and gets the props the React renderer gave it.
    expect(embedCalls.at(-1)).toMatchObject({ projectId: "proj-1", documentPath: "docs/a.md", id: "c1", src: "guides/intro/assets/a.canvas.json", title: "Flow" });
    // The one element the bridge adds takes no box of its own.
    expect(embed.parentElement!.getAttribute("data-react-slot")).toBe("");
    expect(embed.parentElement!.getAttribute("style")).toBe("display:contents");
    expect(container.querySelector('[data-block-id="s1"] [data-testid="fake-sequence-embed"]')!.getAttribute("data-src")).toBe("guides/intro/assets/b.json");

    fireEvent.click(container.querySelector('[data-canvas-object-id="user-brief"]')!);
    expect(selections).toEqual([{ canvasSrc: "guides/intro/assets/a.canvas.json", objectId: "user-brief" }]);
  });

  test("with no selection callback the embed gets no onObjectSelect, and with no embed the card shows", async () => {
    const document = doc([block("c1", "canvas", { props: { src: "a.canvas.json" } })]);
    const wired = render(
      <DocsClientProvider canvasEmbed={FakeCanvasEmbed}>
        <DocBlockRenderer document={document} />
      </DocsClientProvider>,
    );
    await settle();
    expect(wired.container.querySelector('[data-testid="fake-canvas-embed"]')).not.toBeNull();
    expect(embedCalls.at(-1)!.onObjectSelect).toBeUndefined();
    wired.unmount();

    const bare = render(<DocBlockRenderer document={document} />);
    expect(bare.container.querySelector("[data-canvas-embed-unavailable]")!.textContent).toContain("Interactive canvas (a.canvas.json)");
    expect(bare.container.querySelector("[data-react-slot]")).toBeNull();
  });

  test("resolveAssetSrc reaches the blocks, and a document with no root block renders nothing", () => {
    const { container } = render(<DocBlockRenderer document={doc([block("i1", "image", { props: { src: "./a.png" } })])} resolveAssetSrc={(src) => `/asset?path=${src}`} />);
    expect(container.querySelector("img")!.getAttribute("src")).toBe("/asset?path=./a.png");
    const empty = render(<DocBlockRenderer document={{ schemaVersion: 1, id: "d", root: "gone", blocks: {} } as DocDocument} />);
    expect(empty.container.innerHTML).toBe("");
  });
});
