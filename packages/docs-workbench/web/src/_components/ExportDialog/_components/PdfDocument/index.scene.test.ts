import { expect, test } from "bun:test";
import { Effect } from "effect";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { mountComponent } from "../../../../../../../docs-viewer/src/effect-ui/testing/mount";
import { PDF_DIAGRAM_ATTRIBUTE } from "../PdfDiagram";
import { PdfDocument, pdfDocumentHost, renderPdfDocumentHtml } from "./index";

const documentModel = {
  schemaVersion: 1,
  id: "guide",
  title: "",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["canvas", "sequence", "image"] },
    canvas: { id: "canvas", type: "canvas", props: { src: "./assets/canvases/a.canvas.json", view: "intro", title: "Map" }, children: [] },
    sequence: { id: "sequence", type: "sequence", props: { src: "./assets/sequences/b.sequence.json" }, children: [] },
    image: { id: "image", type: "image", props: { src: "./assets/x.png", alt: "x" }, children: [] },
  },
} as unknown as DocDocument;
const props = { documentModel, path: "10-guide/20-page", host: pdfDocumentHost((src) => `/asset/${src}`) };

test("scene: the article titled from the path, with a diagram holder per embed keyed by src and view", async () => {
  const mounted = await mountComponent(PdfDocument, props);
  const article = mounted.container.querySelector("article.pdf-document")!;
  expect(article.className.startsWith("pdf-document docs-markdown")).toBe(true);
  expect(article.querySelector(":scope > h1")!.textContent).toBe("20-page");
  const figures = Array.from(article.querySelectorAll("figure:has(.pdf-diagram)"));
  expect(figures.map((figure) => figure.getAttribute("aria-label"))).toEqual(["Map", null]);
  expect(article.querySelector("figure:has(.pdf-diagram) > figcaption")).toBeNull();
  expect(Array.from(article.querySelectorAll(".pdf-diagram"), (holder) => holder.getAttribute(PDF_DIAGRAM_ATTRIBUTE))).toEqual([
    "10-guide/20-page/assets/canvases/a.canvas.json:intro",
    "10-guide/20-page/assets/sequences/b.sequence.json:",
  ]);
  expect(article.querySelector("img")!.getAttribute("src")).toBe("/asset/./assets/x.png");
  await mounted.unmount();
});

test("the static render gives the same article", async () => {
  const html = new DOMParser().parseFromString(await Effect.runPromise(renderPdfDocumentHtml(props)), "text/html");
  expect(html.querySelector("body > article.pdf-document > h1")!.textContent).toBe("20-page");
  expect(html.querySelectorAll(`[${PDF_DIAGRAM_ATTRIBUTE}]`)).toHaveLength(2);
});
