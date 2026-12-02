import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { mountComponent } from "../../../../../docs-viewer/src/effect-ui/testing/mount";
import { ExportDialog, ExportDialogEvents, ExportDialogMessage as Message, ExportPages } from "./index";

const run = <A,>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const tree: DocsTreeNode[] = [
  { name: "Guide", kind: "bundle", path: "10-guide", children: [
    { name: "Setup", kind: "bundle", path: "10-guide/10-setup" },
  ] },
  { name: "Reference", kind: "dir", path: "20-reference", children: [
    { name: "API", kind: "bundle", path: "20-reference/10-api" },
    { name: "CLI", kind: "bundle", path: "20-reference/20-cli" },
  ] },
];
const download = { name: "docs-pdfs.zip", url: "blob:docs/1" };

describe("ExportDialog story", () => {
  test("starts on the current page in ZIP format, and every close control requests a close", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ExportDialog, { tree, currentPath: "10-guide" });
      expect(s.model).toEqual({ selected: ["10-guide"], format: "zip", progress: "", busy: false, error: "", downloads: [] });
      s.send(Message.ClickedClose()).emitted(ExportDialogEvents.RequestedClose());
      s.send(Message.CanceledDialog()).emitted(ExportDialogEvents.RequestedClose());
    })));

  test("an export run reports progress, then its downloads and status; a new run drops the old downloads", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ExportDialog, { tree, currentPath: null });
      s.send(Message.ClickedSelectAll()).send(Message.PickedFormat({ format: "combined" }));
      const pages = [
        { path: "10-guide", name: "Guide" },
        { path: "10-guide/10-setup", name: "Setup" },
        { path: "20-reference/10-api", name: "API" },
        { path: "20-reference/20-cli", name: "CLI" },
      ];
      s.send(Message.ClickedExport()).expectExact(ExportPages.make({ pages, format: "combined" }));
      expect(s.model.busy).toBe(true);
      // The selection is locked while a run is going.
      s.send(Message.ClickedClear());
      expect(s.model.selected).toHaveLength(4);
      s.next(ExportPages, Message.ProgressedExportPages({ text: "Rendering 1 of 4: Guide" }));
      expect(s.model.progress).toBe("Rendering 1 of 4: Guide");
      s.next(ExportPages, Message.SucceededExportPages({ downloads: [download], status: "4 pages exported." })).end(ExportPages);
      expect(s.model).toMatchObject({ busy: false, downloads: [download], progress: "4 pages exported.", error: "" });
      s.send(Message.ClickedExport()).expectExact(ExportPages.make({ pages, format: "combined" }));
      expect(s.model.downloads).toEqual([]);
      s.next(ExportPages, Message.FailedExportPages({ message: "PDF export failed (500)." })).end(ExportPages);
      expect(s.model).toMatchObject({ busy: false, error: "PDF export failed (500)." });
    })));

  test("Cancel export interrupts the run and says so", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ExportDialog, { tree, currentPath: "10-guide" });
      s.send(Message.ClickedExport()).expectExact(ExportPages.make({ pages: [{ path: "10-guide", name: "Guide" }], format: "zip" }));
      s.send(Message.ClickedCancelExport());
      // The interrupt Command cut the running export.
      expect(s.interrupted.map(command => command.name)).toEqual(["ExportPages"]);
      expect(s.model).toMatchObject({ busy: false, progress: "Export canceled." });
    })));

  test("an empty selection or one over 100 pages starts no run", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ExportDialog, { tree, currentPath: null });
      s.send(Message.ClickedExport()).expectNone();
      const many: DocsTreeNode[] = Array.from({ length: 101 }, (_, index) => ({ kind: "bundle", name: `P${index}`, path: `p-${index}` }));
      const t = yield* Story.make(ExportDialog, { tree: many, currentPath: null });
      t.send(Message.ClickedSelectAll()).send(Message.ClickedExport()).expectNone();
      expect(t.model.busy).toBe(false);
    })));
});

describe("ExportDialog view", () => {
  test("a folder with some pages selected shows an indeterminate checkbox; its section button follows the selection", async () => {
    const mounted = await mountComponent(ExportDialog, { tree, currentPath: "20-reference/10-api" });
    const box = (name: string) =>
      Array.from(mounted.container.querySelectorAll<HTMLLabelElement>(".pdf-tree-row label"))
        .find(label => label.textContent === name)!.querySelector("input")!;
    expect(box("Reference").checked).toBe(false);
    expect(box("Reference").indeterminate).toBe(true);
    expect(box("API").checked).toBe(true);
    const section = mounted.container.querySelector<HTMLButtonElement>(".pdf-tree-row button")!;
    expect(section.textContent).toBe("Select section");
    section.click();
    await mounted.settle();
    expect(section.textContent).toBe("Clear section");
    expect(mounted.container.querySelector(".pdf-selection-actions span")!.textContent).toBe("3 selected");
    expect(mounted.container.querySelector(".pdf-format-note")!.textContent).toBe("One PDF per docs page, keeping the original folder paths.");
    await mounted.unmount();
  });
});
