// The browser check of index.ts: the dialog opens as a modal, Escape asks to close, an export
// run in Chromium makes and starts its downloads, a new run and the unmount revoke the old
// object URLs, and the unmount leaves no node or listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../../../../../docs-viewer/src/effect-ui/testing/browser-check";

type Record = { emitted: string[]; clicked: string[]; created: string[]; printed: string[] };
type Counts = { nodes: number; listeners: { total: number; connected: number } };

/**
 * After an unmount: no node and no connected listener is left. The Effect UI host may keep one
 * "close" listener on the removed modal dialog (dom.js dispose, for a dialog still open), which
 * goes with the node.
 */
const expectClean = async (base: Counts) => {
  const now = await check.call<Counts>("counts");
  expect(now.nodes).toBe(base.nodes);
  expect(now.listeners.connected).toBe(base.listeners.connected);
  const detached = await check.call<Array<{ target: string; count: number }>>("detached");
  expect(detached.filter(({ target, count }) => target !== "DIALOG.pdf-export-dialog" || count !== 1)).toEqual([]);
  expect(detached.length).toBeLessThanOrEqual(1);
};

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts") });
}, 60_000);
afterAll(() => check?.close());

test("opens as a modal, reports Escape as RequestedClose, and unmounts clean", async () => {
  const { page, call } = check;
  const base = await call<Counts>("counts");
  await call("mount");
  expect(await call<boolean>("modal")).toBe(true);
  await page.keyboard.press("Escape");
  await eventually(() => call<Record>("record"), (record) => record.emitted.length === 1);
  expect((await call<Record>("record")).emitted).toEqual(["RequestedClose"]);
  // The host decides when it closes: the dialog stays open until it stops rendering it.
  expect(await call<boolean>("modal")).toBe(true);
  await call("unmount");
  await expectClean(base);
  expect(check.errors).toEqual([]);
}, 30_000);

test("an export run starts its downloads; a new run and the unmount revoke the old URLs", async () => {
  await check.reload();
  const { page, call } = check;
  const base = await call<Counts>("counts");
  await call("mount");
  await page.getByRole("button", { name: "Select all" }).click();
  await page.getByRole("combobox").selectOption("separate");
  await hasText(page.locator(".pdf-format-note"), "One download per docs page. Your browser may ask to allow multiple downloads.");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await hasText(page.getByRole("status"), "2 pages exported.", 15_000);
  await hasCount(page.locator(".pdf-downloads a"), 2);
  const first = await call<Record>("record");
  expect(first.clicked).toEqual(["01-10-guide.pdf", "02-20-notes.pdf"]);
  expect(first.printed).toEqual(["article", "article"]);
  expect(await call<boolean[]>("live")).toEqual([true, true]);

  // A new run drops the old downloads from the Model, and the mount revokes their URLs.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await eventually(() => call<Record>("record"), (record) => record.created.length === 4, 15_000);
  await hasCount(page.locator(".pdf-downloads a"), 2);
  expect(await call<boolean[]>("live")).toEqual([false, false, true, true]);

  await call("unmount");
  expect(await call<boolean[]>("live")).toEqual([false, false, false, false]);
  await expectClean(base);
  // The diagram text measurer asks for its bundled font files beside the bundle, which this
  // harness does not serve: those requests fail and measurement keeps its table backend.
  expect(check.errors.filter(error => error !== "Failed to load resource: net::ERR_FILE_NOT_FOUND")).toEqual([]);
}, 60_000);
