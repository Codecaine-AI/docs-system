import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";

/**
 * The meta a host change sets on its transaction, so the lock lets it through: a reseed from the
 * server, or the save path's own normalization. A person's edit never sets it.
 */
export const DOC_LOCK_HOST_CHANGE = "docLockHostChange";

const docLockKey = new PluginKey("docLock");

/** Whether the lock lets `tr` through: it changes nothing in the doc, or the host made it. */
export const passesDocLock = (tr: Transaction, locked: boolean): boolean =>
  !locked || !tr.docChanged || tr.getMeta(DOC_LOCK_HOST_CHANGE) === true;

/**
 * The write fence of a locked editor. While `isLocked()` answers true, every transaction that
 * changes the doc is refused, whatever sent it: typing, paste, a drop, undo, a node view's
 * control. Selection-only transactions still apply, so selection and copy work.
 */
export const DocLock = Extension.create<{ isLocked: () => boolean }>({
  name: "docLock",
  addOptions: () => ({ isLocked: () => false }),
  addProseMirrorPlugins() {
    const { isLocked } = this.options;
    return [new Plugin({ key: docLockKey, filterTransaction: (tr) => passesDocLock(tr, isLocked()) })];
  },
});
