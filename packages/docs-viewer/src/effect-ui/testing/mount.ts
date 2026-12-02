// Helpers for a bun test that draws Effect UI in happy-dom (the root bunfig.toml preload):
// what `render` and `renderToStaticMarkup` did for the React tests.
//
// A Mount never runs here: a test of a Mount is a browser check (browser-check.ts). For a
// component's logic use a `Story`, and for its view a `Scene`, from @effect/ui/testing.
import type { Component, Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { Fragment, type DocView } from "../view"

export interface Mounted<Props, Events> {
  /** The element the component is mounted in. Query it as the React tests queried `container`. */
  readonly container: HTMLElement
  /** The events the component emitted, in order. */
  readonly emitted: Array<Events>
  /** Gives the component new props and waits for the render. */
  readonly setProps: (props: Props) => Promise<void>
  /** Waits for the renders and Commands that are due. Call it after a click or an input. */
  readonly settle: () => Promise<void>
  /** Closes the mount's Scope and removes the container. */
  readonly unmount: () => Promise<void>
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// Each mount gets a key of its own, so two mounts of one component in the test document keep their element ids apart.
let mounts = 0

/**
 * Mounts a component in a new element of the test document, with `BrowserHost`. `layer` gives
 * the Layers the component requires.
 */
export const mountComponent = async <Props, Events = never>(
  component: Component.Mountable.Members<Props, Events, any>,
  props: Props,
  options?: { readonly layer?: Layer.Layer<never> | Layer.Layer<any> | undefined },
): Promise<Mounted<Props, Events>> => {
  const container = document.createElement("div")
  document.body.append(container)
  const scope = Scope.makeUnsafe("sequential")
  const emitted: Array<Events> = []
  const start = BrowserHost.mountEffect(component as never, props as never, container, {
    head: false,
    key: `test-${++mounts}`,
    onEmit: (event: Events) => void emitted.push(event),
  }) as Effect.Effect<Renderer.Root<unknown, never, Props>, never, Scope.Scope>
  const provided = options?.layer === undefined
    ? start
    : Effect.flatMap(Layer.buildWithScope(options.layer, scope), (context) => Effect.provideContext(start, context))
  const root = await Effect.runPromise(Scope.provide(provided, scope))
  await settle()
  return {
    container,
    emitted,
    setProps: async (next) => {
      root.setProps(next)
      await settle()
    },
    settle,
    unmount: async () => {
      await Effect.runPromise(Scope.close(scope, Exit.void))
      container.remove()
    },
  }
}

const TestViewProps = Schema.Struct({
  view: Schema.declare((value: unknown): value is (h: Html.H<never>) => DocView<never> => typeof value === "function"),
})

const TestView = Html.component({ name: "TestView", props: TestViewProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  // The test's view takes the plain builder: the casts keep the type of this throwaway root simple.
  view: (h) => Fragment(h, { slots: { children: h.props.view(h as unknown as Html.H<never>) as ReadonlyArray<string> } }),
})

/** A view function's nodes, mounted in a new element: for a test of a view function or a descriptor's `render`. */
export const mountView = (view: (h: Html.H<never>) => DocView<never>) => mountComponent(TestView, { view })

/** The HTML of a view function's nodes, as `renderToStaticMarkup` gave for a React node. */
export const viewHtml = async (view: (h: Html.H<never>) => DocView<never>): Promise<string> => {
  const mounted = await mountView(view)
  const html = mounted.container.innerHTML
  await mounted.unmount()
  return html
}

/** The HTML of a mounted component, as `renderToStaticMarkup` gave for a React element. */
export const componentHtml = async <Props>(
  component: Component.Mountable.Members<Props, any, any>,
  props: Props,
): Promise<string> => {
  const mounted = await mountComponent(component, props)
  const html = mounted.container.innerHTML
  await mounted.unmount()
  return html
}
