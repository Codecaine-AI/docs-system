// The browser check of the page title's EditPageTitle mount in Chromium:
// typing a title and pressing Enter commits it (trimmed and collapsed),
// Escape puts the shown title back, an empty or unchanged title is restored
// without a commit, and unmount leaves no listener or node behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../../../../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts") });
}, 60_000);
afterAll(() => check?.close());

const commits = () => check.page.locator("[data-commits]").getAttribute("data-commits");

/** Replaces the H1's text the way a user does: click, select all, type. */
const typeTitle = async (text: string) => {
  const title = check.page.locator(".docs-page-title");
  await title.click();
  await check.page.keyboard.press("ControlOrMeta+a");
  if (text === "") await check.page.keyboard.press("Backspace");
  else await check.page.keyboard.type(text);
};

test("Enter commits an edited title, Escape and empty or unchanged titles restore it, and unmount leaves nothing", async () => {
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  const title = page.locator(".docs-page-title");
  await hasText(title, "Rename");
  expect(await title.getAttribute("contenteditable")).toBe("true");

  // Escape reverts the typed text and commits nothing.
  await typeTitle("Discarded");
  await page.keyboard.press("Escape");
  await hasText(title, "Rename");
  expect(await commits()).toBe("");

  // An empty title and the same title are restored without a commit.
  await typeTitle("");
  await title.blur();
  await hasText(title, "Rename");
  await typeTitle("  Rename ");
  await page.keyboard.press("Enter");
  await hasText(title, "Rename");
  expect(await commits()).toBe("");

  // Enter commits the edited title, trimmed; the saved title mounts a fresh H1.
  await typeTitle("  Fresh   Coat ");
  await page.keyboard.press("Enter");
  await eventually(commits, (value) => value === "Fresh Coat");
  await hasText(page.locator(".docs-page-title"), "Fresh Coat");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
