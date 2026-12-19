// Mounts the Effect UI DocEditor in happy-dom for the editor's behavior tests,
// with the prop bag the React editor took: callbacks become the `host` object
// and the events, as a host maps them.
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { Editor } from "@tiptap/core";
import { Effect, Exit, Scope } from "effect";
import type { DocsClient } from "../../client";
import type { DocBlockSaveResult } from "../../render/doc-block-view";
import { DocEditor, type DocEditorEvents, type DocEditorProps, type DocEditorSaveState } from "../DocEditor";
import type { DocEditorHost } from "../doc-editor-session";
import type { DocEditorNodeViewContextValue } from "../views/node-view-context";

export type EditorOptions = {
  document: DocDocument;
  onApplyOps: (ops: DocOp[]) => Promise<DocBlockSaveResult>;
  client?: DocsClient | null;
  projectId?: string | null;
  documentPath?: string | null;
  autoSave?: boolean;
  autoSaveDelayMs?: number;
  changedBlockIds?: ReadonlySet<string>;
  context?: DocEditorNodeViewContextValue;
  onReloadDoc?: () => void;
  onSaveStateChange?: (state: DocEditorSaveState) => void;
  onEditorReady?: (editor: Editor) => void;
  flushRef?: { current: (() => Promise<void>) | null };
  locked?: boolean;
};

export interface MountedEditor {
  readonly container: HTMLElement;
  /** The editor, once the Mount made it. */
  readonly editor: () => Editor | null;
  /** New props, as a React host's rerender gave them. Waits for the render. */
  readonly rerender: (next: Partial<EditorOptions>) => Promise<void>;
  readonly unmount: () => Promise<void>;
}

const mounted = new Set<MountedEditor>();
let keys = 0;
const NO_CONTEXT: DocEditorNodeViewContextValue = {};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Mounts DocEditor in a new element of the test document. `unmountAll` in `afterEach` removes it. */
export async function mountEditor(initial: EditorOptions): Promise<MountedEditor> {
  let options = initial;
  let editor: Editor | null = null;
  const host: DocEditorHost = {
    applyOps: (ops) => options.onApplyOps(ops),
    onEditorReady: (instance) => {
      editor = instance;
      options.onEditorReady?.(instance);
    },
    ...(initial.flushRef ? { flushRef: initial.flushRef } : {}),
  };
  const propsOf = (current: EditorOptions): DocEditorProps => ({
    document: current.document,
    projectId: current.projectId ?? null,
    documentPath: current.documentPath ?? null,
    autoSave: current.autoSave ?? false,
    autoSaveDelayMs: current.autoSaveDelayMs ?? null,
    changedBlockIds: current.changedBlockIds ?? null,
    context: current.context ?? NO_CONTEXT,
    client: current.client ?? null,
    host,
    canReload: current.onReloadDoc !== undefined,
    ...(current.locked === undefined ? {} : { locked: current.locked }),
  });
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  const root = await Effect.runPromise(
    Scope.provide(
      BrowserHost.mountEffect(DocEditor, propsOf(options), container, {
        head: false,
        key: `doc-editor-test-${++keys}`,
        onEmit: (event: DocEditorEvents) => {
          if (event._tag === "SaveStateChanged") options.onSaveStateChange?.(event.state);
          else options.onReloadDoc?.();
        },
      }) as Effect.Effect<Renderer.Root<unknown, never, DocEditorProps>, never, Scope.Scope>,
      scope,
    ),
  );
  await settle();
  let open = true;
  const self: MountedEditor = {
    container,
    editor: () => editor,
    rerender: async (next) => {
      options = { ...options, ...next };
      root.setProps(propsOf(options));
      await settle();
    },
    unmount: async () => {
      if (!open) return;
      open = false;
      mounted.delete(self);
      await Effect.runPromise(Scope.close(scope, Exit.void));
      container.remove();
    },
  };
  mounted.add(self);
  return self;
}

/** Unmounts every editor a test mounted. */
export async function unmountAll(): Promise<void> {
  for (const editor of [...mounted]) await editor.unmount();
}
