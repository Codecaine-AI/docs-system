import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

// The edit lock. A host turns editing off with tiptap's `setEditable(false)`
// (DocEditorSession.setEditable), for example while an agent writes the doc.
// The doc stays in the DOM and the accessibility tree, readable, selectable
// and scrollable. Nothing the user does may change it.
//
// Premise: every change to the editor's doc is a ProseMirror transaction, and
// the state takes a transaction only after each plugin's `filterTransaction`
// let it through (`EditorState.applyTransaction`, which `view.dispatch`, every
// tiptap command and chain, and `setContent` end in). So one filter refuses
// every doc change of a locked editor at one place, whatever started it: a
// key, an IME, a paste or a drop, a task checkbox, a node view's attr write, a
// menu still on screen, an upload that finishes late, undo.
//
// The only doc changes a locked editor takes are the ones the host makes on
// purpose, marked with HOST_WRITE: a reload of the server's doc, the server's
// normalization of a save, and the removal of an IME composition's provisional
// text when the lock lands.

/** Transaction meta of a doc change the host makes on purpose. A locked editor takes no other doc change. */
export const HOST_WRITE = "docHostWrite";

/** Marks a transaction as the host's own write. */
export const asHostWrite = (tr: Transaction): Transaction => tr.setMeta(HOST_WRITE, true);

/** Whether the editor is locked: its host turned editing off. */
export const isLocked = (editor: Editor): boolean => !editor.options.editable;

const editLockPluginKey = new PluginKey("docEditLock");

// The doc as it was when each view's IME composition started. A composition's
// provisional text is in the doc while the user still chooses it, so the lock
// needs the doc from before it.
const compositionStarts = new WeakMap<EditorView, PMNode>();

/**
 * The lock itself: add it to an editor's extensions and `setEditable(false)`
 * refuses every doc change that is not a host write.
 */
export const DocEditLock = Extension.create({
  name: "docEditLock",

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: editLockPluginKey,
        filterTransaction: (tr) => !isLocked(editor) || !tr.docChanged || tr.getMeta(HOST_WRITE) === true,
        props: {
          handleDOMEvents: {
            compositionstart: (view) => {
              compositionStarts.set(view, view.state.doc);
              return false;
            },
            compositionend: (view) => {
              compositionStarts.delete(view);
              return false;
            },
          },
        },
      }),
    ];
  },
});

/** Forgets the composition's start: the host replaced the doc under it. */
export const forgetComposition = (editor: Editor): void => {
  compositionStarts.delete(editor.view);
};

/**
 * Cancels the IME composition in progress, if there is one: the browser ends
 * its IME session and the provisional text leaves the doc, which goes back to
 * what it was when the composition started. A composition is not an edit until
 * the user commits it, so text the lock interrupts is never saved.
 */
export function cancelComposition(editor: Editor): void {
  const view = editor.view;
  const start = compositionStarts.get(view);
  compositionStarts.delete(view);
  if (start === undefined || !view.composing) return;
  // Losing focus ends the browser's IME session. It leaves the provisional text in the DOM.
  view.dom.blur();
  const doc = view.state.doc;
  const from = start.content.findDiffStart(doc.content);
  const ends = from === null ? null : start.content.findDiffEnd(doc.content);
  if (from === null || !ends) return;
  // The two docs share text on both sides of the change: keep the ends past its start.
  const overlap = Math.max(0, from - Math.min(ends.a, ends.b));
  const tr = view.state.tr;
  try {
    tr.replace(from, ends.b + overlap, start.slice(from, ends.a + overlap));
  } catch {
    tr.replaceWith(0, doc.content.size, start.content);
  }
  // Not an undo step, and not an edit for the save loop.
  view.dispatch(asHostWrite(tr).setMeta("addToHistory", false).setMeta("preventUpdate", true));
}
