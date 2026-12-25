import { Command, type Component, Mount, type Renderer, UiSchema } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { type Editor, Extension, type NodeViewRenderer, type NodeViewRendererProps } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import type { Node as PmNode } from "@tiptap/pm/model"
import { NodeSelection } from "@tiptap/pm/state"
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view"
import { Context, Effect, Exit, Fiber, Layer, ManagedRuntime, Schema, Scope, Stream } from "effect"
import { invariant } from "../../lib/invariant"
import { DocEditorNodeViewContext, type DocEditorNodeViewContextValue } from "./node-view-context"

// EffectUiNodeView renders a ProseMirror node with an Effect UI component, where
// docs-viewer used ReactNodeViewRenderer. One editor has one Effect runtime
// (EffectUiRuntime). Each node view mounts its component in its own Scope on
// that runtime, and closes the Scope when ProseMirror destroys the view.

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A node's attrs did not decode through its Schema. The node shows its fallback view. */
class NodeAttrsDecodeError extends Schema.TaggedError<NodeAttrsDecodeError>()("NodeAttrsDecodeError", {
  node: Schema.String,
  attrs: Schema.Unknown,
  issue: Schema.String,
}) {}

// ---------------------------------------------------------------------------
// The editor's side: one registry and one runtime per editor
// ---------------------------------------------------------------------------

interface Registered {
  readonly getPos: () => number | undefined
  readonly contentDOM: HTMLElement | undefined
  /** Whether a write from this node view is its own undo step. */
  readonly ownUndoStep: boolean
  /** Gives the node view's root the editor's current `editable` and context. */
  readonly refresh: () => void
  /** The node's `blockProps` with the text this view has not written to the doc yet, or null when it has none. */
  takePending?: ((blockProps: unknown) => Record<string, unknown> | null) | undefined
}

/** The editor that hosts the node views, and each live node view by its id. */
export class EditorBridge extends Context.Service<EditorBridge, {
  readonly editor: Editor
  readonly views: Map<number, Registered>
}>()("EffectUiNodeView/EditorBridge") {}

const writeAttrs = (
  editor: Editor,
  registered: Registered | undefined,
  change: (attrs: PmNode["attrs"]) => Readonly<Record<string, unknown>> | null,
) => {
  const pos = registered?.getPos()
  const node = pos === undefined ? null : editor.state.doc.nodeAt(pos)
  if (registered === undefined || pos === undefined || node === null) return
  const attrs = change(node.attrs)
  if (attrs === null) return
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
  editor.view.dispatch(registered.ownUndoStep ? closeHistory(tr) : tr)
}

/**
 * Writes the text that node views still hold back (a cell's or a line's typing debounce) to the
 * doc, now. The save path calls it before it reads the doc for the last time.
 */
export const commitPendingText = (editor: Editor): void => {
  for (const view of [...runtimeStorage(editor)?.views.values() ?? []]) {
    writeAttrs(editor, view, (attrs) => {
      const blockProps = view.takePending?.(attrs.blockProps)
      return blockProps ? { blockProps } : null
    })
  }
}

/**
 * Writes new attrs onto a node view's node in one editor transaction, as
 * tiptap's `updateAttributes` did, so undo and redo see it.
 */
export class WriteNodeAttrs extends Command.Service<WriteNodeAttrs>()("EffectUiNodeView/WriteNodeAttrs", {
  args: { view: Schema.Number, attrs: Schema.Record(Schema.String, Schema.Unknown) },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const { editor, views } = yield* EditorBridge
      return ({ view, attrs }) =>
        Effect.sync(() => writeAttrs(editor, views.get(view), () => attrs))
    }),
  )
}

/** What a node component may ask the editor to do, besides writing its attrs. */
export const EditorAction = Schema.Literals(["focus", "undo", "redo"])
export type EditorAction = typeof EditorAction.Type

/** Runs one editor action for a node view: focus the editor, undo or redo. */
export class RunEditorAction extends Command.Service<RunEditorAction>()("EffectUiNodeView/RunEditorAction", {
  args: { action: EditorAction },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const { editor } = yield* EditorBridge
      return ({ action }) =>
        Effect.sync(() => {
          if (editor.isDestroyed) return
          if (action === "focus") return void editor.view.focus()
          // The history extension is optional, as it was for the React node views.
          const commands = editor.commands as Partial<Record<"undo" | "redo", () => boolean>>
          commands[action]?.()
        })
    }),
  )
}

/**
 * Places the node's contentDOM in the element that issues it. ProseMirror keeps owning the
 * contentDOM. When the element goes, the contentDOM moves back to the node view's dom.
 */
const PlaceContent = Mount.makeStream(
  "PlaceContent",
  { args: { view: Schema.Number } },
  (node: HTMLElement, { view }) =>
    Stream.callback<never, never, EditorBridge>(() =>
      Effect.gen(function*() {
        const { views } = yield* EditorBridge
        const content = views.get(view)?.contentDOM
        if (content === undefined) return
        const home = content.parentElement
        yield* Effect.acquireRelease(
          Effect.sync(() => node.appendChild(content)),
          () => Effect.sync(() => home?.isConnected && content.parentElement === node && home.appendChild(content)),
        )
      })
    ),
)

type Runtime = ManagedRuntime.ManagedRuntime<EditorBridge | WriteNodeAttrs | RunEditorAction, never>

/** The storage of the EffectUiRuntime extension. Tests read `builds`, `views` and `disposed`. */
export interface RuntimeStorage {
  runtime: Runtime | undefined
  views: Map<number, Registered>
  /** Resolves when the runtime is disposed, after every node view's Scope has closed. */
  disposed: Promise<void> | undefined
  /** How many times the editor's Layer was built. */
  builds: number
  closing: Set<Promise<void>>
  /** What every node component gets as `props.context`. */
  context: DocEditorNodeViewContextValue
  /** The `editable` the node views last got. */
  editable: boolean
}

export interface RuntimeOptions {
  /** The Layers the node views need, from the editor host. */
  readonly layer: Layer.Layer<never> | Layer.Layer<any>
  /** The first node-view context. Change it later with `setNodeViewContext`. */
  readonly context: DocEditorNodeViewContextValue
}

const RUNTIME = "effectUiRuntime"

const refreshAll = (storage: RuntimeStorage) => {
  for (const view of storage.views.values()) view.refresh()
}

/**
 * The editor's Effect runtime. Add it once to an editor's extensions, with the host's Layer.
 * Every EffectUiNodeView in that editor forks into this one runtime.
 */
export const EffectUiRuntime = Extension.create<RuntimeOptions, RuntimeStorage>({
  name: RUNTIME,
  addOptions: () => ({ layer: Layer.empty, context: {} }),
  addStorage() {
    return {
      runtime: undefined,
      views: new Map(),
      disposed: undefined,
      builds: 0,
      closing: new Set(),
      context: this.options.context,
      editable: true,
    }
  },
  // `setEditable` emits an update: the node views follow `editor.isEditable`.
  onUpdate() {
    if (this.storage.editable === this.editor.isEditable) return
    this.storage.editable = this.editor.isEditable
    refreshAll(this.storage)
  },
  onDestroy() {
    const storage = this.storage
    const runtime = storage.runtime
    if (runtime === undefined) return
    // tiptap emits destroy before it destroys the view, so the node views close after this.
    // Wait for them, then dispose the runtime.
    storage.disposed = Promise.resolve()
      .then(() => Promise.all(storage.closing))
      .then(() => runtime.dispose())
  },
})

/** The EffectUiRuntime storage of an editor, or `undefined` when the editor has no such extension. */
export const runtimeStorage = (editor: Editor): RuntimeStorage | undefined =>
  (editor.storage as unknown as Partial<Record<string, RuntimeStorage>>)[RUNTIME]

/**
 * Gives every node view of the editor a new context: the host's canvas and sequence
 * rendering, asset URLs and app embeds. It replaces the React context provider. A call
 * with the context the editor already has does nothing.
 */
export const setNodeViewContext = (editor: Editor, context: DocEditorNodeViewContextValue): void => {
  const storage = runtimeStorage(editor)
  if (storage === undefined || storage.context === context) return
  storage.context = context
  refreshAll(storage)
}

const runtimeOf = (editor: Editor): { readonly runtime: Runtime; readonly storage: RuntimeStorage } => {
  const storage = runtimeStorage(editor)
  invariant(storage !== undefined, "EffectUiNodeView needs the EffectUiRuntime extension in the editor")
  if (storage.runtime === undefined) {
    const host = editor.extensionManager.extensions.find((extension) => extension.name === RUNTIME)
    const options = host?.options as RuntimeOptions | undefined
    const bridge = Layer.succeed(EditorBridge, { editor, views: storage.views })
    storage.editable = editor.isEditable
    storage.runtime = ManagedRuntime.make(Layer.mergeAll(
      bridge,
      WriteNodeAttrs.layer.pipe(Layer.provide(bridge)),
      RunEditorAction.layer.pipe(Layer.provide(bridge)),
      (options?.layer ?? Layer.empty) as Layer.Layer<never>,
      Layer.effectDiscard(Effect.sync(() => void storage.builds++)),
    ))
  }
  return { runtime: storage.runtime, storage }
}

// ---------------------------------------------------------------------------
// The node's side
// ---------------------------------------------------------------------------

/**
 * The props every node component gets: its decoded attrs, its ProseMirror node name, its
 * node view's id, whether the editor is editable, and the host's node-view context.
 */
export const props = <A, I>(attrs: Schema.Codec<A, I>) =>
  Schema.Struct({
    attrs,
    node: Schema.String,
    view: Schema.Number,
    editable: Schema.Boolean,
    context: DocEditorNodeViewContext,
  })

/**
 * The events a node component can emit. `RequestedAttrs` writes the node's attrs to the doc
 * in one transaction, as `updateAttributes` did: give all the attrs, such as
 * `{ ...$.props.attrs, blockProps }`. `RequestedEditorAction` asks the editor to take focus,
 * undo or redo.
 */
export const events = <A, I>(attrs: Schema.Codec<A, I>) =>
  UiSchema.TaggedEnum({ RequestedAttrs: { attrs }, RequestedEditorAction: { action: EditorAction } })

/**
 * The root element of a node component, with what tiptap's `<NodeViewWrapper>` gave it:
 * `data-node-view-wrapper` and `white-space: normal`. Chain the block's own attributes on it.
 */
export const NodeViewWrapper = <M>(h: Html.H<M>) =>
  h.div.attr("data-node-view-wrapper", "").style({ whiteSpace: "normal" })

/**
 * The element a node component puts where the node's editable content goes, as
 * `<NodeViewContent>` did: `NodeViewContent(h, h.props.view)`. `tag` is the tag main used,
 * such as `"code"` for a code block.
 */
export const NodeViewContent = <M>(h: Html.H<M>, view: number, tag: "div" | "code" | "span" | "p" = "div") =>
  h[tag]
    .attr("data-node-view-content", "")
    .style({ whiteSpace: "pre-wrap" })
    .onMount(PlaceContent({ view }))

/** One mount of a node view, as a test sees it. */
export interface Mounted {
  readonly id: number
  readonly scope: Scope.Closeable
  /** Resolves once the Mount's Scope has closed and every finalizer has run. */
  readonly closed: Promise<void>
}

export interface Options<A extends { readonly [k: string]: unknown }, I> {
  /** The ProseMirror node name. */
  readonly name: string
  /** The node's attrs: Encoded is what ProseMirror stores, Type is what the component gets. */
  readonly attrs: Schema.Codec<A, I>
  /** The Effect UI component. Its props are `props(attrs)`, and its events may be `events(attrs)`. */
  readonly component: Component.Mountable.Members<any, any, any>
  /**
   * Whether the node has editable content. ProseMirror renders it in a contentDOM, and the
   * component places it with `NodeViewContent`.
   */
  readonly content?: boolean | undefined
  /**
   * Attributes of the node view's own element, the direct child of the editor. The default
   * is the class tiptap's React renderer gave it: `react-renderer node-<name>`.
   */
  readonly dom?: Readonly<Record<string, string>> | undefined
  /**
   * How ProseMirror treats events inside the chrome.
   * - `"tiptap"` (the default) is what tiptap's node views did: it leaves a control's
   *   events to the control, so a press on a button moves focus to it.
   * - `"keep-editor-focus"` also cancels the mousedown of a button, so focus and the
   *   selection stay in the editor, and the click still fires.
   */
  readonly events?: "tiptap" | "keep-editor-focus" | undefined
  /** Whether each `RequestedAttrs` write is its own undo step. The default groups writes as tiptap did. */
  readonly ownUndoStep?: boolean | undefined
  /** Seen by a test: every mount and its Scope. */
  readonly onMount?: ((mounted: Mounted) => void) | undefined
}

// Whether the target is, or sits in, a match of `selector` inside `dom`. The editor root is
// contenteditable too, so a match above `dom` does not count.
const controlAt = (dom: HTMLElement, target: EventTarget | null, selector: string): boolean => {
  const hit = target instanceof Element ? target.closest(selector) : null
  return hit !== null && hit !== dom && dom.contains(hit)
}

const inside = (outer: HTMLElement | undefined, target: EventTarget | Node | null): boolean =>
  outer !== undefined && target instanceof Node && outer.contains(target)

// What tiptap's NodeView.stopEvent treated as an input: its events never reach ProseMirror.
const isInput = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable)

let nextId = 0

/**
 * The host component of a node type: the root that each node view of the type mounts. It holds
 * the decoded attrs, or the decode failure, in its Model, and draws the node component or the
 * fallback. It turns the node component's events into the editor's Commands. `make` builds one
 * per node type. A test reads it to check a node component with a Story.
 */
export const host = <A extends { readonly [k: string]: unknown }, I>(
  options: Pick<Options<A, I>, "name" | "attrs" | "component">,
) => {
  const encode = Schema.encodeSync(options.attrs)
  const Inner = options.component as any
  const State = Schema.Union([
    Schema.TaggedStruct("Valid", { attrs: options.attrs }),
    Schema.TaggedStruct("Invalid", { issue: Schema.String }),
  ])
  const Props = Schema.Struct({
    view: Schema.Number,
    initialState: State,
    editable: Schema.Boolean,
    context: DocEditorNodeViewContext,
  })
  const Message = UiSchema.TaggedEnum({
    ChangedNodeAttrs: { state: State },
    RequestedAttrsNode: { attrs: Schema.Record(Schema.String, Schema.Unknown) },
    RequestedEditorActionNode: { action: EditorAction },
  })
  const Host = Html.component({
    name: `EffectUiNodeView(${options.name})`,
    props: Props,
    model: Schema.Struct({ state: State }),
    message: Message,
  }).make({
    init: ($) => ({ state: $.props.initialState }),
    update: {
      ChangedNodeAttrs: ($, { state }) => $.set({ state }),
      RequestedAttrsNode: ($, { attrs }) => $.run(WriteNodeAttrs.make({ view: $.props.view, attrs })),
      RequestedEditorActionNode: ($, { action }) => $.run(RunEditorAction.make({ action })),
    },
    // A new Model or new props re-render the child in place: its Model and nodes stay.
    view: (h, { state }) => {
      const { view, editable, context } = h.props
      return state._tag === "Valid"
        ? Inner(h, {
          props: { attrs: state.attrs, node: options.name, view, editable, context },
          onEmit: {
            RequestedAttrs: ({ attrs }: { attrs: A }) =>
              Message.RequestedAttrsNode({ attrs: encode(attrs) as Record<string, unknown> }),
            RequestedEditorAction: ({ action }: { action: EditorAction }) => Message.RequestedEditorActionNode({ action }),
          },
        })
        : h.div.attrs({ role: "alert", "data-testid": "node-view-fallback", contenteditable: "false" })
          .children(`This ${options.name} block has data it cannot show.`)
    },
  })
  return { Host, Message, State }
}

/**
 * Builds a tiptap NodeView factory that renders a node with an Effect UI component.
 *
 * Each node view mounts the node type's host component (`host`) with `BrowserHost.mountEffect`
 * in its own Scope, on the editor's runtime. `update` sends `ChangedNodeAttrs`, and `destroy`
 * closes the Scope.
 */
export const make = <A extends { readonly [k: string]: unknown }, I>(
  options: Options<A, I>,
): NodeViewRenderer => {
  const decode = Schema.decodeUnknownExit(options.attrs)
  const equivalence = Schema.toEquivalence(options.attrs)
  const { Host, Message: HostMessage, State } = host(options)
  type State = typeof State.Type
  type HostMessage = typeof HostMessage.Type
  type HostProps = Parameters<typeof Host.init>[0]

  const domAttrs = options.dom ?? { class: `react-renderer node-${options.name}` }
  const keepsEditorFocus = options.events === "keep-editor-focus"

  return (props: NodeViewRendererProps): NodeView => {
    const { runtime, storage } = runtimeOf(props.editor)
    const id = ++nextId
    const nodeType = props.node.type
    const dom = document.createElement("div")
    for (const [name, value] of Object.entries(domAttrs)) dom.setAttribute(name, value)
    // An atom is all chrome. A node with content stays inside the editor's one editing host, so
    // its body edits like any paragraph, and the component marks its own chrome non-editable.
    if (options.content !== true) dom.contentEditable = "false"
    const contentDOM = options.content === true ? document.createElement("div") : undefined
    if (contentDOM !== undefined) {
      // The attribute and style tiptap's React renderer gave the content element.
      contentDOM.setAttribute("data-node-view-content-react", "")
      contentDOM.style.whiteSpace = "inherit"
      dom.appendChild(contentDOM)
    }

    // A decode failure is logged as a tagged error, on the error path only, and never thrown.
    const stateOf = (attrs: unknown): State => {
      const exit = decode(attrs)
      if (Exit.isSuccess(exit)) return { _tag: "Valid", attrs: exit.value }
      const issue = String(exit.cause)
      runtime.runFork(Effect.logError(new NodeAttrsDecodeError({ node: options.name, attrs, issue })))
      return { _tag: "Invalid", issue }
    }
    const sameState = (a: State, b: State) =>
      a._tag === "Valid"
        ? b._tag === "Valid" && equivalence(a.attrs, b.attrs)
        : b._tag === "Invalid" && a.issue === b.issue

    let state = stateOf(props.node.attrs)
    let root: Renderer.Root<{ readonly state: State }, HostMessage, HostProps> | undefined
    let destroyed = false
    // The node's attrs reach the root as a message, which the Model keeps. The editor's
    // `editable` and context are the same for every node view, and reach it as props.
    const hostProps = (): HostProps => ({ view: id, initialState: state, editable: storage.editable, context: storage.context })
    let given = hostProps()
    const refresh = () => {
      if (root === undefined) return
      given = { ...given, editable: storage.editable, context: storage.context }
      root.setProps(given)
    }
    storage.views.set(id, {
      getPos: () => props.getPos(),
      contentDOM,
      ownUndoStep: options.ownUndoStep === true,
      refresh,
    })

    const scope = Scope.makeUnsafe("sequential")
    // The host's requirements are the component's, which the editor's runtime provides.
    const started = BrowserHost.mountEffect(Host as any, given, dom, { head: false }) as Effect.Effect<
      Renderer.Root<{ readonly state: State }, HostMessage, HostProps>,
      never,
      Scope.Scope
    >
    const fiber = runtime.runFork(
      started.pipe(
        Effect.tap((mounted) =>
          Effect.sync(() => {
            root = mounted
            // What changed while the mount was starting.
            const current = mounted.model()
            if (current !== undefined && !sameState(current.state, state)) {
              mounted.send(HostMessage.ChangedNodeAttrs({ state }))
            }
            if (given.editable !== storage.editable || given.context !== storage.context) refresh()
          })
        ),
        Scope.provide(scope),
      ),
    )

    // With "keep-editor-focus": a press on a button would move focus and the DOM selection
    // into the chrome, and ProseMirror would read that as a new editor selection. Keeping the
    // mousedown's default off keeps focus and selection in the editor, and the click still fires.
    const onMouseDown = (event: MouseEvent) => {
      if (inside(contentDOM, event.target)) return
      if (controlAt(dom, event.target, "button, [data-effect-ui-interactive]")) event.preventDefault()
    }
    if (keepsEditorFocus) dom.addEventListener("mousedown", onMouseDown)

    let resolveClosed: () => void = () => {}
    const closed = new Promise<void>((resolve) => (resolveClosed = resolve))
    storage.closing.add(closed)
    options.onMount?.({ id, scope, closed })

    return {
      dom,
      ...(contentDOM === undefined ? {} : { contentDOM }),
      update(node: PmNode) {
        if (node.type !== nodeType) return false
        const next = stateOf(node.attrs)
        if (sameState(next, state)) return true
        state = next
        root?.send(HostMessage.ChangedNodeAttrs({ state }))
        return true
      },
      selectNode() {
        dom.classList.add("ProseMirror-selectednode")
      },
      deselectNode() {
        dom.classList.remove("ProseMirror-selectednode")
      },
      // The body's events go to ProseMirror, which handles typing in it. In the chrome, as in
      // tiptap's node views: an input's events stay with the input, ProseMirror keeps drag,
      // drop, copy, cut and paste, and a press on the frame of a selectable node, so the press
      // still selects the node. Every other event in the chrome is Effect UI's.
      stopEvent(event: Event) {
        if (!inside(dom, event.target) || inside(contentDOM, event.target)) return false
        if (keepsEditorFocus) return controlAt(dom, event.target, "button, input, textarea, select, a[href], [data-effect-ui-interactive]")
        const drag = event.type.startsWith("drag")
        const drop = event.type === "drop"
        if (isInput(event.target) && !drop && !drag) return true
        // ProseMirror tries to drag a selectable node even when its spec says `draggable: false`.
        if (drag && event.target === dom && NodeSelection.isSelectable(props.node)) event.preventDefault()
        const clipboard = event.type === "copy" || event.type === "paste" || event.type === "cut"
        const press = event.type === "mousedown" && NodeSelection.isSelectable(props.node)
        return !(drop || clipboard || press)
      },
      // false inside the body: ProseMirror owns it and must re-read text and selection there.
      // true for the rest: Effect UI owns the chrome, and nothing in it is the doc.
      ignoreMutation(mutation: ViewMutationRecord) {
        if (contentDOM === undefined) return true
        if (mutation.type === "selection") return !inside(contentDOM, mutation.target)
        return !inside(contentDOM, mutation.target) || mutation.target === contentDOM && mutation.type === "attributes"
      },
      destroy() {
        if (destroyed) return
        destroyed = true
        if (keepsEditorFocus) dom.removeEventListener("mousedown", onMouseDown)
        storage.views.delete(id)
        // Stop a mount that is still starting, then close its Scope: that unmounts the tree,
        // interrupts its Commands and Subscriptions, and removes its listeners. It runs outside
        // the editor's runtime, so disposing the runtime cannot cut it short.
        Effect.runFork(Effect.andThen(Fiber.interrupt(fiber), Scope.close(scope, Exit.void))).addObserver(() => {
          root = undefined
          storage.closing.delete(closed)
          resolveClosed()
        })
      },
    }
  }
}
