# Effect UI in docs-viewer

The shared shape of the Effect UI port of docs-viewer. Use these helpers. Do not make copies.

## 1. Shared helpers

| Need | Name | File |
|---|---|---|
| The type a view function or a `render` returns | `DocView<M>` (one item or a flat list), `DocNode<M>` (one item) | `src/effect-ui/view.ts` |
| Several views as one flat list | `flatView(a, b, c)` | `src/effect-ui/view.ts` |
| A root of sibling nodes with no wrapper element | `Fragment(h, { slots: { children: [a, b] } })` | `src/effect-ui/view.ts` |
| An attribute bag for `.attrs(...)` | `ViewAttrs` | `src/effect-ui/view.ts` |
| A lucide icon | `ChevronRightIcon(h, { class: "size-4" })`, 49 icons | `src/effect-ui/icons.ts` |
| A new lucide icon | `LucideIcon(name, shapes)` | `src/effect-ui/icon.ts` |
| Inline delta spans | `DeltaSpans(h, text, { wholeChipMaxChars })` | `src/render/delta-spans.ts` |
| Markdown as nodes | `MarkdownContent(h, markdown)` | `src/render/markdown.ts` |
| One element from a React-style prop bag | `El(h, "div", { key, className, "data-x": 1 }, ...children)` | `src/render/descriptor-helpers.ts` |
| A block's data attributes | `h.div.key(block.id).attrs(blockAttrs(block))` | `src/render/descriptor-helpers.ts` |
| The invalid-block card | `InvalidBlockPlaceholder(h, block, ctx, label)` | `src/render/descriptor-helpers.ts` |
| Mono break points | `MonoBreaks(h, text)`, `ChipBreaks(h, text)`, `ListChipBreaks(h, text)` | `src/components/mono-breaks.ts` |
| A name with a tooltip | `DescribedName(h, { id, name, tip, children, nameAttrs, tipAttrs, focusable })` | `src/components/described-name.ts` |
| A disclosure | `DisclosureChevron(h)`, and `h.details.onMount(SyncDisclosureExpanded())` | `src/components/disclosure.ts` |
| Side notes under their rows | `MeasureNotesBelow({ below, crowded })` (a Mount, see the file comment) | `src/components/notes-below.ts` |
| Design-system controls | `Button(h, { variant, size, class })`, `Input(h, { class })`, `Textarea(h, { class })` | `src/ui/*.ts` |
| The embed fallback cards | `CanvasEmbedUnavailable(h, { title, src })`, `SequenceEmbedUnavailable` | `src/render/embed-unavailable.ts` |

Rules for every view function:

- Name it in CapitalCase and take `h: Html.H<M>` first. The old names changed: `renderDeltaSpans` is `DeltaSpans`, `monoBreaks` is `MonoBreaks`, `chipBreaks` is `ChipBreaks`, `listChipBreaks` is `ListChipBreaks`, `el` is `El`, `invalidBlockPlaceholder` is `InvalidBlockPlaceholder`.
- Attribute names are DOM names: `class`, `tabindex`, `stroke-width`. A boolean `data-*` or `aria-*` value is the text `"true"`.
- A list inside a list is not a view. Pass each view to `.children(a, b)` as its own argument, or join them with `flatView`.
- Key a list row with `.key(id)`. Static inline content, such as text pieces and `<wbr>`, takes no key: build it in a `for` loop.
- The Button, Input, Textarea and icon helpers return a builder. Chain `.attr`, `.on` and `.children` on it.
- Two lucide-react names are aliases: `AlertTriangleIcon` is `TriangleAlertIcon`, and `CheckCircle2Icon` is `CircleCheckIcon`.

## 2. How a block descriptor renders

`DocBlockDescriptor.render` is `(h, block, ctx) => DocView<M>` (`DocBlockRender` in `src/render/block-registry.ts`). Every `ctx` function takes `h` first: `ctx.renderText(h, block.text)`, `ctx.renderChildren(h, block)`, `ctx.renderMarkdown(h, markdown)`, `ctx.renderCanvas?.(h, input)`, `ctx.renderSequence?.(h, input)`. `ctx.resolveAssetSrc` and `ctx.appEmbeds` did not change.

```ts
export const paragraphDescriptor: DocBlockDescriptor = {
  type: "paragraph",
  targetKind: "paragraph",
  label: "Paragraph",
  agentDescription: "A paragraph of rich text (delta spans).",
  patchOps: TEXT_OPS,
  render: (h, block, ctx) =>
    h.div.key(block.id).attrs(blockAttrs(block)).children(
      h.p.class(PARAGRAPH_CLASSES).children(ctx.renderText(h, block.text)),
      ctx.renderChildren(h, block),
    ),
};
```

- Key the block's own element with `block.id`.
- A block with no state is a view function. A block with state (`useState`, a timer, a measured element) is a component: declare it as a child with `key: block.id`, as in `ImageViewer(h, { key: block.id, props: { src } })`.
- `render` carries no service requirement. A component that needs a Layer provides it in its own file with `Component.provide`.
- An MDX-adapted block (`DocsMdxBlock` in `src/components/base.ts`) implements `render(h, parsed, ctx)`, and `ctx.renderMarkdown` takes `h` first.

## 3. How a block declares its editor node view

Node views use `EffectUiNodeView` (`src/editor/views/effect-ui-node-view.ts`). An atom block with no editor of its own needs nothing: `AtomBlockView` draws it through its descriptor.

A block with its own node view exports an Effect UI component from `src/components/<block>/editor-node-view.ts`, under the name the React view had: `CodeBlockNodeView`, `ImageGridEditorNodeView`, `HtmlEditorNodeView`, `AppEmbedEditorNodeView`, `ProcessOutlineNodeView`, `StructuredTableNodeView`. `src/editor/views/node-views.ts` already wires each name to its node. Do not edit it.

```ts
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AtomNodeViewEvents, AtomNodeViewProps } from "../../editor/views/atom-node-view";
import { NodeViewWrapper } from "../../editor/views/effect-ui-node-view";

const HtmlEditorMessage = UiSchema.TaggedEnum({ UpdatedTitle: { title: Schema.String } });

export const HtmlEditorNodeView = Html.component({
  name: "HtmlEditorNodeView",
  props: AtomNodeViewProps, // { attrs: { blockId, blockProps, blockText }, node, view, editable, context }
  model: Schema.Null,
  message: HtmlEditorMessage,
  events: AtomNodeViewEvents, // RequestedAttrs({ attrs }), RequestedEditorAction({ action })
}).make({
  init: () => null,
  update: {
    UpdatedTitle: ($, { title }) =>
      $.emit(AtomNodeViewEvents.RequestedAttrs({
        attrs: { ...$.props.attrs, blockProps: { ...$.props.attrs.blockProps, title } },
      })),
  },
  view: (h) =>
    NodeViewWrapper(h)
      .attrs({ "data-doc-node": "docHtml", "data-doc-block-type": "html", "data-doc-lane": "wide", contenteditable: "false" })
      .class("w-full")
      .children(/* the block */),
});
```

| React | Effect UI |
|---|---|
| `node.attrs` | `h.props.attrs`, decoded by the attrs Schema (`DocAtomAttrs`, `DocCodeBlockAttrs`, `DocTextBlockAttrs`) |
| `updateAttributes({ blockProps })` | `$.emit(Events.RequestedAttrs({ attrs: { ...$.props.attrs, blockProps } }))`: give all the attrs |
| `editor.isEditable` | `h.props.editable` |
| `editor.view.focus()`, `editor.commands.undo()`, `redo()` | `$.emit(Events.RequestedEditorAction({ action: "focus" }))`, `"undo"`, `"redo"` |
| `useDocEditorNodeViewContext()` | `h.props.context` (`resolveAssetSrc`, `appEmbeds`, `renderCanvas`, `renderSequence`) |
| `<NodeViewWrapper>` | `NodeViewWrapper(h)` |
| `<NodeViewContent as="code">` | `NodeViewContent(h, h.props.view, "code")` |
| `<DocEditorNodeViewProvider value>` in the editor host | `EffectUiRuntime.configure({ layer, context })` in the extensions, then `setNodeViewContext(editor, context)` on each change |

- A node defined in the block's own file, such as the callout, calls `EffectUiNodeView.make({ name, attrs: DocTextBlockAttrs, component, content: true })` in its `addNodeView`.
- The node view's own element keeps tiptap's classes: `react-renderer node-<name>`. Events and undo grouping are what tiptap's React node views did.
- The editor needs the `EffectUiRuntime` extension once. Every node view of the editor runs on that one runtime.

## 4. How a React mount entry is made

A public React subpath stays a React component while a React host remains. Its file is `<Name>.react.tsx`. It renders the element main rendered and mounts the Effect UI component inside with `useEffectUiMount` (`src/effect-ui/react-mount.tsx`). The model is `src/render/doc-block-entry.react.tsx`.

```tsx
import { useId } from "react";
import { useEffectUiMount } from "../effect-ui/react-mount";
import { Board, BoardProps } from "./Board";

export function BoardEntry({ title, onPick }: { title: string; onPick: (row: string) => void }) {
  const ref = useEffectUiMount({
    component: Board,     // its root is the content of the host element
    schema: BoardProps,   // the props cross as data encoded with this Schema
    props: { title },     // compared field by field: an equal render does nothing
    onEmit: (event) => onPick(event.row),
    key: useId(),
  });
  return <section ref={ref} className="board" />;
}
```

- The hook adds no element. When the content is several siblings, the component's view returns `Fragment(h, { slots: { children } })`.
- A function or an object in the props needs `Schema.declare`. Keep its identity stable with `useMemo`: a new identity re-renders the tree.
- The first render is in the same task as the React commit. A later props change renders on a microtask: a test awaits it.
- React content inside the tree, such as a host-injected embed, goes in `ReactSlot(h, { key, slots, render })`, with `const { slots, portals } = useReactSlots()` and `{portals}` beside the host element. It adds one `display: contents` element.
- A component with requirements gets them through the `layer` option.

## 5. How to write a browser check

A file with a `Mount` needs `<file>.browser.test.ts` beside it. It is a bun test that builds one page module, serves it on a port from 4860 to 4869 and drives Chromium with Playwright (`src/effect-ui/testing/browser-check.ts`). The page module is `<name>.page.ts` (or `.page.tsx`) and sets `globalThis.__t`. Put it beside the test, or in a `__browser__` folder inside a block's folder. Never add a folder to `src/components` itself: `component-mirror.test.ts` counts those folders. The model is `src/components/disclosure.browser.test.ts`.

```ts
// src/components/thing/__browser__/thing.page.ts
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { listenerCounts } from "../../../effect-ui/testing/probes";
import { Thing } from "../thing";

let scope: Scope.Closeable | undefined;
const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(
      BrowserHost.mountEffect(Thing, {}, document.getElementById("root")!, { head: false }).pipe(Scope.provide(scope)),
    );
  },
  unmount: async () => scope && Effect.runPromise(Scope.close(scope, Exit.void)),
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
```

```ts
// src/components/thing/thing.browser.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => { check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/thing.page.ts") }); }, 60_000);
afterAll(() => check?.close());

test("the mount does its work and leaves nothing", async () => {
  const base = await check.call("counts");
  await check.call("mount");
  await hasText(check.page.locator("[data-testid='label']"), "ready");
  await check.call("unmount");
  expect(await check.call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
```

- Run one check: `bun test ./packages/docs-viewer/src/components/thing/thing.browser.test.ts` from docs-system. `bun test ./packages/docs-viewer` runs them all.
- `eventually`, `hasText` and `hasCount` wait for a state. `check.reload()` gives a test a fresh document.
- `probes.ts` counts listeners, timers and fibers. For fibers, give the runtime `Layer.succeed(Metric.FiberRuntimeMetrics, fiberMetrics)`.
- Two actions in one undo window are one undo step. A test that counts undo steps closes the history first.

## 6. Tests in happy-dom

`src/effect-ui/testing/mount.ts` replaces `render` and `renderToStaticMarkup`. Each helper is async.

```ts
const mounted = await mountComponent(DocBlockRenderer, { document });   // mounted.container, .emitted, .setProps, .settle, .unmount
const html = await viewHtml((h) => descriptor.render(h, block, ctx));     // was renderToStaticMarkup(descriptor.render(block, ctx))
const page = await componentHtml(DocBlockRenderer, { document });         // was renderToStaticMarkup(<DocBlockRenderer document={doc} />)
```

- The HTML is DOM HTML: `<wbr>`, not `<wbr/>`, and a quote in text stays a quote.
- A file with `Html.component(...)` needs `<file>.story.test.ts` or `<file>.scene.test.ts` beside it. Use `Story` from `@effect/ui/testing` for the logic.
- The read renderer has two forms. `src/render/DocBlockRenderer.ts` is the Effect UI component over the block registry. `src/render/DocBlockRenderer.react.tsx` is the React entry, which the index and `./doc-block-renderer` export.
