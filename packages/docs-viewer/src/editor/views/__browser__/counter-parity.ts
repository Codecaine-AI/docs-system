import type { Locator } from "playwright"
import { hasText, type BrowserCheck } from "../../../effect-ui/testing/browser-check"

type Counter = { name: string; selector: string }
type DocumentJson = { content: Array<{ type: string; attrs?: { label?: string }; content?: Array<{ text?: string }> }> }

const control = (card: Locator, name: string) => card.getByTestId(name)

/** Observe the same editor interactions in the archived and current Chromium fixtures. */
export const observeCounterParity = async (check: BrowserCheck, primary: Counter, secondary: Counter) => {
  const { page, call } = check
  const first = page.locator(primary.selector)
  const second = page.locator(secondary.selector)
  const read = async (card: Locator) => ({
    label: await control(card, "label").textContent(),
    increment: await control(card, "increment").textContent(),
    rename: await control(card, "rename").textContent(),
  })
  const capture = async () => {
    const doc = await call<DocumentJson>("doc")
    return {
      primary: await read(first),
      secondary: await read(second),
      document: doc.content.map((node) => ({
        type: node.type === primary.name ? "primary" : node.type === secondary.name ? "secondary" : node.type,
        label: node.attrs?.label ?? null,
        text: node.content?.[0]?.text ?? null,
      })),
    }
  }

  await call("insert", secondary.name, "right")
  await call("insert", primary.name, "left")
  await hasText(control(first, "label"), "left")
  await hasText(control(second, "label"), "right")
  const inserted = await capture()

  await control(second, "increment").click()
  await control(first, "increment").click()
  await control(first, "increment").click()
  await hasText(control(second, "increment"), "Count: 1")
  await hasText(control(first, "increment"), "Count: 2")
  await control(second, "rename").click()
  await control(first, "rename").click()
  await hasText(control(second, "label"), "right!")
  await hasText(control(first, "label"), "left!")
  const clicked = await capture()

  await call("setLabel", secondary.name, "outside right")
  await call("setLabel", primary.name, "outside left")
  await hasText(control(second, "label"), "outside right")
  await hasText(control(first, "label"), "outside left")
  const updated = await capture()

  await page.locator(".ProseMirror p").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" typed")
  return { inserted, clicked, updated, typed: await capture() }
}
