import { afterEach, describe, expect, it } from "bun:test";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect";
import DocTargetingLayer, {
  DocTargetingLayerEvents,
  type DocTargetingLayerProps,
} from "../annotate/doc-targeting-layer";
import { mountComponent, type Mounted } from "../effect-ui/testing/mount";
import { flatView, type DocView } from "../effect-ui/view";

// A root cannot place slots, so the layer mounts under a host that fills its `children` slot
// and passes its events on.
type Body = (h: Html.H<never>) => DocView<never>;
const HostProps = Schema.Struct({
  layer: Schema.declare((value: unknown): value is DocTargetingLayerProps => typeof value === "object" && value !== null),
  body: Schema.declare((value: unknown): value is Body => typeof value === "function"),
});
type HostProps = typeof HostProps.Type;
const HostMessage = UiSchema.TaggedEnum({ ForwardedLayer: { event: DocTargetingLayerEvents } });
const Host = Html.component({
  name: "Host",
  props: HostProps,
  model: Schema.Null,
  message: HostMessage,
  events: DocTargetingLayerEvents,
}).make({
  init: () => null,
  update: { ForwardedLayer: ($, { event }) => $.emit(event) },
  view: (h) =>
    DocTargetingLayer(h, {
      props: h.props.layer,
      slots: { children: flatView(h.props.body(h as unknown as Html.H<never>)) as ReadonlyArray<string> },
      onEmit: (event) => HostMessage.ForwardedLayer({ event }),
    }),
});

const mounts: Array<Mounted<HostProps, DocTargetingLayerEvents>> = [];
const mount = async (layer: DocTargetingLayerProps, body: Body) => {
  const mounted = await mountComponent<HostProps, DocTargetingLayerEvents>(Host, { layer, body });
  mounts.push(mounted);
  return mounted;
};

afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
  window.getSelection()?.removeAllRanges();
});

const byText = (text: string): HTMLElement =>
  Array.from(document.querySelectorAll<HTMLElement>("body *")).find(
    (element) => element.textContent === text && element.children.length === 0,
  )!;
const click = (element: Element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const mouseMove = (element: Element) => element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
const mouseLeave = (element: Element) => element.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));

const bundleDoc: DocDocument = {
  schemaVersion: 1,
  id: "doc-1",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["para-1", "call-1"] },
    "para-1": {
      id: "para-1",
      type: "paragraph",
      props: {},
      text: [{ insert: "Hello targeting" }],
      children: [],
    },
    "call-1": {
      id: "call-1",
      type: "callout",
      props: { kind: "Decision", title: "Pick the layer" },
      text: [{ insert: "We extract it." }],
      children: [],
    },
  },
};

describe("DocTargetingLayer (source/MDX mode)", () => {
  it("pinpoint click opens the built-in toolbar and creates a delete annotation", async () => {
    const mounted = await mount(
      { mode: "pinpoint", content: "A paragraph to target.", contentHash: "hash-1", documentPath: "docs/a.mdx" },
      (h) => h.p.children("A paragraph to target."),
    );

    click(byText("A paragraph to target."));
    await mounted.settle();

    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeTruthy();
    expect(byText("Paragraph")).toBeTruthy();
    click(document.querySelector('[aria-label="Mark for deletion"]')!);
    await mounted.settle();

    const created = mounted.emitted.filter((event) => event._tag === "RequestedCreateAnnotation");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      input: {
        intent: "delete",
        body: "Delete this selection.",
        resolution_target: "agent",
        anchor: {
          document_path: "docs/a.mdx",
          content_hash: "hash-1",
          text_quote: "A paragraph to target.",
          target_kind: "block",
          target: { kind: "block", block_type: "paragraph" },
        },
      },
    });
    // Toolbar submit clears the ring.
    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeNull();
  });

  it("pinpoint click ignores a non-collapsed selection outside the targeting layer", async () => {
    const outside = document.createElement("p");
    outside.textContent = "Unrelated selection.";
    document.body.prepend(outside);
    const mounted = await mount(
      {
        mode: "pinpoint",
        content: "Target this paragraph.",
        contentHash: "hash-outside-selection",
        documentPath: "docs/outside-selection.mdx",
      },
      (h) => h.p.children("Target this paragraph."),
    );

    const range = document.createRange();
    range.selectNodeContents(outside);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    expect(selection.isCollapsed).toBe(false);

    click(byText("Target this paragraph."));
    await mounted.settle();

    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeTruthy();
    expect(byText("Paragraph")).toBeTruthy();
    outside.remove();
  });

  it("hovering in pinpoint mode outlines the block and shows the label chip", async () => {
    const mounted = await mount(
      { mode: "pinpoint", content: "Hover me now.", contentHash: "hash-2", documentPath: "docs/b.mdx" },
      (h) => h.p.children("Hover me now."),
    );

    const paragraph = byText("Hover me now.");
    mouseMove(paragraph);
    await mounted.settle();

    expect(paragraph.classList.contains("docs-target-hovered")).toBe(true);
    const chip = document.querySelector('[data-docs-target-overlay-label="hover"]');
    expect(chip?.textContent).toBe("paragraph: Hover me now.");

    mouseLeave(paragraph.parentElement!);
    await mounted.settle();
    expect(paragraph.classList.contains("docs-target-hovered")).toBe(false);
  });

  it("the toolbar's Add annotation opens the change-request popover, which submits the trimmed body", async () => {
    const mounted = await mount(
      { mode: "pinpoint", content: "Annotate me.", contentHash: "hash-3", documentPath: "docs/c.mdx" },
      (h) => h.p.children("Annotate me."),
    );

    click(byText("Annotate me."));
    await mounted.settle();
    click(document.querySelector('[aria-label="Add annotation"]')!);
    await mounted.settle();

    expect(document.querySelector('[aria-label="Add annotation"]')).toBeNull();
    const textarea = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!;
    expect(textarea.placeholder).toBe("Add an annotation...");
    textarea.value = "  Make it shorter.  ";
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    await mounted.settle();
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
    await mounted.settle();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const created = mounted.emitted.filter((event) => event._tag === "RequestedCreateAnnotation");
    expect(created).toMatchObject([
      { input: { intent: "change_request", body: "Make it shorter.", anchor: { text_quote: "Annotate me." } } },
    ]);
  });
});

describe("DocTargetingLayer (bundle mode)", () => {
  const bundleBody: Body = (h) => [
    // Mirrors the block-registry wrapper attributes DocBlockRenderer emits.
    h.div
      .attrs({
        "data-doc-block": "paragraph",
        "data-block-id": "para-1",
        "data-docs-target": "true",
        "data-docs-target-type": "paragraph",
      })
      .children("Hello targeting"),
    h.section
      .attrs({
        "data-doc-block": "callout",
        "data-block-id": "call-1",
        "data-docs-target": "true",
        "data-docs-target-type": "callout",
      })
      .children("Pick the layer We extract it."),
  ];
  const bundleProps = (props?: Partial<DocTargetingLayerProps>): DocTargetingLayerProps => ({
    mode: "pinpoint",
    contentHash: "doc-hash-1",
    documentPath: "docs/10-guide",
    document: bundleDoc,
    ...props,
  });

  it("hover chips use the block registry descriptor label and real block ids", async () => {
    const mounted = await mount(bundleProps({ reportsTargets: true }), bundleBody);

    const callout = document.querySelector('[data-block-id="call-1"]')!;
    mouseMove(callout);
    await mounted.settle();

    expect(callout.classList.contains("docs-target-hovered")).toBe(true);
    const chip = document.querySelector('[data-docs-target-overlay-label="hover"]');
    expect(chip?.textContent).toBe("Callout: Pick the layer We extract it.");

    click(callout);
    await mounted.settle();
    const selected = mounted.emitted.flatMap((event) => (event._tag === "PickedTarget" ? [event.target] : []));
    expect(selected).toHaveLength(1);
    expect(selected[0]!.label).toBe("Callout: Pick the layer We extract it.");
    expect(selected[0]!.anchor.block_id).toBe("call-1");
    expect(selected[0]!.anchor.target).toMatchObject({
      kind: "block",
      block_id: "call-1",
      block_type: "callout",
    });
    // The host owns the composer: no built-in toolbar.
    expect(document.querySelector('[aria-label="Mark for deletion"]')).toBeNull();
  });

  it("controlled selectedTargetId drives the ring; null clears it; dangling ids render none", async () => {
    const mounted = await mount(bundleProps({ selectedTargetId: "para-1" }), bundleBody);
    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeTruthy();
    expect(
      document.querySelector('[data-docs-target-overlay-label="selected"]')?.textContent,
    ).toBe("Paragraph");

    await mounted.setProps({ layer: bundleProps({ selectedTargetId: null }), body: bundleBody });
    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeNull();

    await mounted.setProps({ layer: bundleProps({ selectedTargetId: "gone-block" }), body: bundleBody });
    // Dangling: no crash, no ring.
    expect(document.querySelector('[data-docs-target-overlay="selected"]')).toBeNull();
  });
});
