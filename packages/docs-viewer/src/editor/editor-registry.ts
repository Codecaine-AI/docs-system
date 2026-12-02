import type { Editor } from "@tiptap/core";
import { Context, Layer } from "effect";

// The live editors of the DocEditor mounts, by session id. The tiptap Editor
// lives in DocEditor's AttachDocEditor Mount, never in a Model, so a Command
// or a menu's Mount finds it here by the session id the Model keeps, as the
// node views find their editor through EditorBridge.

/** What a DocEditor Mount registers: its editor, and the session that saves it. */
export interface RegisteredEditor {
  readonly editor: Editor;
}

/** The registered editors by session id. A session registers while its Mount lives. */
export class DocEditorRegistry extends Context.Service<DocEditorRegistry, Map<string, RegisteredEditor>>()(
  "DocEditor/DocEditorRegistry",
) {
  /** One registry per Env: DocEditor provides it, and the menus below it read the same one. */
  static readonly layer = Layer.sync(this, () => new Map<string, RegisteredEditor>());
}

/** The live editor of a session, or undefined once its Mount closed. */
export const liveEditor = (registry: Map<string, RegisteredEditor>, session: string): Editor | undefined => {
  const editor = registry.get(session)?.editor;
  return editor === undefined || editor.isDestroyed ? undefined : editor;
};
