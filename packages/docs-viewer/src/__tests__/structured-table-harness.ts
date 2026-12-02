// Mounts the structured-table components in the happy-dom test document, as
// the React tests rendered them: the read block, the editor grid, one cell of
// it, and the editor node view with a stand-in editor. Every mount runs its
// Mounts (the cell editors and the furniture), so a test drives real events
// and then waits for the messages with `settle`.
import type { Component, Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import type { TableCell } from "@codecaine-ai/docs-model";
import { Effect, Exit, Layer, Scope } from "effect";
import { StructuredTableNodeView } from "../components/structured-table/editor-node-view";
import { StructuredTableBlock, type StructuredTableBlockProps } from "../components/structured-table/StructuredTableDocsBlock";
import type { TableData } from "../components/structured-table/editor/mutations";
import { TableGrid, TableGridEvents } from "../components/structured-table/editor/TableGrid";
import { EditorBridge } from "../editor/views/effect-ui-node-view";

interface Mounted<Props> {
  readonly container: HTMLElement;
  readonly setProps: (props: Props) => Promise<void>;
  readonly unmount: () => Promise<void>;
}

const live = new Set<Mounted<never>>();

/** Waits for the messages the last events sent: a Mount's report crosses a task, a render a microtask. */
export const settle = async (rounds = 4) => {
  for (let round = 0; round < rounds; round++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** Unmounts every mount of the test. Call it in afterEach. */
export const cleanup = async () => {
  for (const mounted of [...live]) await mounted.unmount();
};

let keys = 0;

async function mount<Props, Events>(
  component: Component.Mountable.Members<Props, Events, any>,
  props: Props,
  options: {
    readonly onEmit?: (event: Events) => void;
    readonly layer?: Layer.Layer<any>;
    readonly container?: HTMLElement;
  } = {},
): Promise<Mounted<Props>> {
  const container = options.container ?? document.body.appendChild(document.createElement("div"));
  const scope = Scope.makeUnsafe("sequential");
  const start = BrowserHost.mountEffect(component as never, props as never, container, {
    head: false,
    key: `structured-table-${++keys}`,
    onEmit: (event: Events) => options.onEmit?.(event),
  }) as Effect.Effect<Renderer.Root<unknown, never, Props>, never, Scope.Scope>;
  const provided = options.layer === undefined
    ? start
    : Effect.flatMap(Layer.buildWithScope(options.layer, scope), (context) => Effect.provideContext(start, context));
  const root = await Effect.runPromise(Scope.provide(provided, scope));
  await settle();
  const mounted: Mounted<Props> = {
    container,
    setProps: async (next) => {
      root.setProps(next);
      await settle();
    },
    unmount: async () => {
      if (!live.delete(mounted as Mounted<never>)) return;
      await Effect.runPromise(Scope.close(scope, Exit.void));
      if (options.container === undefined) container.remove();
    },
  };
  live.add(mounted as Mounted<never>);
  return mounted;
}

/** The read block, as `<StructuredTableBlock {...props} />` rendered it. */
export const renderBlock = (props: StructuredTableBlockProps) => mount(StructuredTableBlock, props);

export type GridEvent = typeof TableGridEvents.Type;

/** The editor grid, with every event it emits. */
export async function renderGrid(data: TableData, options: { readonly editable?: boolean; readonly ariaLabel?: string } = {}) {
  const events: Array<GridEvent> = [];
  const props = (next: TableData) => ({
    data: next,
    editable: options.editable ?? true,
    ...(options.ariaLabel === undefined ? {} : { ariaLabel: options.ariaLabel }),
  });
  const mounted = await mount(TableGrid, props(data), { onEmit: (event) => events.push(event) });
  return {
    ...mounted,
    events,
    rerender: (next: TableData) => mounted.setProps(props(next)),
    /** The committed edits, as [row, col, value] (header row = -1). */
    commits: () =>
      events.flatMap((event): Array<[number, number, TableCell]> =>
        event._tag === "CommittedCell"
          ? [[event.row, event.col, event.value]]
          : event._tag === "CommittedHeader"
          ? [[-1, event.col, event.value]]
          : []
      ),
  };
}

/**
 * One edit-mode cell: a body cell ("Row 1, column 1") under an empty header,
 * or with `header` the only header cell ("Column 1 header", ghost "Column 1").
 */
export async function renderCell(value: TableCell, options: { readonly header?: boolean; readonly container?: HTMLElement } = {}) {
  const dataOf = (next: TableCell): TableData => (options.header ? { columns: [next], rows: [] } : { columns: [""], rows: [[next]] });
  const events: Array<GridEvent> = [];
  const mounted = await mount(TableGrid, { data: dataOf(value), editable: true }, {
    onEmit: (event) => events.push(event),
    ...(options.container === undefined ? {} : { container: options.container }),
  });
  const element = mounted.container.querySelectorAll<HTMLElement>('[role="textbox"]')[options.header ? 0 : 1]!;
  return {
    ...mounted,
    element,
    rerender: (next: TableCell) => mounted.setProps({ data: dataOf(next), editable: true }),
    commits: () =>
      events.flatMap((event) => (event._tag === "CommittedCell" || event._tag === "CommittedHeader" ? [event.value] : [])),
  };
}

/**
 * The editor node view of a table, with a stand-in editor: `calls` gets each
 * attrs write as `{ blockProps }` (what `updateAttributes` got), and
 * `history` each editor action ("focus", "undo", "redo"). With `live`, each
 * write comes back as the node's new attrs, as a real editor's render cycle
 * does; with `undoable`, undo and redo also walk those writes.
 */
export async function renderView(
  blockProps: Record<string, unknown>,
  options: { readonly editable?: boolean; readonly live?: boolean; readonly undoable?: boolean } = {},
) {
  const calls: Array<Record<string, unknown>> = [];
  const history: Array<string> = [];
  const editor = { isDestroyed: false, view: { focus: () => history.push("focus") } };
  const layer = Layer.succeed(EditorBridge, { editor: editor as never, views: new Map() });
  let current = blockProps;
  const past: Array<Record<string, unknown>> = [];
  let future: Array<Record<string, unknown>> = [];
  const props = () => ({
    attrs: { blockId: "tbl-1", blockProps: current, blockText: null },
    node: "docStructuredTable",
    view: 1,
    editable: options.editable ?? true,
    context: {},
  });
  // Set once mounted: the writes that come back as attrs.
  let feed: (() => void) | undefined;
  const mounted = await mount(StructuredTableNodeView, props(), {
    layer,
    onEmit: (event) => {
      if (event._tag === "RequestedAttrs") {
        const next = event.attrs.blockProps ?? {};
        calls.push({ blockProps: next });
        if (options.live || options.undoable) {
          past.push(current);
          future = [];
          current = next;
          feed?.();
        }
        return;
      }
      history.push(event.action);
      if (!options.undoable || event.action === "focus") return;
      const from = event.action === "undo" ? past : future;
      const to = event.action === "undo" ? future : past;
      const next = from.pop();
      if (!next) return;
      to.push(current);
      current = next;
      feed?.();
    },
  });
  feed = () => queueMicrotask(() => void mounted.setProps(props()));
  return { ...mounted, calls, history };
}

/** Gives an element a fixed border box, as layout would. */
export function mockRect(element: Element, rect: { left: number; top: number; width: number; height: number }) {
  (element as HTMLElement).getBoundingClientRect = () =>
    ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      toJSON: () => rect,
    }) as DOMRect;
}

/** Edit-mode and read-mode cells in grid order: header row left-to-right, then body rows. */
export const gridCells = (container: ParentNode): Array<HTMLElement> =>
  Array.from(container.querySelectorAll<HTMLElement>('[role="textbox"]'));

export const query = (container: ParentNode, selector: string): HTMLElement | null =>
  container.querySelector<HTMLElement>(selector);
