"use client";

import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";

/**
 * Typing while an atom block (a chart, a state shape, an image) is selected
 * must never replace it. ProseMirror's default replaces the selected node
 * with the schema's first text block that fits, a code block here, so one
 * stray click and a keystroke deleted the block. Instead the atom stays and
 * the typed text starts a new paragraph after it.
 */
export const DocAtomTyping = Extension.create({
  name: "docAtomTyping",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("docAtomTyping"),
        props: {
          handleTextInput(view, _from, _to, text) {
            const { selection, schema } = view.state;
            if (text.length === 0 || !(selection instanceof NodeSelection)) return false;
            const node = selection.node;
            if (!node.isAtom || !node.isBlock) return false;
            const paragraph = schema.nodes.docParagraph!.create(
              { blockId: null, blockProps: {} },
              schema.nodes.docBlockText!.create(null, schema.text(text)),
            );
            const insertAt = selection.to;
            const tr = view.state.tr.insert(insertAt, paragraph);
            // insertAt + 2 enters the paragraph and its docBlockText wrapper; the text follows.
            tr.setSelection(TextSelection.create(tr.doc, insertAt + 2 + text.length));
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
