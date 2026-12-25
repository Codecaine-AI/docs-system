import { expect, test } from "bun:test";
import { DocPageVisit } from "./page-visit";

test("a waiting write goes on when the editor's last flush throws", async () => {
  const visit = new DocPageVisit("guide", () => {});
  // Stays async: the flush is the editor's Promise contract.
  visit.editorHost(undefined).flushRef!.current = async () => {
    throw new Error("the page could not be read from the editor");
  };
  await expect(visit.bodySettled()).resolves.toBeUndefined();
});
