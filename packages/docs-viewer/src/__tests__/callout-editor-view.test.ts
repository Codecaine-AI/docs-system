import { afterEach, expect, test } from "bun:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TEXT_BLOCK_NODES } from "../editor/core/schema";
import { EffectUiRuntime } from "../editor/views/effect-ui-node-view";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = "";
});

/** Waits until `read` passes: the node views mount on the editor's runtime, after the editor renders. */
const until = async (read: () => boolean) => {
  for (let i = 0; i < 100 && !read(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(read()).toBe(true);
};

test("Callout editor shares the styled title and icon while body edits and undo preserve metadata", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  editor = new Editor({
    element: container,
    extensions: [
      StarterKit.configure({ blockquote: false, bulletList: false, codeBlock: false, heading: false, horizontalRule: false, listItem: false, listKeymap: false, orderedList: false, paragraph: false, trailingNode: false }),
      EffectUiRuntime,
      ...TEXT_BLOCK_NODES,
    ],
    content: { type: "doc", content: [{ type: "docCallout", attrs: { blockId: "callout-1", blockProps: { tone: "warning", title: "Check before saving", kind: "Requirement" } }, content: [{ type: "docBlockText", content: [{ type: "text", text: "Keep this body.", marks: [{ type: "bold" }] }] }] }] },
    injectCSS: false,
  });
  const view = editor.view;
  await until(() => container.querySelector("[data-callout-title]")?.textContent === "Check before saving");
  expect(container.querySelector('[data-callout-tone="warning"]')).not.toBeNull();
  expect(container.querySelector("[data-callout-label]")?.textContent).toBe("Requirement");
  // One editing host: the body is not a contenteditable island; only the head is furniture.
  expect(container.querySelector("[data-node-view-content]")?.closest('[contenteditable="true"]')).toBe(view.dom);
  expect(container.querySelector("[data-callout-head]")?.getAttribute("contenteditable")).toBe("false");
  // The editable body sits in the card's body, where the read surface puts the markdown.
  expect(container.querySelector("[data-callout-body] [data-node-view-content] strong")?.textContent).toBe("Keep this body.");
  editor.commands.insertContentAt(2, "New ");
  expect(editor.getText()).toContain("New Keep this body.");
  editor.commands.undo();
  expect(editor.getText()).toContain("Keep this body.");
  expect(editor.getText()).not.toContain("New ");
  expect(editor.getJSON().content![0]!.attrs!["blockProps"]).toEqual({ tone: "warning", title: "Check before saving", kind: "Requirement" });
  expect(editor.getHTML()).toContain("data-block-props");
  expect(editor.getHTML()).not.toContain("Check before saving</");
  editor.commands.updateAttributes("docCallout", { blockProps: { tone: "success", title: "Saved", kind: "Requirement" } });
  await until(() => container.querySelector("[data-callout-title]")?.textContent === "Saved");
  expect(container.querySelector('[data-callout-tone="success"]')).not.toBeNull();
});
