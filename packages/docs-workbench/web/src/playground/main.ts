/**
 * Component playground: renders the REAL block components from a catalog
 * page's doc.json, light and dark side by side. Served by the workbench vite
 * dev server, so editing a component or token hot-reloads both halves.
 *
 *   /playground.html?doc=<catalog path>&type=<block type>
 *     shell: two iframes (light | dark) of the frame view below
 *   …&theme=light|dark
 *     frame: the page's blocks of <type> (all blocks with &all=1)
 *   …&max=<px>|none
 *     the frame's content max-width (default 900px; `none` = full width, to
 *     check the wide lane at real page widths)
 *   …&src=/abs/path/doc.json
 *     render a doc.json from outside this corpus (fetched through vite's
 *     /@fs/ route, so the file must be under server.fs.allow)
 *
 * Each half owns its <html>, so `.dark` / [data-theme] and the :root token
 * blocks resolve exactly as in the app. No saved Style-rail theme is applied:
 * the playground shows the registry defaults.
 */
/// <reference types="vite/client" />
import { BrowserHost } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Layer } from "effect";
import { PlaygroundFrame, PlaygroundShell } from "./Playground";
// index.css loads @codecaine-ai/design-system/fonts.css ahead of the tokens.
import "../index.css";

const DOCS = import.meta.glob<DocDocument>("../../../../../docs/**/doc.json", {
  import: "default",
});

const params = new URLSearchParams(location.search);
const docPath = params.get("doc") ?? "10-system-design/40-block-vocabulary/30-trees-and-paths/10-file-tree";
const type = params.get("type") ?? "file-tree";
const theme = params.get("theme");
const maxParam = params.get("max");
const frameMax = maxParam === "none" ? "none" : maxParam ? Number(maxParam) : 900;
const srcPath = params.get("src");
const root = document.getElementById("root")!;

function frameSrc(t: "light" | "dark") {
  const q = new URLSearchParams(params);
  q.set("theme", t);
  return `${location.pathname}?${q}`;
}

function onlyType(doc: DocDocument): DocDocument {
  if (params.has("all")) return doc;
  const blocks = doc.blocks as Record<string, { id: string; type: string; children?: string[] }>;
  const keep = Object.values(blocks)
    .filter((b) => b.type === type)
    .map((b) => b.id);
  const rootBlock = blocks[doc.root as string];
  return {
    ...doc,
    blocks: { ...doc.blocks, [doc.root as string]: { ...rootBlock, children: keep } },
  } as DocDocument;
}

async function frame(t: string) {
  const html = document.documentElement;
  html.dataset.theme = t;
  html.dataset.codePanels = "dark";
  html.classList.toggle("dark", t === "dark");
  document.body.style.margin = "0";
  document.body.style.background = "var(--docs-page)";
  document.body.style.color = "var(--docs-ink)";
  const load = srcPath
    ? () => fetch(`/@fs${srcPath}`).then((response) => response.json() as Promise<DocDocument>)
    : DOCS[`../../../../../docs/${docPath}/doc.json`];
  const doc = load ? onlyType(await load()) : null;
  Effect.runFork(Layer.launch(BrowserHost.mount(PlaygroundFrame, { document: doc, docPath, frameMax }, root)));
}

if (theme) void frame(theme);
else {
  Effect.runFork(Layer.launch(
    BrowserHost.mount(PlaygroundShell, { type, docPath, lightSrc: frameSrc("light"), darkSrc: frameSrc("dark") }, root),
  ));
}
