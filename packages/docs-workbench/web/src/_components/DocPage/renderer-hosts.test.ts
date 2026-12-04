// Which DocPage hosts make charts interactive. The static export site is the
// workbench SPA with isStatic set, so its read host must keep charts static,
// as static publish and PDF do.
import { describe, expect, test } from "bun:test";
import { annotateRendererHost, editorContext, staticRendererHost } from "./renderer-hosts";

describe("DocPage renderer hosts", () => {
  test("the static export host keeps charts static, and the annotate and editor hosts make them interactive", () => {
    expect([
      staticRendererHost("guide").interactiveCharts === true,
      annotateRendererHost("guide").interactiveCharts === true,
      editorContext("guide").interactiveCharts === true,
    ]).toEqual([false, true, true]);
  });
});
