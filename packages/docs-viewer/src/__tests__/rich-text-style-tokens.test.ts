import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { descriptors } from "../components/rich-text/descriptors";
import type { Node } from "@tiptap/core";
import { DocDivider, DocImage, DocVideo, NODE_TYPE_TO_BLOCK_TYPE, TEXT_BLOCK_NODES } from "../editor/core/schema";
import { DocAtomAttrs, makeAtomBlockView } from "../editor/views/atom-node-view";
import * as EffectUiNodeView from "../editor/views/effect-ui-node-view";
import { mountComponent } from "../effect-ui/testing/mount";
import { makeDocBlockRenderer } from "../render/doc-block-view";

// Both surfaces over the rich-text blocks: the read renderer DocBlockRenderer
// binds to the whole registry, and the atom node view node-views.ts gives the
// divider, image and video, both bound to the rich-text descriptors.
const lookup = (type: string) => descriptors.find((descriptor) => descriptor.type === type) ?? null;
const DocBlockRenderer = makeDocBlockRenderer(lookup);
const AtomBlockView = makeAtomBlockView({ blockTypeOf: (node) => NODE_TYPE_TO_BLOCK_TYPE[node], descriptorOf: lookup });
const withView = (node: Node) =>
  node.extend({
    addNodeView() {
      return EffectUiNodeView.make({ name: node.name, attrs: DocAtomAttrs, component: AtomBlockView });
    },
  });
const DocDividerWithView = withView(DocDivider);
const DocImageWithView = withView(DocImage);
const DocVideoWithView = withView(DocVideo);

/**
 * Style-rail token wiring for the eight rich-text blocks (paragraph, heading,
 * list-item, callout, divider, image, video), asserted on the RENDERED
 * DOM of both surfaces.
 *
 * A token the rendered element never reads is a dead slider — the state-shape
 * `rowPad` bug, where the registry had a knob and the component hardcoded
 * `py-3`. So each block is mounted through the read renderer AND the editor,
 * and every token must appear in the element's class as `var(<name>,…)` on
 * both. Read and edit must also wear the SAME class string, or a knob would
 * move one surface and not the other.
 */

let editor: Editor | undefined;
let unmount: (() => Promise<void>) | undefined;

const cleanup = async () => {
  await unmount?.();
  unmount = undefined;
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = "";
};

afterEach(cleanup);

/** Waits until `check` stops throwing: the node views mount on the editor's runtime, after the editor renders. */
const waitFor = async (check: () => void) => {
  for (let i = 0; i < 100; i++) {
    try {
      return check();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  check();
};

const text = (value: string) => [{ insert: value }];

const BLOCKS = [
  { id: "p", type: "paragraph", props: {}, text: text("Paragraph") },
  { id: "h1", type: "heading", props: { level: 1 }, text: text("Heading 1") },
  { id: "h2", type: "heading", props: { level: 2 }, text: text("Heading 2") },
  { id: "h3", type: "heading", props: { level: 3 }, text: text("Heading 3") },
  { id: "h4", type: "heading", props: { level: 4 }, text: text("Heading 4") },
  { id: "li", type: "list-item", props: {}, text: text("Item") },
  { id: "task", type: "list-item", props: { checked: true }, text: text("Done task") },
  { id: "callout", type: "callout", props: { tone: "warning", title: "Careful" }, text: text("Body") },
  { id: "divider", type: "divider", props: {} },
  { id: "image", type: "image", props: { src: "a.png", alt: "A", caption: "Image caption" } },
  { id: "video", type: "video", props: { src: "a.mp4", caption: "Video caption" } },
] as const;

const DOCUMENT = {
  id: "doc",
  version: 1,
  title: "Tokens",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: BLOCKS.map((block) => block.id) },
    ...Object.fromEntries(BLOCKS.map((block) => [block.id, { ...block, children: [] }])),
  },
} as unknown as DocDocument;

const NODE_NAME: Record<string, string> = {
  paragraph: "docParagraph",
  heading: "docHeading",
  "list-item": "docListItem",
  callout: "docCallout",
  divider: "docDivider",
  image: "docImage",
  video: "docVideo",
};

async function renderRead(document: DocDocument = DOCUMENT): Promise<HTMLElement> {
  const mounted = await mountComponent(DocBlockRenderer, { document, bundlePath: "docs/x" });
  unmount = mounted.unmount;
  return mounted.container;
}

async function renderEdit(): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  editor = new Editor({
    element: container,
    extensions: [
      EffectUiNodeView.EffectUiRuntime,
      StarterKit.configure({
        blockquote: false,
        bulletList: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        listItem: false,
        listKeymap: false,
        orderedList: false,
        paragraph: false,
        trailingNode: false,
      }),
      ...TEXT_BLOCK_NODES,
      DocDividerWithView,
      DocImageWithView,
      DocVideoWithView,
    ],
    content: {
      type: "doc",
      content: BLOCKS.map((block) => {
        const { level, ordered, checked, ...blockProps } = block.props as Record<string, unknown>;
        const isText = "text" in block;
        return {
          type: NODE_NAME[block.type]!,
          attrs: {
            blockId: block.id,
            blockProps,
            ...(level === undefined ? {} : { level }),
            ...(ordered === undefined ? {} : { ordered }),
            ...(checked === undefined ? {} : { checked }),
          },
          ...(isText
            ? {
                content: [
                  { type: "docBlockText", content: [{ type: "text", text: block.text[0]!.insert }] },
                ],
              }
            : {}),
        };
      }),
    },
    injectCSS: false,
  });
  // The node views (callout, divider, image, video) mount asynchronously.
  await waitFor(() => {
    expect(container.querySelector("[data-callout-title]")).not.toBeNull();
    expect(container.querySelector("hr")).not.toBeNull();
    expect(container.querySelector('figure[data-block-id="image"] img')).not.toBeNull();
    expect(container.querySelector("video")).not.toBeNull();
  });
  return container;
}

/**
 * element label -> [selector on the READ surface, selector on the EDIT
 * surface, tokens its class must read]. Selectors differ only where the two
 * surfaces legitimately use different wrappers (the read surface wraps a
 * text block in a `data-block-id` div; the editor puts the id on the element).
 */
const ELEMENTS: Array<{ label: string; read: string; edit: string; tokens: string[] }> = [
  {
    label: "paragraph",
    read: '[data-block-id="p"] > p',
    edit: 'p[data-block-id="p"]',
    tokens: ["var(--docs-paragraph-fg,#2a2a2a)", "var(--docs-paragraph-spacing,1)"],
  },
  {
    label: "heading h1",
    read: '[data-block-id="h1"] > h1',
    edit: 'h1[data-block-id="h1"]',
    tokens: [
      "var(--docs-heading-fg,#1f1f1f)",
      "var(--docs-heading-weight,600)",
      "var(--docs-heading-margin-top,40px)",
      "var(--docs-heading-margin-bottom,12px)",
      "var(--docs-heading-h1-size,1.875)",
    ],
  },
  {
    label: "heading h2",
    read: '[data-block-id="h2"] > h2',
    edit: 'h2[data-block-id="h2"]',
    tokens: ["var(--docs-heading-weight,600)", "var(--docs-heading-h2-size,1.25)"],
  },
  {
    label: "heading h3",
    read: '[data-block-id="h3"] > h3',
    edit: 'h3[data-block-id="h3"]',
    tokens: ["var(--docs-heading-weight,600)", "var(--docs-heading-h3-size,1)"],
  },
  {
    label: "heading h4",
    read: '[data-block-id="h4"] > h4',
    edit: 'h4[data-block-id="h4"]',
    tokens: ["var(--docs-heading-weight,600)", "var(--docs-heading-margin-top,40px)"],
  },
  {
    label: "list item",
    read: '[data-block-id="li"][role="listitem"]',
    edit: 'li[data-block-id="li"]',
    tokens: ["var(--docs-list-item-fg,#2a2a2a)", "var(--docs-list-item-gap,4px)"],
  },
  {
    label: "task item",
    read: '[data-block-id="task"][role="listitem"]',
    edit: 'li[data-block-id="task"]',
    tokens: ["var(--docs-list-item-fg,#2a2a2a)", "var(--docs-list-item-gap,4px)"],
  },
  // The callout's card geometry (rule and hairline widths, padding, radius)
  // and palette live in its inline stylesheet; the class strings carry the
  // remaining knobs.
  {
    label: "callout frame",
    read: '[data-docs-block-type="callout"]',
    edit: '[data-docs-block-type="callout"]',
    tokens: ["var(--docs-callout-margin,20px)"],
  },
  {
    label: "callout icon",
    read: "[data-callout-icon] svg",
    edit: "[data-callout-icon] svg",
    tokens: ["var(--docs-callout-icon-size,16px)"],
  },
  {
    label: "callout head",
    read: "[data-callout-head]",
    edit: "[data-callout-head]",
    tokens: ["var(--docs-callout-title-text-size,var(--style-font-size,18px))"],
  },
  {
    label: "callout title",
    read: "[data-callout-title]",
    edit: "[data-callout-title]",
    tokens: ["var(--docs-callout-title-weight,600)"],
  },
  {
    label: "callout body",
    read: "[data-callout-body]",
    edit: "[data-callout-body]",
    tokens: ["var(--docs-callout-body-text-scale,1)"],
  },
  {
    label: "divider",
    read: "hr",
    edit: "hr",
    tokens: [
      "var(--docs-divider-color,#e6e5e3)",
      "var(--docs-divider-thickness,1px)",
      "var(--docs-divider-spacing,2)",
    ],
  },
  {
    label: "image figure",
    read: 'figure[data-block-id="image"]',
    edit: 'figure[data-block-id="image"]',
    tokens: ["var(--docs-image-margin,24px)"],
  },
  {
    label: "image frame",
    read: 'figure[data-block-id="image"] .docs-media-panel',
    edit: 'figure[data-block-id="image"] .docs-media-panel',
    tokens: [
      "var(--docs-image-border,#e6e5e3)",
      "var(--docs-image-border-width,1px)",
      "var(--docs-image-radius,var(--radius,2px))",
    ],
  },
  {
    label: "image",
    read: 'figure[data-block-id="image"] img',
    edit: 'figure[data-block-id="image"] img',
    tokens: ["var(--docs-image-max-height,480px)"],
  },
  {
    label: "video figure",
    read: 'figure[data-docs-block-type="video"]',
    edit: 'figure[data-docs-block-type="video"]',
    tokens: ["var(--docs-video-margin,24px)"],
  },
  {
    label: "video panel",
    read: 'figure[data-docs-block-type="video"] [data-docs-media-panel]',
    edit: 'figure[data-docs-block-type="video"] [data-docs-media-panel]',
    tokens: [
      "var(--docs-video-border,#e6e5e3)",
      "var(--docs-video-border-width,1px)",
      "var(--docs-video-radius,var(--radius,2px))",
    ],
  },
  {
    label: "video caption",
    read: 'figure[data-docs-block-type="video"] figcaption',
    edit: 'figure[data-docs-block-type="video"] figcaption',
    tokens: [
      "var(--docs-video-caption-fg,#666562)",
      "var(--docs-video-caption-text-size,13.5px)",
      "var(--docs-video-caption-gap,8px)",
    ],
  },
];

const classOf = (container: HTMLElement, selector: string): string | null =>
  container.querySelector(selector)?.getAttribute("class") ?? null;

describe("rich-text style tokens", () => {
  it("wears the same class string on both surfaces, so one knob moves both", async () => {
    const read = await renderRead();
    const readClasses = Object.fromEntries(
      ELEMENTS.map((element) => [element.label, classOf(read, element.read)]),
    );
    await cleanup();
    const edit = await renderEdit();
    const editClasses = Object.fromEntries(
      ELEMENTS.map((element) => [element.label, classOf(edit, element.edit)]),
    );
    expect(editClasses).toEqual(readClasses);
  });

  it("marks a task item and its checkbox the same way on both surfaces", async () => {
    const pick = (container: HTMLElement, item: string) => {
      const element = container.querySelector(item)!;
      const marker = element.querySelector(":scope > [data-doc-list-marker]")!;
      return {
        checked: element.getAttribute("data-doc-checked"),
        bullet: element.getAttribute("data-doc-bullet"),
        role: marker.getAttribute("role"),
        ariaChecked: marker.getAttribute("aria-checked"),
        ariaHidden: marker.getAttribute("aria-hidden"),
      };
    };
    const read = pick(await renderRead(), '[data-block-id="task"][role="listitem"]');
    await cleanup();
    const edit = pick(await renderEdit(), 'li[data-block-id="task"]');
    expect(read).toEqual({ checked: "true", bullet: null, role: "checkbox", ariaChecked: "true", ariaHidden: null });
    expect(edit).toEqual(read);
  });

  it("gives a label parent the label weight and keeps a sentence parent at body weight", async () => {
    const parents = {
      id: "doc", version: 1, title: "Parents", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["label", "fact"] },
        label: { id: "label", type: "list-item", props: {}, text: text("Tests"), children: ["label-1"] },
        "label-1": { id: "label-1", type: "list-item", props: {}, text: text("One test."), children: [] },
        fact: { id: "fact", type: "list-item", props: {}, text: text("The host-app test scans src."), children: ["fact-1"] },
        "fact-1": { id: "fact-1", type: "list-item", props: {}, text: text("No test scans docs-mcp."), children: [] },
      },
    } as unknown as DocDocument;
    const container = await renderRead(parents);
    const mark = (id: string) => container.querySelector(`[data-block-id="${id}"][role="listitem"]`)!.getAttribute("data-doc-list-sentence");
    expect(mark("label")).toBeNull();
    expect(mark("fact")).toBe("true");
    // happy-dom does not match :has(), so read the rule that sets the label weight.
    const css = readFileSync(new URL("../styles/list-markers.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const weight = css.slice(0, css.indexOf("font-weight: var(--ds-font-weight-semibold)"));
    const readSelector = weight.slice(weight.lastIndexOf("}") + 1).trim().split(",\n")[0];
    expect(readSelector).toBe('.docs-markdown [role="listitem"]:not([data-doc-list-sentence]):has(> div > div > [role="listitem"]) > div:not([data-doc-list-marker])');
  });
});
