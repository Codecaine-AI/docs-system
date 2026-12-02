// The browser check of InteractionSurfaceDocsBlock.ts: each operation's <details> mirrors its
// native toggle onto aria-expanded (SyncDisclosureExpanded), the open cards link and toggle in
// Chromium, and an unmount leaves no node, listener or timer behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check";
import { InteractionSurfaceBlock } from "./InteractionSurfaceDocsBlock";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/interaction-surface.page.ts") });
}, 60_000);
afterAll(() => check?.close());

test("the page module mounts the block this file exports", () => {
  expect(InteractionSurfaceBlock).toBeDefined();
});

test("operations open natively with aria-expanded, their cards link and toggle, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  const read = page.locator('[data-interaction-operation="plan.read"]');
  const summary = read.locator(":scope > details > summary");
  const expanded = (value: string) => eventually(() => summary.getAttribute("aria-expanded"), (now) => now === value);

  // Closed at first; a click and the keyboard both toggle the native disclosure.
  await expanded("false");
  expect(await read.locator('[data-op-card="params"]').isVisible()).toBe(false);
  await summary.click();
  await expanded("true");
  expect(await read.locator('[data-op-card="params"]').isVisible()).toBe(true);
  expect(await page.locator('[data-interaction-operation="plan.write"] > details > summary').getAttribute("aria-expanded")).toBe("false");

  // Hovering a param row lights the example-call line that sets it, and never the Returns card.
  const param = read.locator('[data-param-note="plan.read.id"]');
  await param.hover();
  await hasCount(read.locator("[data-op-call] [data-code-line][data-lit]"), 1);
  expect(await read.locator('[data-op-row="returns"] [data-lit]').count()).toBe(0);

  // A click on a described param opens its description; a second click closes it.
  await param.locator("[data-field-toggle]").click();
  await eventually(() => param.getAttribute("data-field-open"), (now) => now === "true");
  await param.locator("[data-field-toggle]").click();
  await eventually(() => param.getAttribute("data-field-open"), (now) => now === null);

  // The returned example folds; its more button opens the rest.
  await read.locator("[data-fold-more]").click();
  await hasCount(read.locator("[data-fold-more]"), 0);

  await summary.focus();
  await page.keyboard.press("Enter");
  await expanded("false");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);
