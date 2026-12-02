import { Command, type Component, Mount, type Renderer, UiSchema } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { type Editor, Extension, type NodeViewRenderer, type NodeViewRendererProps } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import type { Node as PmNode } from "@tiptap/pm/model"
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view"
import { Context, Effect, Exit, Fiber, Layer, ManagedRuntime, Schema, Scope, Stream } from "effect"

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** A node's attrs did not decode through its Schema. The node shows its fallback view. */
export class NodeAttrsDecodeError extends Schema.TaggedError<NodeAttrsDecodeError>()("NodeAttrsDecodeError", {
  node: Schema.String,
  attrs: Schema.Unknown,
  issue: Schema.String
}) {}

// ---------------------------------------------------------------------------
// The editor's side: one registry and one runtime per editor
// ---------------------------------------------------------------------------

interface Registered {
  readonly getPos: () => number | undefined
  readonly contentDOM: HTMLElement | undefined
}

/** The editor that hosts the node views, and each live node view by its id. */
export class EditorBridge extends Context.Service<EditorBridge, {
  readonly editor: Editor
  readonly views: Map<number, Registered>
}>()("EffectUiNodeView/EditorBridge") {}

/** Writes new attrs onto a node view's node, in one editor transaction, so undo and redo see it. */
export class WriteNodeAttrs extends Command.Service<WriteNodeAttrs>()("EffectUiNodeView/WriteNodeAttrs", {
  args: { view: Schema.Number, attrs: Schema.Record(Schema.String, Schema.Unknown) }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const { editor, views } = yield* EditorBridge
      return ({ view, attrs }) =>
        Effect.sync(() => {
          const pos = views.get(view)?.getPos()
          const node = pos === undefined ? null : editor.state.doc.nodeAt(pos)
          if (pos === undefined || node === null) return
          // A write from the chrome is one user action, so it is its own undo step.
          editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })))
        })
    })
  )
}

/**
 * Places the node's contentDOM in the element that issues it. ProseMirror keeps owning the
 * contentDOM. When the element goes, the contentDOM moves back to the node view's dom.
 */
export const PlaceContent = Mount.makeStream(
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
          () => Effect.sync(() => home?.isConnected && content.parentElement === node && home.appendChild(content))
        )
      })
    )
)

type Runtime = ManagedRuntime.ManagedRuntime<EditorBridge | WriteNodeAttrs, never>

interface Storage {
  runtime: Runtime | undefined
  views: Map<number, Registered>
  /** Resolves when the runtime is disposed, after every node view's Scope has closed. */
  disposed: Promise<void> | undefined
  /** How many times the editor's Layer was built. */
  builds: number
  closing: Set<Promise<void>>
}

export interface RuntimeOptions {
  /** The Layers the node views need, from the editor host. */
  readonly layer: Layer.Layer<never, never, never> | Layer.Layer<any, never, never>
}

/**
 * The editor's Effect runtime. Add it once to an editor's extensions, with the host's Layer.
 * Every EffectUiNodeView in that editor forks into this one runtime.
 */
export const EffectUiRuntime = Extension.create<RuntimeOptions, Storage>({
  name: "effectUiRuntime",
  addOptions: () => ({ layer: Layer.empty }),
  addStorage: () => ({ runtime: undefined, views: new Map(), disposed: undefined, builds: 0, closing: new Set() }),
  onDestroy() {
    const storage = this.storage as Storage
    const runtime = storage.runtime
    if (runtime === undefined) return
    // tiptap emits destroy before it destroys the view, so the node views close after this.
    // Wait for them, then dispose the runtime.
    storage.disposed = Promise.resolve()
      .then(() => Promise.all(storage.closing))
      .then(() => runtime.dispose())
  }
})

const runtimeOf = (editor: Editor): { readonly runtime: Runtime; readonly storage: Storage } => {
  const storage = (editor.storage as unknown as Record<string, Storage | undefined>)["effectUiRuntime"]
  if (storage === undefined) throw new Error("EffectUiNodeView needs the EffectUiRuntime extension in the editor")
  if (storage.runtime === undefined) {
    const host = editor.extensionManager.extensions.find((e) => e.name === "effectUiRuntime")!
      .options as RuntimeOptions
    const bridge = Layer.succeed(EditorBridge, { editor, views: storage.views })
    const layer = Layer.mergeAll(
      bridge,
      WriteNodeAttrs.layer.pipe(Layer.provide(bridge)),
      host.layer as Layer.Layer<never>,
      Layer.effectDiscard(Effect.sync(() => void storage.builds++))
    )
    storage.runtime = ManagedRuntime.make(layer)
  }
  return { runtime: storage.runtime, storage }
}

// ---------------------------------------------------------------------------
// The node's side
// ---------------------------------------------------------------------------

/** The props every node component gets: its decoded attrs, and its node view's id. */
export const props = <A, I>(attrs: Schema.Codec<A, I>) => Schema.Struct({ attrs, view: Schema.Number })

/** The events a node component can emit. `RequestedAttrs` writes new attrs to the doc. */
export const events = <A, I>(attrs: Schema.Codec<A, I>) => UiSchema.TaggedEnum({ RequestedAttrs: { attrs } })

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
  readonly component: Component.Members<string, any, any, any, any, any, any, any>
  /**
   * Whether the node has editable content. ProseMirror renders it in a contentDOM, and the
   * component places it with `PlaceContent`.
   */
  readonly content?: boolean | undefined
  /** Seen by a test: every mount and its Scope. */
  readonly onMount?: ((mounted: Mounted) => void) | undefined
}

// A press on one of these inside the chrome belongs to Effect UI, not to ProseMirror.
const interactive = "button, input, textarea, select, a[href], [data-effect-ui-interactive]"

// Whether the target is, or sits in, a control inside `dom`. The editor root is contenteditable
// too, so a match above `dom` does not count.
const controlAt = (dom: HTMLElement, target: EventTarget | null, selector: string): boolean => {
  const hit = target instanceof Element ? target.closest(selector) : null
  return hit !== null && hit !== dom && dom.contains(hit)
}

const inside = (outer: HTMLElement | undefined, target: EventTarget | Node | null): boolean =>
  outer !== undefined && target instanceof Node && outer.contains(target)

let nextId = 0

/**
 * Builds a tiptap NodeView factory that renders a node with an Effect UI component.
 *
 * One host component per node type holds the decoded attrs, or the decode failure, in its
 * Model. Each node view mounts the host with `BrowserHost.mountEffect` in its own Scope, on the
 * editor's runtime. `update` sends `ReceivedAttrs`, and `destroy` closes the Scope.
 */
export const make = <A extends { readonly [k: string]: unknown }, I>(
  options: Options<A, I>
): NodeViewRenderer => {
  const decode = Schema.decodeUnknownExit(options.attrs)
  const encode = Schema.encodeSync(options.attrs)
  const equivalence = Schema.toEquivalence(options.attrs)
  const Inner = options.component as any
  const State = Schema.Union([
    Schema.TaggedStruct("Valid", { attrs: options.attrs }),
    Schema.TaggedStruct("Invalid", { issue: Schema.String })
  ])
  type State = typeof State.Type
  const Message = UiSchema.TaggedEnum({
    ReceivedState: { state: State },
    RequestedAttrs: { attrs: options.attrs }
  })

  const Host = Html.component({
    name: `EffectUiNodeView(${options.name})`,
    props: Schema.Struct({ view: Schema.Number, initial: State }),
    model: Schema.Struct({ state: State }),
    message: Message
  }).make({
    init: ($) => ({ state: $.props.initial }),
    update: {
      ReceivedState: ($, { state }) => $.set({ state }),
      RequestedAttrs: ($, { attrs }) =>
        $.run(WriteNodeAttrs.make({ view: $.props.view, attrs: encode(attrs) as Record<string, unknown> }))
    },
    // A props change re-renders the child in place: its Model and nodes stay.
    view: (h, model) =>
      model.state._tag === "Valid"
        ? Inner(h, {
          props: { attrs: model.state.attrs, view: h.props.view },
          onEmit: { RequestedAttrs: ({ attrs }: { attrs: A }) => Message.RequestedAttrs({ attrs }) }
        })
        : h.div.attrs({ role: "alert", "data-testid": "node-view-fallback", contenteditable: "false" })
          .children(`This ${options.name} block has data it cannot show.`)
  })

  return (props: NodeViewRendererProps): NodeView => {
    const { runtime, storage } = runtimeOf(props.editor)
    const id = ++nextId
    const nodeType = props.node.type
    const dom = document.createElement("div")
    dom.dataset["type"] = options.name
    // An atom is all chrome. A node with content stays inside the editor's one editing host, so
    // its body edits like any paragraph, and the component marks its own chrome non-editable.
    if (options.content !== true) dom.contentEditable = "false"
    const contentDOM = options.content === true ? document.createElement("div") : undefined
    if (contentDOM !== undefined) {
      contentDOM.dataset["nodeViewContent"] = ""
      dom.appendChild(contentDOM)
    }
    storage.views.set(id, { getPos: () => props.getPos(), contentDOM })

    // A decode failure is logged as a tagged error, on the error path only, and never thrown.
    const stateOf = (attrs: unknown): State => {
      const exit = decode(attrs)
      if (Exit.isSuccess(exit)) return { _tag: "Valid", attrs: exit.value }
      const issue = String(Exit.isFailure(exit) ? exit.cause : "")
      runtime.runFork(Effect.logError(new NodeAttrsDecodeError({ node: options.name, attrs, issue })))
      return { _tag: "Invalid", issue }
    }
    const sameState = (a: State, b: State) =>
      a._tag === "Valid" && b._tag === "Valid" ? equivalence(a.attrs, b.attrs) : a._tag === b._tag && a._tag === "Invalid" && (a as any).issue === (b as any).issue

    let state = stateOf(props.node.attrs)
    let root: Renderer.Root<{ readonly state: State }, unknown> | undefined
    let destroyed = false

    const scope = Scope.makeUnsafe("sequential")
    // The host's requirements are the component's, which the editor's runtime provides.
    const started = BrowserHost.mountEffect(Host as any, { view: id, initial: state }, dom, { head: false }) as Effect.Effect<
      Renderer.Root<{ readonly state: State }, unknown>,
      never,
      Scope.Scope
    >
    const fiber = runtime.runFork(
      started.pipe(
        Effect.tap((mounted) =>
          Effect.sync(() => {
            root = mounted
            // An update that came while the mount was starting.
            const current = mounted.model()
            if (current !== undefined && !sameState(current.state, state)) {
              mounted.send(Message.ReceivedState({ state }))
            }
          })
        ),
        Scope.provide(scope)
      )
    )

    // A press on a button would move focus and the DOM selection into the chrome, and
    // ProseMirror would read that as a new editor selection. Keeping the mousedown's default
    // off keeps focus and selection in the editor, and the click still fires.
    const onMouseDown = (event: MouseEvent) => {
      if (inside(contentDOM, event.target)) return
      if (controlAt(dom, event.target, "button, [data-effect-ui-interactive]")) event.preventDefault()
    }
    dom.addEventListener("mousedown", onMouseDown)

    let resolveClosed!: () => void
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
        root?.send(Message.ReceivedState({ state }))
        return true
      },
      selectNode() {
        dom.classList.add("ProseMirror-selectednode")
      },
      deselectNode() {
        dom.classList.remove("ProseMirror-selectednode")
      },
      // false for the body, so ProseMirror handles typing in it. true for a control in the
      // chrome, so a press on it is not a NodeSelection or an edit. false for the rest of the
      // chrome, so a press on the frame still selects the node.
      stopEvent(event: Event) {
        if (inside(contentDOM, event.target)) return false
        return controlAt(dom, event.target, interactive)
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
        dom.removeEventListener("mousedown", onMouseDown)
        storage.views.delete(id)
        // Stop a mount that is still starting, then close its Scope: that unmounts the tree,
        // interrupts its Commands and Subscriptions, and removes its listeners. It runs outside
        // the editor's runtime, so disposing the runtime cannot cut it short.
        Effect.runFork(Effect.andThen(Fiber.interrupt(fiber), Scope.close(scope, Exit.void))).addObserver(() => {
          root = undefined
          storage.closing.delete(closed)
          resolveClosed()
        })
      }
    }
  }
}
