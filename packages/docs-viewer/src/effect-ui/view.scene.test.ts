import { describe, expect, test } from "bun:test"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { mountComponent, viewHtml } from "./testing/mount"
import { Fragment, flatView } from "./view"

const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ rows: Schema.Array(Schema.String) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => Fragment(h, { slots: { children: h.props.rows.map((row) => h.p.key(row).attr("data-row", row).children(row)) } }),
})

describe("Fragment", () => {
  test("a root of siblings mounts with no element of its own, and follows new props in place", async () => {
    const mounted = await mountComponent(Rows, { rows: ["a", "b"] })
    const rows = () => [...mounted.container.children].map((row) => `${row.tagName}:${row.getAttribute("data-row")}`)
    expect(rows()).toEqual(["P:a", "P:b"])
    const first = mounted.container.firstElementChild

    await mounted.setProps({ rows: ["c", "a", "d"] })
    expect(rows()).toEqual(["P:c", "P:a", "P:d"])
    // The keyed row kept its node.
    expect(mounted.container.children[1]).toBe(first!)

    // An empty list leaves no element and no text: only the renderer's empty anchor node.
    await mounted.setProps({ rows: [] })
    expect(mounted.container.children.length).toBe(0)
    expect(mounted.container.textContent).toBe("")
    await mounted.setProps({ rows: ["z"] })
    expect(rows()).toEqual(["P:z"])

    const container = mounted.container
    await mounted.unmount()
    expect(container.childNodes.length).toBe(0)
  })
})

describe("flatView", () => {
  test("several views, some of them lists, become one flat list", async () => {
    const html = await viewHtml((h) => flatView<never>("a", [h.b("b"), "c"], null, h.i("d"), [false, undefined]))
    expect(html).toBe("a<b>b</b>c<i>d</i>")
  })
})
