import { describe, expect, it } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { mountComponent } from "../../effect-ui/testing/mount";
import type { DocView } from "../../effect-ui/view";
import { OutlineList } from "../outline/OutlineList";
import { deriveDocOutline } from "../outline/outline-model";
import { one } from "./events";

// A host for the view function: its click messages come back as the host's events.
const HostMessage = UiSchema.TaggedEnum({ SelectedSection: { blockId: Schema.String } });
type HostMessage = typeof HostMessage.Type;
const HostView = Schema.declare((value: unknown): value is (h: Html.H<HostMessage>) => DocView<HostMessage> => typeof value === "function");
const Host = Html.component({ name: "Host", props: Schema.Struct({ view: HostView }), model: Schema.Null, message: HostMessage, events: HostMessage }).make({
  init: () => null,
  update: { SelectedSection: ($, message) => $.emit(message) },
  view: (h) => h.div.children(h.props.view(h)),
});

function fixtureDoc(): DocDocument {
  return {
    schemaVersion: 1,
    id: "outline-fixture",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["intro", "h1", "h3"] },
      intro: { id: "intro", type: "paragraph", props: {}, children: [] },
      h1: {
        id: "h1",
        type: "heading",
        props: { level: 1 },
        text: [{ insert: "Getting " }, { insert: "started" }],
        children: ["h2", "empty"],
      },
      h2: {
        id: "h2",
        type: "heading",
        props: { level: 2 },
        text: [{ insert: "Install" }],
        children: [],
      },
      empty: {
        id: "empty",
        type: "heading",
        props: { level: 2 },
        text: [{ insert: "  " }],
        children: [],
      },
      h3: {
        id: "h3",
        type: "heading",
        props: { level: 3 },
        text: [{ insert: "Advanced" }],
        children: [],
      },
    },
  };
}

describe("deriveDocOutline", () => {
  it("returns H1/H2 headings in document order with delta text labels", () => {
    expect(deriveDocOutline(fixtureDoc())).toEqual([
      { blockId: "h1", label: "Getting started", depth: 1 },
      { blockId: "h2", label: "Install", depth: 2 },
      { blockId: "empty", label: "Untitled section", depth: 2 },
    ]);
  });

  it("filters headings above the requested maximum level", () => {
    expect(deriveDocOutline(fixtureDoc(), { maxLevel: 3 }).map((section) => section.blockId)).toEqual([
      "h1",
      "h2",
      "empty",
      "h3",
    ]);
  });
});

describe("OutlineList", () => {
  it("marks the active section and selects a section when it is clicked", async () => {
    const mounted = await mountComponent(Host, {
      view: (h: Html.H<HostMessage>) =>
        OutlineList(h, {
          sections: [
            { blockId: "h1", label: "Getting started", depth: 1 },
            { blockId: "h2", label: "Install", depth: 2 },
          ],
          activeBlockId: "h1",
          onSelectSection: (blockId) => HostMessage.SelectedSection({ blockId }),
        }),
    });
    const root = mounted.container;

    const active = one(root, 'button[title="Getting started"]');
    expect(one(root, 'nav[aria-label="Document outline"]')).toBeTruthy();
    expect(active.textContent).toBe("Getting started");
    expect(active.getAttribute("aria-current")).toBe("location");
    expect(active.getAttribute("data-block-id")).toBe("h1");
    expect(active.getAttribute("style")).toContain("--docs-outline-depth:1");
    expect(one(root, 'button[title="Install"]').hasAttribute("aria-current")).toBe(false);

    one<HTMLButtonElement>(root, 'button[title="Install"]').click();
    await mounted.settle();
    expect(mounted.emitted).toEqual([HostMessage.SelectedSection({ blockId: "h2" })]);
    await mounted.unmount();
  });
});
