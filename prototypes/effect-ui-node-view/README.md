# EffectUiNodeView prototype

A test-only prototype for the Effect 4 and Effect UI port of the docs-viewer editor. It renders an Effect UI component inside a ProseMirror node view through `@tiptap/core`, and a Playwright check in a real browser proves it. Nothing in docs-system imports it, and it is not a root workspace.

## What it proves

| Test | What it checks |
|---|---|
| `nodeview.spec.ts` | Mount, update without remount, and unmount. After 51 insert and delete cycles, the DOM nodes, listeners, open Scopes and live fibers are back to the start. A NodeSelection, an outside transaction, and typing around the node work. A click on an inner button reaches its Effect handler and leaves the editor selection alone. |
| `writeback.spec.ts` | The component writes its attrs back through one editor transaction (`WriteNodeAttrs`, a `Command.Service`). Undo and redo work, and each write is its own undo step. |
| `bad-attrs.spec.ts` | Attrs that do not decode show a fallback view and log a `NodeAttrsDecodeError`. The editor never throws. |
| `content.spec.ts` | A node with editable content, like a callout. ProseMirror keeps the body (contentDOM), and Effect UI draws the chrome. The `PlaceContent` mount puts the body in its element. Typing, Enter, selection and undo work in the body. |
| `runtime.spec.ts` | One `ManagedRuntime` per editor, built once from the host's Layer (`EffectUiRuntime`). It times 100 node starts against a plain-DOM node view. |
| `mixed.spec.ts` | One editor, hosted by React through `useEditor` and `EditorContent`, holds a `ReactNodeViewRenderer` node and an `EffectUiNodeView` node. Both work, and unmounting the app closes every Scope and disposes the runtime. |

The module is `src/EffectUiNodeView.ts`. The test page is in `page/`. The stopEvent and ignoreMutation choices are explained in the module's comments.

## Pins

effect 4.1.6, `@effect/ui` 0.0.0-9a74c82 (from the stack-port release tarballs), vite 8.3.6, TypeScript 7.0.2. The editor versions match the codecaine/core lock: `@tiptap/*` 3.29.2, react and react-dom 19.2.3.

## Run it

From this folder:

1. `./setup.sh` downloads the Effect UI tarballs into `.mirror/` with `gh` and checks each sha256 against `mirror.sha256`.
2. `bun install`
3. `bun run typecheck`
4. `bun run check` starts vite on port 4701 and runs the Playwright check.

The check uses a Chromium already on disk: `PLAYWRIGHT_CHROMIUM`, or the chromium-1248 build in the Playwright cache. On a machine with no node, the scripts run under `bun --bun`.
