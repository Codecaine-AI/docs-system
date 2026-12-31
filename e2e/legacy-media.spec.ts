import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { expect, test } from "./fixtures";

const html = { html: "<p>Northbound</p>", title: "HTML diagram", caption: "Route A & B", height: 120 };
const video = { url: "https://example.com/harbor", title: "The harbor", caption: "At dawn" };

// Seed saved data directly in this worker's private corpus. New block commands
// do not offer these fields. All later mutations go through the live editor.
async function seed(root: string, id: string, source: boolean) {
  const doc: DocDocument = {
    schemaVersion: 1, id, title: source ? "Saved media" : "Pasted media", root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: source ? ["map", "film", "end"] : ["start"] },
      ...(source ? {
        map: { id: "map", type: "html", props: html, children: [] },
        film: { id: "film", type: "video", props: video, children: [] },
        end: { id: "end", type: "paragraph", props: {}, text: [{ insert: "Last stop." }], children: [] },
      } : {
        start: { id: "start", type: "paragraph", props: {}, text: [{ insert: "First stop." }], children: [] },
      }),
    },
  };
  await mkdir(join(root, id));
  await writeFile(join(root, id, "doc.json"), JSON.stringify(doc));
}

async function autosave(page: Page, act: () => Promise<void>) {
  const saved = page.waitForResponse(r => r.url().endsWith("/api/ops") && r.request().method() === "POST");
  await act();
  const response = await saved;
  expect(response.ok(), await response.text()).toBe(true);
  const { doc }: { doc: DocDocument } = await response.json();
  return doc.blocks[doc.root]!.children.map(id => doc.blocks[id]!);
}

async function visibleText(page: Page) {
  const editor = page.locator(".ProseMirror");
  const map = editor.locator('[data-doc-node="docHtml"]');
  const film = editor.locator('[data-doc-node="docVideo"]');
  await expect(map.getByText(html.title, { exact: true })).toBeVisible();
  await expect(map.getByText(html.caption, { exact: true })).toBeVisible();
  await expect(film.getByText(video.title, { exact: true })).toBeVisible();
  await expect(film.getByText(video.caption, { exact: true })).toBeVisible();
}

test("pasting saved HTML and video into another page keeps the text after autosave", async ({ page, docsServer }) => {
  await seed(docsServer.docsRoot, "media-source", true);
  await seed(docsServer.docsRoot, "media-target", false);
  const editor = page.locator(".ProseMirror");
  await page.goto("/#/media-source");
  await visibleText(page);
  await editor.getByText("Last stop.").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await page.goto("/#/media-target");
  const first = editor.getByRole("paragraph").filter({ hasText: "First stop." });
  await first.scrollIntoViewIfNeeded();
  const point = await first.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const last = Array.from(range.getClientRects()).at(-1)!;
    return { x: last.right + 1, y: last.top + last.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  const pasted = await autosave(page, () => page.keyboard.press("ControlOrMeta+v"));
  expect(pasted.map(block => block.type)).toEqual(["paragraph", "html", "video", "paragraph"]);
  expect(pasted[0]!.text).toEqual([{ insert: "First stop." }]);
  expect(pasted[1]!.props).toEqual(html);
  expect(pasted[2]!.props).toEqual(video);
  await page.reload();
  await visibleText(page);
});

test("dragging and deleting saved media preserve the text across autosave and editor undo", async ({ page, docsServer }) => {
  await seed(docsServer.docsRoot, "media-drag", true);
  await page.goto("/#/media-drag");
  await visibleText(page);
  const editor = page.locator(".ProseMirror");
  const map = editor.getByText(html.title, { exact: true });
  const grip = page.locator("[data-docs-drag-handle].docs-drag-handle-visible");
  const last = editor.getByRole("paragraph").filter({ hasText: "Last stop." });
  await editor.getByText(video.title, { exact: true }).hover();
  const moved = await autosave(page, async () => {
    // Cross the drag threshold on the grip before moving into the editor.
    await grip.hover();
    const source = (await grip.boundingBox())!;
    const target = (await last.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(source.x + source.width - 1, source.y + source.height / 2, { steps: 3 });
    await page.mouse.move(target.x + target.width - 5, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
  });
  expect(moved.map(block => block.id)).toEqual(["map", "end", "film"]);
  expect(moved[2]!.props).toEqual(video);
  expect(moved[0]!.props).toEqual(html);
  await last.click();
  const restored = await autosave(page, () => page.keyboard.press("ControlOrMeta+z"));
  expect(restored).toEqual([moved[0], moved[2], moved[1]]);

  await map.hover();
  await grip.click();
  const deleted = await autosave(page, () => page.keyboard.press("Backspace"));
  expect(deleted).toEqual([moved[2], moved[1]]);
  const undone = await autosave(page, () => page.keyboard.press("ControlOrMeta+z"));
  expect(undone).toEqual(restored);
  await page.reload();
  await visibleText(page);
});
