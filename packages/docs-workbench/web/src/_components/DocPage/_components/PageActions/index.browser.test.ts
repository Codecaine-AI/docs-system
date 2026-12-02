// The browser check of the page actions' RenderPageActions mount in Chromium:
// the actions render in a slot outside the page's tree, new props reach them
// in place, their clicks come back as the page's events, a new slot moves
// them there, and unmount empties the slot and leaves no listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../../../../../../docs-viewer/src/effect-ui/testing/browser-check";
import type { PageActionsProps } from "./index";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "index.page.ts"),
    body: `<header><span id="slot-a" class="contents"></span><span id="slot-b" class="contents"></span></header><div id="root"></div>`,
  });
}, 60_000);
afterAll(() => check?.close());

const actions: PageActionsProps = {
  mode: "edit",
  saveState: "saved",
  undoNotice: null,
  canUndo: false,
  isUndoing: false,
  labPanelHidden: true,
  sidePeekOpen: false,
  labPanelVisible: false,
};

test("the actions render in the topbar slot, follow the page and report its clicks, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount", actions);

  // The actions are the slot's children; the page's own tree holds only the hidden portal.
  await hasText(page.locator("#slot-a [data-docs-save-state]"), "Saved");
  expect(await page.locator("#slot-a > *").evaluateAll((nodes) => nodes.map((node) => node.tagName))).toEqual(["SPAN", "BUTTON"]);
  expect(await page.locator("#root [data-docs-page-actions-portal]").isHidden()).toBe(true);
  const toggle = page.locator("#slot-a [data-docs-lab-toggle]");
  expect(await toggle.getAttribute("aria-label")).toBe("Show AI panel");
  expect(await toggle.getAttribute("aria-expanded")).toBe("false");

  // New props reach the same buttons.
  const before = await toggle.elementHandle();
  await call("setActions", { saveState: "saving", canUndo: true, undoNotice: "Undo applied." });
  await hasText(page.locator("#slot-a [data-docs-save-state]"), "Saving…");
  await hasText(page.locator("#slot-a [data-docs-undo-notice]"), "Undo applied.");
  expect(await page.locator("#slot-a [data-docs-lab-toggle]").evaluate((node, old) => node === old, before)).toBe(true);

  // Clicks come back as the page's events.
  await page.locator("#slot-a [data-docs-undo]").click();
  await toggle.click();
  await eventually(() => page.locator("[data-events]").getAttribute("data-events"), (value) => value === "undo,mode:annotate");

  // While the side peek is open the toggle is disabled.
  await call("setActions", { sidePeekOpen: true });
  await eventually(() => toggle.isDisabled(), (disabled) => disabled);
  expect(await toggle.getAttribute("title")).toBe("Close the document preview to use the AI panel");

  // A new slot moves the actions there.
  await call("moveTo", "slot-b");
  await hasText(page.locator("#slot-b [data-docs-save-state]"), "Saving…");
  expect(await page.locator("#slot-a > *").count()).toBe(0);

  await call("unmount");
  expect(await page.locator("#slot-b > *").count()).toBe(0);
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
