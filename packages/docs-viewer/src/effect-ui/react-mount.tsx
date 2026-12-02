import { Component, Mount, type Renderer } from "@effect/ui";
import { BrowserHost, type Html } from "@effect/ui/html";
import { Effect, Exit, Fiber, Layer, Schema, Scope, Stream } from "effect";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type ReactPortal } from "react";
import { createPortal } from "react-dom";

// The bridge between a React host and an Effect UI component, for the
// package's public React subpaths. It exists while a React host remains:
// docs-workbench until it flips, and the pinned docs-framework copy in canvas.
// An Effect UI host declares the component as a child and needs none of this.
//
// React to Effect UI: `useEffectUiMount` mounts a component inside the element
// the React entry renders. Effect UI to React: `ReactSlot` shows React content
// inside the mounted tree, through a portal of the entry's own React tree, so
// the content keeps the entry's React context.

// ---------------------------------------------------------------------------
// React content inside the Effect UI tree
// ---------------------------------------------------------------------------

/** The React content an Effect UI tree shows, by the element that holds it. One per mount. */
export class ReactSlots {
  private readonly entries = new Map<Element, { readonly key: string; render: () => ReactNode }>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private nextKey = 0;

  /** Shows `render()` in `element`, or gives the element's content a new `render`. */
  readonly set = (element: Element, render: () => ReactNode): void => {
    const entry = this.entries.get(element);
    if (entry === undefined) this.entries.set(element, { key: `slot-${++this.nextKey}`, render });
    else if (entry.render === render) return;
    else entry.render = render;
    this.changed();
  };

  readonly delete = (element: Element): void => {
    if (this.entries.delete(element)) this.changed();
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly snapshot = (): number => this.version;

  /** One portal per slot, into the slot's element. */
  readonly portals = (): Array<ReactPortal> =>
    [...this.entries].map(([element, entry]) => createPortal(entry.render(), element, entry.key));

  private changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

const ReactSlotsData = Schema.declare((value: unknown): value is ReactSlots => value instanceof ReactSlots);
const ReactRender = Schema.declare((value: unknown): value is () => ReactNode => typeof value === "function");

/** Shows React content in its element for as long as the element lives, and follows each new `render`. */
export const HostReactSlot = Mount.make(
  "HostReactSlot",
  { args: { slots: ReactSlotsData, render: ReactRender } },
  (node: HTMLElement, args, changes) =>
    Stream.runForEach(changes, (next) => Effect.sync(() => next.slots.set(node, next.render))).pipe(
      Effect.ensuring(Effect.sync(() => args.slots.delete(node))),
      Effect.as(Component.noop),
    ),
);

/**
 * React content inside an Effect UI view: `ReactSlot(h, { key, slots, render })`.
 * `slots` comes from the mount entry's `useReactSlots()`, and `render` returns
 * the React element. The content sits in one element with `display: contents`,
 * which is the only element this bridge adds. Use it only in a React mount
 * entry, for content that a React host injects.
 */
export const ReactSlot = <M,>(
  h: Html.H<M>,
  options: { readonly key: string; readonly slots: ReactSlots; readonly render: () => ReactNode },
) =>
  h.div
    .key(options.key)
    .attr("data-react-slot", "")
    .style({ display: "contents" })
    .onMount(HostReactSlot({ slots: options.slots, render: options.render }));

/**
 * The React slots of one mount entry. Pass `slots` to each `ReactSlot`, and
 * render `portals` beside the host element.
 */
export function useReactSlots(): { readonly slots: ReactSlots; readonly portals: ReactNode } {
  const ref = useRef<ReactSlots | undefined>(undefined);
  const slots = (ref.current ??= new ReactSlots());
  useSyncExternalStore(slots.subscribe, slots.snapshot, slots.snapshot);
  return { slots, portals: slots.portals() };
}

// ---------------------------------------------------------------------------
// An Effect UI component inside a React host
// ---------------------------------------------------------------------------

export interface EffectUiMountOptions<Props extends object, Encoded, Events> {
  /** The Effect UI component to mount inside the host element. */
  readonly component: Component.Mountable.Members<Props, Events, any>;
  /** The component's props Schema. The props cross as data encoded with it. */
  readonly schema: Schema.Codec<Props, Encoded>;
  /** The props. Give the same field values while nothing changes: the mount compares each field by identity. */
  readonly props: Props;
  /** Receives the component's events, in emission order. */
  readonly onEmit?: ((event: Events) => void) | undefined;
  /** The Layers the component requires. Built once per mount, in the mount's Scope. Keep its identity stable. */
  readonly layer?: Layer.Layer<never> | Layer.Layer<any> | undefined;
  /** Tells apart two mounts of one component in one document. `useId()` is a good key. */
  readonly key?: string | undefined;
}

const sameFields = (a: object, b: object): boolean => {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const names = Object.keys(left);
  return names.length === Object.keys(right).length && names.every((name) => Object.is(left[name], right[name]));
};

/**
 * Mounts an Effect UI component inside an element that a React component
 * renders, and keeps it there for the React component's life. It returns the
 * `ref` of that element.
 *
 * - The React entry renders the host element itself, with the tag and the
 *   attributes main had, and passes it the returned `ref`. The hook adds no
 *   element. A component whose root is a list of siblings returns a
 *   `Fragment` (view.ts), so the siblings are the host element's children.
 * - The props cross as Schema data: encoded with `schema` on the React side,
 *   decoded on the Effect UI side. A render with the same field values does
 *   nothing. A change gives the mounted root new props in place.
 * - Each mount has its own Scope. Unmount stops a mount that is still
 *   starting and closes the Scope, which ends the tree's fibers and removes
 *   its nodes and listeners.
 */
export function useEffectUiMount<Props extends object, Encoded, Events = never>(
  options: EffectUiMountOptions<Props, Encoded, Events>,
): (element: Element | null) => void {
  const { component, schema, layer, key } = options;
  const codec = useMemo(() => ({ encode: Schema.encodeSync(schema), decode: Schema.decodeSync(schema) }), [schema]);
  // State, not a ref: an entry that renders no host element at first mounts when the element appears.
  const [host, setHost] = useState<Element | null>(null);
  const root = useRef<Renderer.Root<unknown, never, Props> | undefined>(undefined);
  const onEmit = useRef(options.onEmit);
  onEmit.current = options.onEmit;

  // Encode only when a field changed, so a host re-render with the same props costs nothing.
  const last = useRef<{ readonly props: Props; readonly encoded: Encoded } | undefined>(undefined);
  if (last.current === undefined || !sameFields(last.current.props, options.props)) {
    last.current = { props: options.props, encoded: codec.encode(options.props) };
  }
  const encoded = last.current.encoded;
  // The encoded props the root has.
  const given = useRef<Encoded | undefined>(undefined);

  useLayoutEffect(() => {
    if (host === null) return;
    const scope = Scope.makeUnsafe("sequential");
    const give = (mounted: Renderer.Root<unknown, never, Props>) => {
      const current = last.current?.encoded as Encoded;
      if (given.current === current) return;
      given.current = current;
      mounted.setProps(codec.decode(current));
    };
    const initial = last.current?.encoded as Encoded;
    given.current = initial;
    const start = BrowserHost.mountEffect(component as never, codec.decode(initial) as never, host, {
      head: false,
      key,
      onEmit: (event: Events) => onEmit.current?.(event),
    }) as Effect.Effect<Renderer.Root<unknown, never, Props>, never, Scope.Scope>;
    const provided = layer === undefined
      ? start
      : Effect.flatMap(Layer.buildWithScope(layer, scope), (context) => Effect.provideContext(start, context));
    const fiber = Effect.runFork(
      provided.pipe(
        Effect.tap((mounted) =>
          Effect.sync(() => {
            root.current = mounted;
            // Props that changed while the mount was starting.
            give(mounted);
          })
        ),
        Scope.provide(scope),
      ),
    );
    return () => {
      root.current = undefined;
      given.current = undefined;
      Effect.runFork(Effect.andThen(Fiber.interrupt(fiber), Scope.close(scope, Exit.void)));
    };
  }, [host, component, codec, layer, key]);

  // New props re-render the tree in place.
  useLayoutEffect(() => {
    if (root.current === undefined || given.current === encoded) return;
    given.current = encoded;
    root.current.setProps(codec.decode(encoded));
  }, [codec, encoded]);

  return setHost;
}
