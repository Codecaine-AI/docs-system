import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { InteractionSurfaceBlock, signatureTail, type InteractionSurfaceBlockProps, type InteractionSurfaceOperation } from "../components/interaction-surface/InteractionSurfaceDocsBlock";
import { mountComponent, mountView, type Mounted } from "../effect-ui/testing/mount";

const mounts: Array<Mounted<unknown, unknown>> = [];
afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

/** Mounts the block, as React's `render` did. `rerender` gives it new props. */
async function render(props: InteractionSurfaceBlockProps) {
  const mounted = await mountComponent(InteractionSurfaceBlock, props);
  mounts.push(mounted as Mounted<unknown, unknown>);
  return { container: mounted.container, rerender: (next: InteractionSurfaceBlockProps) => mounted.setProps(next) };
}

/** Mounts a descriptor's view. `unmount` removes it. */
async function renderView(view: Parameters<typeof mountView>[0]) {
  const mounted = await mountView(view);
  mounts.push(mounted as Mounted<unknown, unknown>);
  return { container: mounted.container, unmount: () => mounted.unmount() };
}

/** Fires an event, then waits for the render it causes. */
async function fire(run: () => void) {
  run();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function opRow(operationName: string): Element | null {
  return document.querySelector(`[data-interaction-operation="${operationName}"]`);
}

function summaryOf(operationName: string): HTMLElement {
  const summary = opRow(operationName)?.querySelector<HTMLElement>(":scope > details > summary");
  if (!summary) throw new Error(`no summary row for ${operationName}`);
  return summary;
}

/** The op's example-call text per CodeLines row, in order. */
function callLines(operationName: string): string[] {
  return Array.from(opRow(operationName)?.querySelectorAll("[data-op-call] [data-code-line]") ?? []).map(
    (line) => line.querySelector('[data-line-text="true"]')?.textContent ?? "",
  );
}

function sheet(): string {
  return Array.from(document.querySelectorAll('[data-docs-block-type="interaction-surface"] style'))
    .map((style) => style.textContent ?? "")
    .join("\n");
}

describe("InteractionSurfaceBlock — one reference panel", () => {
  it.each([
    ["puts the title, as written, in the panel head beside the family tile", async () => {
      await render({ id: "surface-1", title: "file-tree entry operations", operations: [{ name: "file-tree.addEntry", params: [{ name: "path", type: "string" }] }] });
      expect(document.querySelector("[data-card-shell]")).toBeNull();
      const header = document.querySelector("[data-operations-header]") as HTMLElement;
      expect(header.querySelector("[data-ref-tile]")?.getAttribute("aria-hidden")).toBe("true");
      // Not title-cased: the author's words stand.
      expect(header.querySelector("[data-operations-title]")?.textContent).toBe("file-tree entry operations");
      expect(document.querySelector("[data-operations-count]")).toBeNull();
    }],
    ["falls back to a plain Operations head without a title", async () => {
      await render({ id: "surface-untitled", operations: [{ name: "only.op" }] });
      expect(document.querySelector("[data-operations-title]")?.textContent).toBe("Operations");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("keeps the real dotted name everywhere: line and DOM hook", async () => {
    await render({ id: "surface-names", operations: [
          { name: "state-shape.addField", params: [{ name: "field", type: "Field" }] },
          { name: "insertBlock", params: [{ name: "blockId", type: "string" }] },
        ] });
    const name = summaryOf("state-shape.addField").querySelector("[data-operation-name]") as HTMLElement;
    // A span, not <code>: hosts paint inline-code chips on every <code>.
    expect(name.tagName).toBe("SPAN");
    expect(name.querySelector("[data-has-description]")?.textContent).toBe("state-shape.addField");
    // Colored as a member call: receiver (variable role), dot, method (function role).
    expect(name.querySelector('[data-sig-token="receiver"]')?.textContent).toBe("state-shape");
    expect(name.querySelector('[data-sig-token="name"]')?.lastChild?.textContent).toBe("addField");
    // Collapsed, params are elided: the full list is the signature pane's.
    expect(name.querySelector('[data-operation-tail]')?.textContent).toBe("(…)");
    expect(name.querySelector('[data-operation-tail] [data-sig-token="param"]')).toBeNull();
    expect(summaryOf("insertBlock").querySelector('[data-sig-token="receiver"]')).toBeNull();
    // The whole panel is one code surface (dark in both page modes).
    expect(document.querySelector('[data-docs-block-type="interaction-surface"]')?.getAttribute("data-code-surface")).toBe("true");
    expect(document.body.textContent).not.toContain("Add Field");
  });

  it("shows the authored example call as Dark+ code, never a typed signature", async () => {
    const exampleCall = 'file-tree.addEntry({\n  path: "src/config.ts",\n  change: "added",\n  done: true,\n  depth: 2,\n})';
    await render({ id: "surface-call", operations: [
          {
            name: "file-tree.addEntry",
            description: "Append a path entry to the tree",
            params: [{ name: "path", type: "string" }, { name: "change", type: '"added" | "removed"', required: false }],
            returns: "FileTreeEntriesPatch",
            exampleCall,
          },
          { name: "file-tree.removeEntry", params: [{ name: "path", type: "string" }] },
        ] });
    // The authored text, line for line; the purpose is never in the code.
    expect(callLines("file-tree.addEntry")).toEqual(exampleCall.split("\n"));
    expect(opRow("file-tree.addEntry")?.querySelector("[data-op-call]")?.textContent).not.toContain("Append");
    // No typed signature pane: names and types live in the params ledger only.
    expect(document.querySelector("[data-op-sig]")).toBeNull();
    const call = opRow("file-tree.addEntry")!.querySelector("[data-op-call]")!;
    const roles = (line: number) =>
      Array.from(call.querySelectorAll("[data-code-line]")[line]!.querySelectorAll("[data-sig-token]")).map((token) => `${token.getAttribute("data-sig-token")}:${token.textContent}`);
    expect(roles(0)).toEqual(["receiver:file-tree", "punct:.", "name:addEntry", "punct:(", "punct:{"]);
    expect(roles(1)).toEqual(["key:path", "punct::", 'string:"src/config.ts"', "punct:,"]);
    expect(roles(3)).toEqual(["key:done", "punct::", "boolean:true", "punct:,"]);
    expect(roles(4)).toEqual(["key:depth", "punct::", "number:2", "punct:,"]);
    // No exampleCall: the Call row is the params list alone, no empty pane.
    const remove = opRow("file-tree.removeEntry")!.querySelector('[data-op-row="call"]') as HTMLElement;
    expect(remove.querySelector("[data-op-call]")).toBeNull();
    expect(remove.hasAttribute("data-has-code")).toBe(false);
    expect(remove.querySelector("[data-op-params] [data-field-row]")).not.toBeNull();
  });

  it("colors code with the code syntax roles on the line, in the call, and in the Returns card head", async () => {
    await render({ id: "surface-tokens", operations: [{ name: "state.update", params: [{ name: "key", type: "string" }], returns: "(result: { ok: boolean }) => void", exampleCall: 'state.update({ key: "a" })' }] });
    const rule = opRow("state.update")!.querySelector('[data-op-card-head="returns"] [data-op-return-type]')!;
    expect(Array.from(rule.querySelectorAll('[data-sig-token="type"] [data-sig-token]')).map((token) => `${token.getAttribute("data-sig-token")}:${token.textContent}`))
      .toEqual(["punct:(", "key:result", "punct::", "punct:{", "key:ok", "punct::", "type-name:boolean", "punct:}", "punct:)", "punct:=>", "keyword:void"]);
    const css = sheet();
    expect(css).toContain('[data-op-call] [data-sig-token="name"]{color:var(--docs-interaction-sig-name,var(--syntax-function,');
    // Operators read as typed (`=>` never a ligature) on the line, in the code panes, the ledgers and the
    // rules, beating code.css's per-line ligature rule (0,3,0).
    expect(css).toContain('[data-docs-block-type="interaction-surface"][data-docs-block-type] :is([data-operation-name],[data-operation-name] *,[data-op-row] [data-code-line],[data-op-row] [data-code-line] *,[data-op-row],[data-op-row] *,[data-op-card-head] *){font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0}');
    // The same roles color the call, the operation line, and the card heads.
    const sig = ":is([data-op-call],[data-operation-name],[data-op-card-head])";
    expect(css).toContain(`${sig} :is([data-sig-token="receiver"],[data-sig-token="param"],[data-sig-token="key"]){color:var(--syntax-key,`);
    expect(css).toContain(`${sig} :is([data-sig-token="type"],[data-sig-token="type-name"]){color:var(--docs-interaction-sig-type,var(--syntax-type,`);
    expect(css).toContain(`${sig} :is([data-sig-token="punct"],[data-sig-token="optional"],[data-sig-token="returns"]){color:var(--docs-interaction-sig-punct,var(--syntax-punctuation,`);
  });
});

describe("InteractionSurfaceBlock — operation rows", () => {
  const OPERATIONS: InteractionSurfaceOperation[] = [
    {
      name: "table.walk",
      kind: "query",
      description: "Walk the table",
      params: [
        { name: "opts", required: false, description: "Traversal options", fields: [{ name: "depth", type: "number", description: "How deep to walk" }, { name: "filter", type: "string", required: false }] },
        { name: "visitor", type: "fn" },
      ],
      returns: "Row[]",
    },
    { name: "table.put", kind: "action", params: [{ name: "cell", type: "string" }] },
    { name: "table.changed", kind: "event", returns: "() => void" },
    { name: "table.unbadged" },
  ];

  it("starts every operation closed, re-renders without resetting a toggle", async () => {
    const { rerender } = await render({ id: "surface-rows", operations: OPERATIONS });
    for (const { name } of OPERATIONS) {
      const details = summaryOf(name).parentElement as HTMLDetailsElement;
      expect(details.hasAttribute("open")).toBe(false);
      expect(details.querySelector(":scope > summary [data-operation-tip]")).not.toBeNull();
    }
    await fire(() => fireEvent.click(summaryOf("table.put")));
    await rerender({ id: "surface-rows", title: "Renamed", operations: OPERATIONS });
    expect(summaryOf("table.put").parentElement?.hasAttribute("open")).toBe(true);
    expect(summaryOf("table.walk").parentElement?.hasAttribute("open")).toBe(false);
  });

  it("mirrors the open state onto the summary's aria-expanded", async () => {
    await render({ id: "surface-aria", operations: OPERATIONS });
    const summary = summaryOf("table.walk");
    const details = summary.parentElement as HTMLDetailsElement;
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    details.open = true;
    await fire(() => details.dispatchEvent(new Event("toggle")));
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    details.open = false;
    await fire(() => details.dispatchEvent(new Event("toggle")));
    expect(summary.getAttribute("aria-expanded")).toBe("false");
  });

  it("draws each line as chevron, described name with the elided tail, and a visible kind chip; the purpose lives in the name's tooltip", async () => {
    await render({ id: "surface-rows", operations: OPERATIONS });
    for (const [name, kind] of [["table.walk", "query"], ["table.put", "action"], ["table.changed", "event"], ["table.unbadged", "action"]] as const) {
      const summary = summaryOf(name);
      expect(opRow(name)?.getAttribute("data-operation-kind")).toBe(kind);
      expect(summary.querySelector("[data-disclosure-chevron]")?.getAttribute("aria-hidden")).toBe("true");
      // No badge or purpose line in the open body: the kind shows on the row's chip.
      expect(opRow(name)!.querySelector("[data-operation-body] [data-operation-kind-badge]")).toBeNull();
      expect(opRow(name)!.querySelector("[data-operation-intro]")).toBeNull();
      // The name is a described name whose tooltip leads with the kind badge.
      const nameEl = summary.querySelector("[data-operation-name]") as HTMLElement;
      const target = nameEl.querySelector("[data-has-description]") as HTMLElement;
      const tip = nameEl.querySelector('[role="tooltip"][data-operation-tip]') as HTMLElement;
      expect(target.textContent).toBe(name);
      expect(tip.querySelector("[data-operation-kind-badge]")?.textContent).toBe(kind);
      // Inside the summary (already one tab stop) the name adds no second one.
      expect(target.hasAttribute("tabindex")).toBe(false);
      expect(target.hasAttribute("aria-describedby")).toBe(false);
      // The closed row shows the kind as a chip at the row end, and the
      // summary is labelled by its name (with tail) and that chip.
      const kindEl = summary.querySelector("[data-op-kind-chip]") as HTMLElement;
      expect(kindEl.getAttribute("data-op-kind-chip")).toBe(kind);
      expect(kindEl.textContent).toBe(kind);
      expect(kindEl.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      expect(summary.getAttribute("aria-labelledby")).toBe(`${nameEl.id} ${kindEl.id}`);
    }
    expect(summaryOf("table.walk").querySelector("[data-operation-tail]")?.textContent).toBe("(…) → Row[]");
    expect(summaryOf("table.changed").querySelector("[data-operation-tail]")?.textContent).toBe("() → () => void");
    expect(summaryOf("table.unbadged").querySelector("[data-operation-tail]")?.textContent).toBe("()");
    const css = sheet();
    // A long return type wraps under the name with a hanging indent; nothing truncates it.
    expect(css).toContain("text-indent:calc(-1 * var(--ds-space-4));white-space:normal;overflow-wrap:anywhere");
    expect(css).not.toContain("text-overflow:ellipsis");
    // Keyboard: focusing the summary shows the tooltip; hover uses the shared dwell.
    expect(css).toContain("[data-operation-line]:focus-visible [data-description-tip]{opacity:1;visibility:visible");
    expect(css).toContain("transition-delay:var(--docs-tip-delay,450ms)");
    // The panel never clips the tooltip: no overflow clip on the block itself.
    expect(css).not.toMatch(/\[data-docs-block-type="interaction-surface"\]\{[^}]*overflow:hidden/);
    // The purpose is the tooltip's second line and the summary's description.
    const purpose = summaryOf("table.walk").querySelector("[data-operation-tip] [data-operation-tip-purpose]") as HTMLElement;
    expect(purpose.textContent).toBe("Walk the table");
    expect(summaryOf("table.walk").getAttribute("aria-describedby")).toBe(purpose.id);
    expect(summaryOf("table.put").hasAttribute("aria-describedby")).toBe(false);
  });

  it("builds the collapsed tail from elided params and the return type", async () => {
    expect(signatureTail({ name: "a.b" })).toBe("()");
    expect(signatureTail({ name: "a.b", returns: "R" })).toBe("() → R");
    expect(signatureTail({ name: "a.b", params: [{ name: "x", type: "string" }, { name: "y", required: false }], returns: "R" })).toBe("(…) → R");
    // A call-form name already shows its arguments: the tail is the return type alone.
    expect(signatureTail({ name: 'reduce(state, { type: "open" })', params: [{ name: "state" }], returns: "S" })).toBe(" → S");
  });

  it("gives every param a shared ledger row with its type; the description opens when the reader clicks the row", async () => {
    await render({ id: "surface-notes", operations: OPERATIONS });
    const op = opRow("table.walk")!;
    expect(op.querySelector('[data-op-card="params"] > [data-op-card-head]')?.textContent).toBe("Parameters");
    const rows = Array.from(op.querySelectorAll("[data-op-params] [data-field-row]")) as HTMLElement[];
    expect(rows.map((row) => row.getAttribute("data-param-note"))).toEqual(["table.walk.opts", "table.walk.opts.depth", "table.walk.opts.filter", "table.walk.visitor"]);
    expect(rows.map((row) => row.getAttribute("data-field-depth"))).toEqual(["0", "1", "1", "0"]);
    const opts = rows[0]!;
    expect(opts.querySelector('[data-field-token="name"]')?.textContent).toBe("opts");
    expect(opts.querySelector('[data-field-token="optional"] [data-sr-only]')?.textContent).toBe(" (optional)");
    // The shared ledger: the description is hidden until the reader opens the row.
    const toggle = opts.querySelector("button[data-field-toggle]") as HTMLElement;
    const note = document.getElementById(toggle.getAttribute("aria-controls")!) as HTMLElement;
    expect(note.textContent).toBe("Traversal options");
    expect(note.hasAttribute("data-closed")).toBe(true);
    await fire(() => fireEvent.click(toggle));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(note.hasAttribute("data-closed")).toBe(false);
    // Nested params hang off their parent with the file tree's elbows.
    expect(Array.from(rows[1]!.querySelectorAll(".docs-tree__guides > i")).map((guide) => guide.getAttribute("data-g"))).toEqual(["tee"]);
    expect(Array.from(rows[2]!.querySelectorAll(".docs-tree__guides > i")).map((guide) => guide.getAttribute("data-g"))).toEqual(["end"]);
    expect(rows[2]!.querySelector('[data-field-token="type"]')?.textContent).toBe("string");
    expect(rows[2]!.querySelector('[data-field-token="note"]')).toBeNull();
    expect(rows[2]!.querySelector("button[data-field-toggle]")).toBeNull();
    // No parameters and no example call: no Parameters card, no empty ledger.
    expect(opRow("table.changed")?.querySelector('[data-op-card="params"]')).toBeNull();
    expect(opRow("table.changed")?.querySelector("[data-op-params]")).toBeNull();
  });

  it("puts Parameters and Returns in separate full-width cards; a bare return type is a Returns head alone", async () => {
    await render({ id: "surface-returns", operations: OPERATIONS });
    const returns = opRow("table.changed")?.querySelector('[data-op-card="returns"]') as HTMLElement;
    expect(returns.querySelector("[data-op-card-head]")?.textContent).toBe("Returns() => void");
    expect(returns.querySelector("[data-op-return-type]")?.textContent).toBe("() => void");
    // No returnShape: the card is its head and nothing else.
    expect(returns.querySelector('[data-op-row="returns"]')).toBeNull();
    const cards = (name: string) => Array.from(opRow(name)!.querySelectorAll("[data-operation-body] [data-op-cards] > [data-op-card]")).map((card) => card.getAttribute("data-op-card"));
    expect(cards("table.changed")).toEqual(["returns"]);
    expect(cards("table.walk")).toEqual(["params", "returns"]);
    // Neither params, example call, nor returns: an empty body, no cards.
    expect(opRow("table.unbadged")?.querySelector("[data-op-cards]")).toBeNull();
    const css = sheet();
    // Nested list: the block is one framed panel, and an open operation lifts
    // in place to a lighter framed surface, with no page-background gap.
    expect(css).toContain('[data-docs-block-type="interaction-surface"]{container-type:inline-size;margin:var(--ds-space-4) 0;color:var(--docs-text,#2a2a2a);background:var(--op-bg);border:var(--op-frame);border-radius:var(--op-radius);');
    expect(css).toContain("[data-operations-list]{display:flex;flex-direction:column;padding:var(--op-list-inset)}");
    expect(css).toContain("[data-interaction-operation]:has(>[data-operation-disclosure][open]){margin-block:var(--ds-space-1);background:var(--op-raise-bg);box-shadow:inset 0 0 0 var(--op-rule-w) var(--op-edge)}");
    expect(css).not.toContain("--op-gap");
    // Parameters and Returns are framed cards on the panel tone, inset 12px on
    // both sides of the open operation, and the Returns head opens with an arrow.
    expect(css).toContain("--op-zone-inset:var(--ds-space-3);");
    expect(css).toContain("[data-op-cards]{display:flex;flex-direction:column;gap:var(--ds-space-2);padding:0 var(--op-zone-inset) var(--op-zone-inset)}");
    expect(css).toContain("[data-op-card]{min-width:0;container-type:inline-size;background:var(--op-bg);border:var(--op-rule-w) solid var(--op-edge);border-radius:var(--op-radius)}");
    expect(css).toContain('[data-op-card="returns"]>[data-op-card-head]::before{content:"→" / "";');
    // The head bar is a sans heading in ink.
    expect(css).toContain("font-size:var(--docs-interaction-column-head-text-size,13px);font-weight:var(--ds-font-weight-semibold);line-height:1.4;color:var(--docs-interaction-column-head-fg,var(--docs-ink,#1f1f1f))");
    // List beside code at the shared 44/56 split once the CARD (the size
    // container) is 560px; the code pane keeps at least 260px. Stacking is
    // the narrow-screen last resort only. The insets come out of the list
    // column, which pays them from spacing (pad, gap, right padding) and 4px
    // of the name column, so the code pane and the type column keep their width.
    expect(css).toContain("@container (min-width:560px){[data-op-row][data-has-list][data-has-code]{grid-template-columns:minmax(min(calc(360px - var(--op-list-take)),calc(100% - 260px)),calc(var(--docs-pane-split,44%) - var(--op-list-take))) minmax(260px,1fr)}");
    expect(css).toContain("--fl-name-w:calc(min(calc(var(--docs-shape-name-width,24ch) + 8ch),var(--shape-name-fit,var(--docs-shape-name-width,24ch))) - var(--ds-space-1));");
    expect(css).toContain("[data-op-list]{min-width:0;padding:var(--ds-space-0-5) 0 var(--ds-space-1-5);--fl-pad-x:var(--ds-space-3)}");
    expect(css).toContain("[data-op-list] [data-field-row]{column-gap:var(--ds-space-3);padding-right:var(--ds-space-1)}");
  });

  it("links param rows to the example-call lines that set them: hover lights both sides, click pins, Escape clears", async () => {
    await render({ id: "surface-link", operations: [
          { name: "table.put", params: [{ name: "cell", description: "The target cell", fields: [{ name: "row", type: "number" }] }], exampleCall: "table.put({\n  cell: {\n    row: 2,\n  },\n})" },
          { name: "table.clear", params: [{ name: "cell", type: "string" }], exampleCall: 'table.clear({ cell: "a" })' },
        ] });
    const put = opRow("table.put")!;
    const note = put.querySelector('[data-param-note="table.put.cell"]') as HTMLElement;
    const litLines = () => Array.from(put.querySelectorAll("[data-code-line][data-lit]")).map((line) => line.getAttribute("data-code-line"));
    await fire(() => fireEvent.pointerEnter(note));
    expect(litLines()).toEqual(["2", "3", "4"]);
    await fire(() => fireEvent.pointerLeave(note));
    const rowNote = put.querySelector('[data-param-note="table.put.cell.row"]') as HTMLElement;
    await fire(() => fireEvent.pointerEnter(rowNote));
    expect(litLines()).toEqual(["3"]);
    await fire(() => fireEvent.pointerLeave(rowNote));
    await fire(() => fireEvent.pointerEnter(note));
    // Same-named param in ANOTHER op never lights (separate LinkGroups).
    expect(opRow("table.clear")?.querySelectorAll("[data-lit]")).toHaveLength(0);
    await fire(() => fireEvent.pointerLeave(note));
    await fire(() => fireEvent.click(note));
    expect(put.querySelectorAll("[data-pinned]").length).toBeGreaterThan(0);
    await fire(() => fireEvent.keyDown(window, { key: "Escape" }));
    expect(put.querySelectorAll("[data-pinned]")).toHaveLength(0);
  });

  it("shows a returned object as a Returns ledger beside its example, linked on its own", async () => {
    await render({ id: "surface-return", operations: [
          {
            name: "prepare",
            params: [{ name: "path", type: "string" }],
            returns: "Prepared",
            returnShape: { fields: [{ name: "path", type: "string", description: "Where it landed." }], example: '{"path":"src/a.ts"}' },
          },
        ] });
    const card = opRow("prepare")!;
    expect(card.querySelectorAll("details")).toHaveLength(1);
    const output = card.querySelector("[data-operation-body] [data-operation-output]") as HTMLElement;
    expect(output.querySelector("[data-op-return-type]")?.textContent).toBe("Prepared");
    expect(output.querySelector('[data-shape-path="path"] [data-field-token="note"]')?.textContent).toBe("Where it landed.");
    const example = card.querySelector("[data-op-example]") as HTMLElement;
    expect(example.hasAttribute("data-code-surface")).toBe(true);
    expect(example.querySelector("[data-shape-example]")?.getAttribute("aria-label")).toBe("Prepared example");
    expect(card.querySelector('[data-op-row="returns"]')?.getAttribute("data-has-code")).toBe("true");
    await fire(() => fireEvent.pointerEnter(output.querySelector('[data-shape-path="path"]')!));
    expect(example.querySelectorAll("[data-code-line][data-lit]").length).toBeGreaterThan(0);
    // The returned field and the same-named param never light each other.
    expect(card.querySelectorAll('[data-op-row="call"] [data-lit]')).toHaveLength(0);
  });
});

describe("native return-shape descriptor", () => {
  it("retains output fields and example with independent linking", async () => {
    const { descriptors } = await import("../components/interaction-surface/descriptor");
    await renderView((h) => descriptors[0]!.render(
      h,
      { id: "native-return", type: "interaction-surface", props: { operations: [{ name: "prepare", params: [{ name: "path", type: "string" }], returns: "Prepared", returnShape: { fields: [{ name: "path", type: "string" }], example: '{"path":"src/a.ts"}' } }] }, children: [] },
      { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null },
    ));
    const output = document.querySelector("[data-operation-output]")!;
    expect(output.querySelector("[data-op-return-type]")?.textContent).toBe("Prepared");
    expect(document.querySelector("[data-op-example] [data-shape-example]")?.textContent).toContain("src/a.ts");
    await fire(() => fireEvent.pointerEnter(output.querySelector('[data-shape-path="path"]')!));
    expect(document.querySelectorAll("[data-op-example] [data-code-line][data-lit]").length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-op-row="call"] [data-lit]')).toHaveLength(0);
  });

  it.each([
    ["passes an authored exampleCall through and rejects a non-string one", async () => {
      const { descriptors } = await import("../components/interaction-surface/descriptor");
      const renderOps = (operations: unknown[]) => renderView((h) => descriptors[0]!.render(
        h,
        { id: "native-call", type: "interaction-surface", props: { operations }, children: [] },
        { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null },
      ));
      const { container, unmount } = await renderOps([{ name: "prepare", params: [{ name: "path", type: "string" }], exampleCall: 'prepare({ path: "src/a.ts" })' }]);
      expect(container.querySelector('[data-op-call] [data-line-text="true"]')?.textContent).toBe('prepare({ path: "src/a.ts" })');
      await unmount();
      const invalid = await renderOps([{ name: "prepare", exampleCall: 42 }]);
      expect(invalid.container.textContent).toContain("Invalid Interaction Surface block");
    }],
    ["rejects malformed returned fields instead of silently dropping them", async () => {
      const { descriptors } = await import("../components/interaction-surface/descriptor");
      for (const returnShape of [{ fields: [{ type: "string" }] }, { fields: [], example: 42 }]) {
        const { container, unmount } = await renderView((h) => descriptors[0]!.render(
          h,
          { id: "invalid-output", type: "interaction-surface", props: { operations: [{ name: "prepare", returnShape }] }, children: [] },
          { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null },
        ));
        expect(container.textContent).toContain("Invalid Interaction Surface block");
        await unmount();
      }
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("InteractionSurfaceBlock — State Shape parity", () => {
  const item = (id: string) => ({ id, kind: "code-review", instructions: "Review the diff.", provision: "none", evidence: ["findings"] });
  const operation = {
    name: "plan.read",
    kind: "query" as const,
    params: [{ name: "id", type: "string" }],
    returns: "Plan",
    returnShape: {
      fields: [{ name: "steps", type: "Step[]", fields: [{ name: 'kind "code-review" adds', type: "{ model?: string }" }] }],
      example: JSON.stringify({ steps: [item("s1"), item("s2"), item("s3"), item("s4")] }),
    },
  };

  it("folds a long returned-example array to its first item and a more button", async () => {
    await render({ id: "parity", operations: [operation] });
    const pane = () => Array.from(document.querySelectorAll('[data-op-example] [data-code-line]')).filter((line) => !line.querySelector("[data-fold-hidden]")).map((line) => line.textContent).join("\n");
    expect(pane()).toContain('"s1"');
    expect(pane()).not.toContain('"s3"');
    await fire(() => fireEvent.click(document.querySelector("[data-fold-more]") as HTMLButtonElement));
    expect(pane()).toContain('"s4"');
  });

  it("gives both cards one name column that fits the operation's longest name", async () => {
    await render({ id: "parity", operations: [operation] });
    const op = document.querySelector('[data-interaction-operation="plan.read"]') as HTMLElement;
    expect(op.style.getPropertyValue("--shape-name-fit")).toBe("27ch");
  });
});
