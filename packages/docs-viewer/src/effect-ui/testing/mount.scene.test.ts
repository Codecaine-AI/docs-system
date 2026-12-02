import { describe, expect, test } from "bun:test"
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { componentHtml, mountComponent, mountView, viewHtml } from "./mount"

const CounterMessage = UiSchema.TaggedEnum({ ClickedAdd: {} })
const CounterEvents = UiSchema.TaggedEnum({ Reached: { count: Schema.Number } })
const Counter = Html.component({
  name: "Counter",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Struct({ count: Schema.Number }),
  message: CounterMessage,
  events: CounterEvents,
}).make({
  init: () => ({ count: 0 }),
  update: { ClickedAdd: ($) => $.evolve({ count: (count) => count + 1 }).emit(CounterEvents.Reached({ count: $.model.count + 1 })) },
  view: (h, model) => h.button.attr("type", "button").on("click", CounterMessage.ClickedAdd()).children(`${h.props.label}: ${model.count}`),
})

describe("the happy-dom mount helpers", () => {
  test("mountComponent mounts with BrowserHost, takes clicks and new props, and unmounts", async () => {
    const mounted = await mountComponent(Counter, { label: "Count" })
    const button = mounted.container.querySelector("button")!
    expect(button.textContent).toBe("Count: 0")
    button.click()
    await mounted.settle()
    expect(button.textContent).toBe("Count: 1")
    expect(mounted.emitted).toEqual([CounterEvents.Reached({ count: 1 })])
    await mounted.setProps({ label: "Total" })
    expect(mounted.container.querySelector("button")).toBe(button)
    expect(button.textContent).toBe("Total: 1")
    await mounted.unmount()
    expect(mounted.container.isConnected).toBe(false)
  })

  test("mountView, viewHtml and componentHtml give a view function's nodes and a component's HTML", async () => {
    const mounted = await mountView((h) => [h.b("one"), " two"])
    expect(mounted.container.innerHTML).toBe("<b>one</b> two")
    await mounted.unmount()
    expect(await viewHtml((h) => h.i.attr("title", "a&b").children("<x>"))).toBe('<i title="a&amp;b">&lt;x&gt;</i>')
    expect(await componentHtml(Counter, { label: "Count" })).toBe('<button type="button">Count: 0</button>')
  })
})
