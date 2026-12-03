import { describe, expect, test } from "bun:test";
import type { DocBlock, DocDocument } from "../../../doc-schema";
import { bundleRelativeSrcRule } from "../../../lint/bundle-relative-src";
import { runLintRules } from "../../../lint/engine";
import { mediaLintRules } from "../media-lint";

function docWith(blocks: Record<string, DocBlock>, children: string[]): DocDocument {
  return {
    schemaVersion: 1,
    id: "media-doc",
    title: "Media Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children },
      ...blocks,
    },
  };
}

describe("media cp15 lint rules (image, image-grid, video, app-embed)", () => {
  test("clean media blocks pass with zero findings", () => {
    const doc = docWith(
      {
        img: {
          id: "img",
          type: "image",
          props: { src: "./assets/images/home.png", alt: "Docs viewer sidebar showing 3 projects." },
          children: [],
        },
        grid: {
          id: "grid",
          type: "image-grid",
          props: {
            columns: 2,
            images: [
              { src: "./assets/images/before.png", heading: "Before", alt: "Table overflowing at 1100px." },
              { src: "./assets/images/after.png", heading: "After", alt: "Compact 4-column table fitting cleanly." },
            ],
          },
          children: [],
        },
        vidLocal: {
          id: "vidLocal",
          type: "video",
          props: { src: "./assets/videos/demo.mp4", title: "Live drag interaction" },
          children: [],
        },
        vidExt: {
          id: "vidExt",
          type: "video",
          props: { url: "https://www.youtube.com/watch?v=YE7VzlLtp-4", title: "External walkthrough" },
          children: [],
        },
        embed: {
          id: "embed",
          type: "app-embed",
          props: {
            app: "scene",
            view: "desk",
            params: "preset=v4",
            title: "3D desk viewer",
            poster: "./assets/images/desk-poster.png",
          },
          children: [],
        },
      },
      ["img", "grid", "vidLocal", "vidExt", "embed"],
    );
    expect(runLintRules(doc, { phase: "complete" }, [...mediaLintRules, bundleRelativeSrcRule]).findings).toEqual([]);
  });

  test("flags missing/generic image fields, bad image-grid counts/dups/labels/bare-src, bad video sources, and bad app-embed props", () => {
    const doc = docWith(
      {
        imgBad: {
          id: "imgBad",
          type: "image",
          props: { src: "   ", alt: "screenshot" },
          children: [],
        },
        gridOne: {
          id: "gridOne",
          type: "image-grid",
          props: {
            images: [{ src: "assets/images/bare.png", alt: "photo." }],
          },
          children: [],
        },
        gridDup: {
          id: "gridDup",
          type: "image-grid",
          props: {
            images: [
              { src: "./assets/images/a.png", heading: "A", alt: "Panel A render." },
              { src: "assets/images/a.png", heading: "B", alt: "Panel B render." },
            ],
          },
          children: [],
        },
        vidEmpty: {
          id: "vidEmpty",
          type: "video",
          props: {},
          children: [],
        },
        vidBothBadUrl: {
          id: "vidBothBadUrl",
          type: "video",
          props: { src: "./assets/videos/a.mp4", url: "javascript:alert(1)" },
          children: [],
        },
        embedBadUrl: {
          id: "embedBadUrl",
          type: "app-embed",
          props: { app: "http://localhost:3000/app", params: "?debug=1" },
          children: [],
        },
        embedEmpty: {
          id: "embedEmpty",
          type: "app-embed",
          props: { app: "  " },
          children: [],
        },
      },
      ["imgBad", "gridOne", "gridDup", "vidEmpty", "vidBothBadUrl", "embedBadUrl", "embedEmpty"],
    );
    const findings = runLintRules(doc, { phase: "complete" }, [...mediaLintRules, bundleRelativeSrcRule]).findings;
    const rules = findings.map((f) => `${f.blockId}:${f.ruleId}`);
    expect(rules).toContain("imgBad:media.image-src-missing");
    expect(rules).toContain("imgBad:media.image-alt-generic");
    expect(rules).toContain("gridOne:media.image-grid-min-items");
    expect(rules).toContain("gridOne:media.image-grid-label-missing");
    expect(rules).toContain("gridOne:media.image-alt-generic");
    expect(rules).toContain("gridOne:media.image-grid-bundle-src");
    expect(rules).toContain("gridDup:media.image-grid-duplicate-src");
    expect(rules).toContain("gridDup:media.image-grid-bundle-src");
    expect(rules).toContain("vidEmpty:media.video-source-missing");
    expect(rules).toContain("vidEmpty:media.video-title-missing");
    expect(rules).toContain("vidBothBadUrl:media.video-source-missing");
    expect(rules).toContain("vidBothBadUrl:media.video-url-scheme");
    expect(rules).toContain("embedBadUrl:media.app-embed-app-missing");
    expect(rules).toContain("embedBadUrl:media.app-embed-params-prefix");
    expect(rules).toContain("embedBadUrl:media.app-embed-title-missing");
    expect(rules).toContain("embedEmpty:media.app-embed-app-missing");
  });

  test("stable baseline keeps untouched legacy media findings non-blocking", () => {
    const baseline = docWith(
      {
        embed: { id: "embed", type: "app-embed", props: { app: "viewer", params: "?v=1", title: "Viewer" }, children: [] },
      },
      ["embed"],
    );
    const edited = docWith(
      {
        p: { id: "p", type: "paragraph", props: {}, text: [{ insert: "Unrelated prose edit." }], children: [] },
        embed: { id: "embed", type: "app-embed", props: { app: "viewer", params: "?v=1", title: "Viewer" }, children: [] },
      },
      ["p", "embed"],
    );
    const findings = runLintRules(edited, { phase: "complete", baseline }, mediaLintRules).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe("media.app-embed-params-prefix");
    expect(findings[0]!.introduced).toBe(false);
  });
});
