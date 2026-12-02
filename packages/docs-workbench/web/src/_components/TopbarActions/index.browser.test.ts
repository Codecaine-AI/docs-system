// The browser check of TopbarActions' ReportTopbarSlot Mount: the page-actions
// slot reports its element once it is in the document (DocPage renders its
// page actions there), and unmount leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "../AppShell/shell.page.ts") });
}, 60_000);
afterAll(() => check?.close());

test("the topbar slot reports its element, first in the actions", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  await eventually(() => page.locator("[data-slot-reported]").getAttribute("data-slot-reported"), (value) => value === "true");
  const first = await page.evaluate(() => {
    const actions = document.querySelector(".ds-topbar-actions")!;
    return { tag: actions.firstElementChild?.tagName, className: actions.firstElementChild?.className };
  });
  expect(first).toEqual({ tag: "SPAN", className: "contents" });
  expect(await page.locator(".ds-topbar-actions > button").allTextContents()).toEqual(["Style", "Export"]);

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
