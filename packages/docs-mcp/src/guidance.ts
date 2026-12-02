import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WRITING_GUIDE } from "@codecaine-ai/sequence/language";
import {
  AUTHORING_BUNDLES,
  STANDARDS_BUNDLES,
  STYLE_GUIDE_BUNDLES,
  WORKFLOW_BUNDLES,
  assembleAuthoringGuidance,
  componentGuidance,
  guidanceBundleFile,
  type ComponentGuidance,
} from "../../docs-model/src/authoring-guidance";
import { validateDocDocument } from "../../docs-model/src/doc-schema";
import { projectToMarkdown } from "../../docs-model/src/project-markdown";

const PACKAGE_ROOT = process.env.CODECAINE_DOCS_PACKAGE_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(PACKAGE_ROOT, "../..");
export const GUIDANCE_SCHEMA_VERSION = 1;
export type GuidanceSource = {
  path: string;
  sha256: string;
  kind: "standard" | "style" | "workflow" | "component-doc" | "component-manifest" | "renderer" | "sequence-writing";
};
export type GuidanceSnapshot = {
  text: string;
  snapshotId: string;
  components: ComponentGuidance[];
  sources: GuidanceSource[];
  /** Rendered canonical component chapters, for resources and generated skill references. */
  componentReferences: Record<string, string>;
};
export const hashGuidanceContent = (content: string): string => createHash("sha256").update(content).digest("hex");
const runtimeFiles = [
  "packages/docs-model/src/authoring-guidance.ts",
  "packages/docs-model/src/visual-component-guidance.ts",
  "packages/docs-model/src/project-markdown.ts",
  ...componentGuidance().map(component => `packages/docs-model/src/components/${component.name}/manifest.ts`),
];
// JavaScript metadata is imported once. A service restart is necessary after its sources change.
declare const __DOCS_RUNTIME_SOURCES__: Record<string, string> | undefined;
/** The sequence package's WRITING_GUIDE, served as topic `sequence-writing`. */
export const SEQUENCE_WRITING_SOURCE = "@codecaine-ai/sequence/language#WRITING_GUIDE";
const sequenceWritingSection = (guide: string): string => `<sequence_writing source="${SEQUENCE_WRITING_SOURCE}">\n${guide.trimEnd()}\n</sequence_writing>`;
// TODO(port:A-CALLBACK): map callback: convertible: no await or throw in try, no runner in reach, no returned Promise
const initialRuntimeSources = Promise.all(runtimeFiles.map(async path => ({ path, hash: typeof __DOCS_RUNTIME_SOURCES__ !== 'undefined' && __DOCS_RUNTIME_SOURCES__[path] || hashGuidanceContent(await readFile(join(REPO_ROOT, path), "utf8")) })));

function renderChecked(file: string, content: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error(`Authoring guidance is not valid JSON: ${file}`); }
  const validated = validateDocDocument(parsed);
  if (!validated.ok) throw new Error(`Authoring guidance is structurally invalid: ${file}: ${JSON.stringify(validated.issues)}`);
  return projectToMarkdown(validated.document);
}

// TODO(port:A-FN): loadGuidance: it uses `initialRuntimeSources` where the rule cannot yield an Effect, and a runner must not run inside an Effect
/** Read canonical guidance each task. No project overrides or cached corpus text. */
export async function loadGuidance(options: { docsRoot?: string } = {}): Promise<GuidanceSnapshot> {
  const docsRoot = resolve(options.docsRoot ?? join(REPO_ROOT, "docs"));
  const components = componentGuidance();
  const sources: GuidanceSource[] = [];
  // TODO(port:A-CALLBACK): map callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  const inputs = await Promise.all(AUTHORING_BUNDLES.map(async bundle => {
    const file = guidanceBundleFile(docsRoot, bundle);
    const content = await readFile(file, "utf8");
    renderChecked(file, content);
    return { path: file, status: "ok", content, bundle };
  }));
  for (const input of inputs) sources.push({
    path: `docs/${input.bundle}/doc.json`,
    sha256: hashGuidanceContent(input.content),
    kind: STANDARDS_BUNDLES.includes(input.bundle) ? "standard" : WORKFLOW_BUNDLES.includes(input.bundle) ? "workflow" : "style",
  });
  const componentReferences: Record<string, string> = {};
  for (const component of components) {
    const file = guidanceBundleFile(docsRoot, component.docsPath);
    const content = await readFile(file, "utf8");
    componentReferences[component.name] = renderChecked(file, content);
    sources.push({ path: `docs/${component.docsPath}/doc.json`, sha256: hashGuidanceContent(content), kind: "component-doc" });
  }
  for (const initial of await initialRuntimeSources) {
    const current = hashGuidanceContent(await readFile(join(REPO_ROOT, initial.path), "utf8"));
    if (current !== initial.hash && process.env.CODECAINE_DOCS_MANAGED !== "1") throw new Error(`Authoring runtime changed: ${initial.path}. Restart the Docs System service before beginning a new task.`);
    sources.push({ path: initial.path, sha256: initial.hash, kind: initial.path.endsWith("manifest.ts") ? "component-manifest" : "renderer" });
  }
  sources.push({ path: SEQUENCE_WRITING_SOURCE, sha256: hashGuidanceContent(WRITING_GUIDE), kind: "sequence-writing" });
  const text = `${assembleAuthoringGuidance(docsRoot, inputs)}\n${sequenceWritingSection(WRITING_GUIDE)}`;
  // Include the projection itself so a changed projection dependency cannot keep the old identity.
  const snapshotId = `sha256:${hashGuidanceContent(JSON.stringify({ version: GUIDANCE_SCHEMA_VERSION, sources, components, text, componentReferences }))}`;
  return { text, snapshotId, components, sources, componentReferences };
}

let servedTextHook: ((text: string) => string) | undefined;
/** Test hook for the manifest mutation test. It rewrites each served topic text and component reference. The snapshot and the manifest stay unchanged. */
export function setServedTextHook(hook?: (text: string) => string): void { servedTextHook = hook; }
/** Guidance text as docs_guidance serves it. */
export const servedText = (text: string): string => servedTextHook ? servedTextHook(text) : text;
/** One component's reference as the generated skill file holds it, from the fields docs_guidance serves for that component. */
export const componentReferenceText = (component: Pick<ComponentGuidance, "whenToUse" | "example" | "docsPath">, reference: string): string =>
  `${component.whenToUse}\n\nExample: ${component.example}\n\nCanonical document: \`${component.docsPath}\`.\n\n${reference}`;

export type GuidanceTopic = { topic: string; title: string; covers: string; text: string };
/** Readable topic name for one structure-standards bundle, such as `standards-cross-doc-linking`. */
const standardsTopic = (bundle: string): string => `standards-${bundle.slice(bundle.lastIndexOf("/") + 1).replace(/^\d+-/, "")}`;
/** Topic names in index order. Each stays small enough for a client to show inline, except `all`, the unsplit text. */
export const GUIDANCE_TOPICS: readonly string[] = ["style", "workflow", "components", ...STANDARDS_BUNDLES.map(standardsTopic), "sequence-writing", "all"];
const unescapeAttribute = (value: string): string => value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Split a snapshot's assembled text into topics. Every topic line is a verbatim line of `snapshot.text`, so a task's topics come from its pinned snapshot. */
export function guidanceTopics(snapshot: Pick<GuidanceSnapshot, "text">): GuidanceTopic[] {
  return splitTopics(snapshot).map(topic => ({ ...topic, text: servedText(topic.text) }));
}
function splitTopics(snapshot: Pick<GuidanceSnapshot, "text">): GuidanceTopic[] {
  const lines = snapshot.text.split("\n");
  const section = (tag: string): string[] => {
    const start = lines.findIndex(line => line.startsWith(`<${tag} `) || line === `<${tag}>`);
    const end = start < 0 ? -1 : lines.indexOf(`</${tag}>`, start);
    if (end < 0) throw new Error(`Authoring guidance has no ${tag} section.`);
    return lines.slice(start, end + 1);
  };
  // Section bodies are indented one level, so a page's closing tag is the first two-space `</doc>` after its opening line.
  const page = (block: string[], bundle: string) => {
    const start = block.findIndex(line => line.startsWith(`  <doc path="${bundle}"`));
    const end = start < 0 ? -1 : block[start]!.endsWith("</doc>") ? start : block.indexOf("  </doc>", start);
    if (end < 0) throw new Error(`Authoring guidance has no ${bundle} page.`);
    const title = /\btitle="([^"]*)"/.exec(block[start]!)?.[1];
    return { lines: block.slice(start, end + 1), title: title ? unescapeAttribute(title) : bundle };
  };
  const style = section("docs_style_guide");
  const standards = section("docs_structure_standards");
  const workflow = section("docs_editor_workflow");
  return [
    { topic: "style", title: "Style Guide", covers: `Style guide pages ${STYLE_GUIDE_BUNDLES.map(bundle => page(style, bundle).title).join(", ").replace(/, ([^,]*)$/, " and $1")}. Required once per task before the first edit.`, text: style.join("\n") },
    { topic: "workflow", title: page(workflow, WORKFLOW_BUNDLES[0]!).title, covers: "Editor workflow: the task steps, requests, page titles, page and asset management, and html blocks.", text: workflow.join("\n") },
    { topic: "components", title: "Components", covers: "Visual-component selection and the component catalog. Pass component for one component's full reference.", text: [...section("docs_visual_components"), ...section("docs_component_catalog")].join("\n") },
    ...STANDARDS_BUNDLES.map(bundle => {
      const doc = page(standards, bundle);
      return { topic: standardsTopic(bundle), title: `${doc.title} Standard`, covers: `${doc.title} standard.`, text: [standards[0]!, ...doc.lines, standards.at(-1)!].join("\n") };
    }),
    { topic: "sequence-writing", title: "Sequence Writing", covers: "The sequence language, column order, the writing rules for sequence programs, and the sequence design decisions. Required once per task before a sequence program or a new sequence sidecar.", text: section("sequence_writing").join("\n") },
    { topic: "all", title: "All Guidance", covers: "Every topic in one text. Prefer single topics.", text: snapshot.text },
  ];
}
