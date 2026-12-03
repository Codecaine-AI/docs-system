// The browser check of StateShapeDocsBlock.ts: the linked panes, the row toggles, the folds and
// the page-wide Descriptions switch in Chromium, and an unmount that leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check";
import { StateShapeBlock } from "./StateShapeDocsBlock";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/state-shape.page.ts") });
}, 60_000);
afterAll(() => check?.close());

test("the page module mounts the block this file exports", () => {
  expect(StateShapeBlock).toBeDefined();
});

test("linking, toggles, folds and the page-wide switch work, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  const a = page.locator("#a");
  const b = page.locator("#b");
  const attr = (selector: string, name: string) => page.locator(selector).first().getAttribute(name);

  // Hover lights the row and every example line of its extent; leaving clears it.
  const steps = a.locator('[data-shape-path="steps"]');
  await steps.hover();
  await hasCount(a.locator("[data-shape-example] [data-code-line][data-lit]"), await a.locator('[data-shape-example] [data-code-line][data-link-key~="steps"]').count());
  await page.mouse.move(0, 0);
  await hasCount(a.locator("[data-lit]"), 0);

  // A click pins; a press outside every target clears the pin.
  await a.locator('[data-shape-path="steps.id"]').click();
  await hasCount(a.locator('[data-shape-path="steps.id"][data-pinned]'), 1);
  // LinkGroup starts its outside-press listener once it holds a pin, a moment after the click.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.mouse.click(2, 2);
  await hasCount(a.locator("[data-pinned]"), 0);

  // A click pins again; Escape clears it.
  await a.locator('[data-shape-path="steps.id"]').click();
  await hasCount(a.locator('[data-shape-path="steps.id"][data-pinned]'), 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.keyboard.press("Escape");
  await hasCount(a.locator("[data-pinned]"), 0);

  // A described row opens on click and closes on a second click; a click inside the open note keeps it open.
  const title = a.locator('[data-shape-path="title"]');
  await title.locator("[data-field-toggle]").click();
  await eventually(() => title.getAttribute("data-field-open"), (now) => now === "true");
  await title.locator('[data-field-token="note"]').click();
  expect(await title.getAttribute("data-field-open")).toBe("true");
  await title.locator("[data-field-toggle]").click();
  await eventually(() => title.getAttribute("data-field-open"), (now) => now === null);
  // Enter on the toggle opens it without pinning the row.
  await page.mouse.click(2, 2);
  await title.locator("[data-field-toggle]").focus();
  await page.keyboard.press("Enter");
  await eventually(() => title.getAttribute("data-field-open"), (now) => now === "true");
  await title.locator("[data-field-toggle]").click();

  // The long steps array folds to its first item; the more button opens the rest, the chevron closes it.
  const visible = () => a.locator("[data-shape-example] [data-code-line]:visible").allTextContents().then((lines) => lines.join("\n"));
  expect(await visible()).not.toContain('"s3"');
  await a.locator("[data-fold-more]").click();
  await eventually(visible, (text) => text.includes('"s4"'));
  expect(await attr("#a [data-fold-toggle]", "aria-expanded")).toBe("true");
  await a.locator("[data-fold-toggle]").click();
  await eventually(visible, (text) => !text.includes('"s3"'));

  // The Descriptions switch of one block opens every description in both blocks; off closes them again.
  const switchA = a.locator('[role="switch"][data-descriptions-switch]');
  expect(await switchA.getAttribute("aria-checked")).toBe("false");
  await switchA.click();
  await eventually(() => b.locator('[data-field-token="note"]').getAttribute("data-closed"), (now) => now === null);
  expect(await b.locator('[role="switch"]').getAttribute("aria-checked")).toBe("true");
  expect(await a.locator('[data-shape-path="title"]').getAttribute("data-field-open")).toBe("true");
  await b.locator('[role="switch"]').click();
  await eventually(() => a.locator('[data-shape-path="title"] [data-field-token="note"]').getAttribute("data-closed"), (now) => now === "");

  // Both activations can arrive before the shared switch updates either block.
  await switchA.evaluate((button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a switch button");
    button.click();
    button.click();
  });
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await switchA.getAttribute("aria-checked")).toBe("false");
  expect(await b.locator('[role="switch"]').getAttribute("aria-checked")).toBe("false");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);
