import { afterEach, expect, it } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { Selection } from "@tiptap/pm/state";
import { asHostWrite } from "../core/edit-lock";
import { mountEditor, unmountAll } from "./doc-editor-harness";

// The edit lock at its owner: the editor's own filter (core/edit-lock.ts).
// The browser check of docs-publish covers what a host sees through `setEditable`.

const doc: DocDocument = {
  schemaVersion: 1,
  id: "lock",
  title: "Lock",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Hello" }], children: [] },
  },
};

afterEach(unmountAll);

it("a locked editor refuses a doc change from any command, takes a host write, and edits again once unlocked", async () => {
  const saved: DocOp[][] = [];
  const mounted = await mountEditor({
    document: doc,
    onApplyOps: async (ops) => {
      saved.push(ops);
      return { ok: true };
    },
  });
  const editor = mounted.editor();
  if (editor === null) throw new Error("The editor did not mount");
  const end = () => Selection.atEnd(editor.state.doc).from;
  const text = () => editor.state.doc.textContent;

  editor.setEditable(false);
  editor.commands.insertContentAt(end(), " typed");
  editor.view.dispatch(editor.state.tr.insertText(" dispatched", end()));
  editor.commands.setContent({ type: "doc", content: [] });
  expect(text()).toBe("Hello");

  editor.view.dispatch(asHostWrite(editor.state.tr.insertText(" from the server", end())));
  expect(text()).toBe("Hello from the server");

  editor.setEditable(true);
  editor.commands.insertContentAt(end(), " and me");
  expect(text()).toBe("Hello from the server and me");
  expect(saved).toEqual([]);
});
