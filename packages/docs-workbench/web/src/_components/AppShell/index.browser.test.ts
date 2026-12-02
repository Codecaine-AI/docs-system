// The browser check of the shell (AppShell's MoveInspectorFocus Mount, and the
// hash route through ShellWindow): focus moves into the inspector and back,
// Escape inside it closes it, the tree follows the hash in every way it can
// change, and unmount leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "shell.page.ts") });
}, 60_000);
afterAll(() => check?.close());

const current = () => check.page.locator('[aria-current="page"]').getAttribute("data-docs-tree-path");

test("the tree follows the hash: links, typed hashes, legacy overview paths and Back", async () => {
  const { page, call } = check;
  await page.evaluate(() => { location.hash = "#/reference/auth"; });
  const base = await call("counts");
  await call("mount");
  await eventually(current, (path) => path === "reference/auth");

  // A tree link is a plain hash link.
  await page.locator('a[data-docs-tree-path="guides"]').click();
  await eventually(current, (path) => path === "guides");
  expect(await page.evaluate(() => location.hash)).toBe("#/guides");

  // A legacy overview path is canonicalized in place, with no extra history entry.
  const length = await page.evaluate(() => history.length);
  await page.evaluate(() => { location.hash = "#/guides/intro/00-overview"; });
  await eventually(current, (path) => path === "guides/intro");
  expect(await page.evaluate(() => location.hash)).toBe("#/guides/intro");
  expect(await page.evaluate(() => history.length)).toBe(length + 1);

  // Back returns to the previous doc.
  await page.goBack();
  await eventually(current, (path) => path === "guides");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);

test("focus moves into the inspector on open and back to the opener on close, and Escape closes it", async () => {
  await check.reload();
  const { page, call } = check;
  const base = await call("counts");
  await call("mount");
  const shell = page.locator(".ds-shell");
  const style = page.locator("button.docs-topbar-style");
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);

  // Mounted closed: focus stays where it was.
  expect(await shell.getAttribute("data-inspector")).toBe("closed");
  await style.click();
  await eventually(() => shell.getAttribute("data-inspector"), (state) => state === "open");
  await eventually(focused, (label) => label === "Close Style");

  // The close button closes it and focus returns to the opener.
  await page.locator('button[aria-label="Close Style"]').click();
  await eventually(() => shell.getAttribute("data-inspector"), (state) => state === "closed");
  await eventually(focused, (label) => label === "Style");

  // Escape from inside the panel closes it too, and is cancelled for the document.
  await style.click();
  await eventually(focused, (label) => label === "Close Style");
  await page.locator('input[aria-label="Knob"]').focus();
  // The probe counts a `once` listener until it is removed by hand.
  const prevented = page.evaluate(() =>
    new Promise<boolean>((resolve) => {
      const listener = (event: KeyboardEvent) => {
        document.removeEventListener("keydown", listener);
        resolve(event.defaultPrevented);
      };
      document.addEventListener("keydown", listener);
    })
  );
  await page.keyboard.press("Escape");
  expect(await prevented).toBe(true);
  await eventually(() => shell.getAttribute("data-inspector"), (state) => state === "closed");
  await eventually(focused, (label) => label === "Style");

  await call("unmount");
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
