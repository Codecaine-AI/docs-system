// The browser check of the content frame's MarkChangedTargets mount in
// Chromium: the flashed ids mark their block and canvas-object elements but
// never an element inside the editor, new ids move the marks, new content is
// marked again, and unmount clears the marks and leaves no listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../../../../../docs-viewer/src/effect-ui/testing/browser-check";

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "index.page.ts") });
}, 60_000);
afterAll(() => check?.close());

const marked = () => check.call<Array<string>>("marked");

test("the flash marks the changed targets outside the editor, follows the ids and the content, and unmount clears it", async () => {
  const { call } = check;
  const base = await call("counts");
  await call("mount", { ids: ["a", "node-1", "in-editor"], token: "h1:edit", blocks: ["a", "b"] });
  await eventually(marked, (ids) => ids.join() === "a,node-1");

  await call("setProps", { ids: ["b"], token: "h1:edit", blocks: ["a", "b"] });
  await eventually(marked, (ids) => ids.join() === "b");

  // New content under the same ids: the new block element is marked too.
  await call("setProps", { ids: ["b", "c"], token: "h2:edit", blocks: ["a", "b", "c"] });
  await eventually(marked, (ids) => ids.join() === "b,c");

  await call("unmount");
  expect(await marked()).toEqual([]);
  expect(await call("counts")).toEqual(base);
  expect(check.errors).toEqual([]);
}, 30_000);
