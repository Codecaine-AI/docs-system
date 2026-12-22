import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Config, Data, Effect } from "effect";
import { FAMILY_GUIDE_IDS, getCanvasFamilyGuides } from "@codecaine-ai/canvas/family-guides";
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
import { CHART_GUIDES } from "../../docs-model/src/components/chart/guide";
import { validateDocDocument } from "../../docs-model/src/doc-schema";
import { projectToMarkdown } from "../../docs-model/src/project-markdown";
import { COMPONENT_MICRO_CARDS, renderCoreAuthoringGuideXml } from "./authoring-guide";
import { INSTRUCTIONS } from "./instructions";
import { readSetting } from "./codecaine-env";
import { invariant } from "./lib/invariant";

const PACKAGE_ROOT = readSetting(Config.String("CODECAINE_DOCS_PACKAGE_ROOT").pipe(Config.withDefault(resolve(dirname(fileURLToPath(import.meta.url)), ".."))));
const REPO_ROOT = resolve(PACKAGE_ROOT, "../..");
const GUIDANCE_SCHEMA_VERSION = 1;
type GuidanceSource = {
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
const hashGuidanceContent = (content: string): string => createHash("sha256").update(content).digest("hex");
/** The chart guides, one docs_guidance topic per chartType. */
const CHART_GUIDES_SOURCE = "packages/docs-model/src/components/chart/guide.ts";
/** The five Canvas diagram family guides, served under their bare family IDs. */
export const CANVAS_FAMILY_GUIDES_SOURCE = "@codecaine-ai/canvas/family-guides";
const CANVAS_FAMILY_COVERS: Readonly<Record<string, string>> = {
  "system-map": "Canvas system-map family guide: components, ownership sections, boundaries, and budget.",
  flow: "Canvas flow family guide: ordered steps, decisions, error branches, and budget.",
  hierarchy: "Canvas hierarchy family guide: single-parent trees, depth limit, and layout rules.",
  "state-machine": "Canvas state-machine family guide: states, guarded transitions, self-loops, and budget.",
  "data-model": "Canvas data-model family guide: entity cards, per-section budget, row wires, and crow's-foot cardinality.",
};
const repoRuntimeFiles = [
  "packages/docs-model/src/authoring-guidance.ts",
  "packages/docs-model/src/block-choice.ts",
  "packages/docs-model/src/visual-component-guidance.ts",
  "packages/docs-model/src/project-markdown.ts",
  CHART_GUIDES_SOURCE,
  ...componentGuidance().map(component => `packages/docs-model/src/components/${component.name}/manifest.ts`),
];

function canvasRuntimeEntries(): readonly { key: string; file: string }[] {
  const familyGuidesKey = "@codecaine-ai/canvas/authoring/family-guides.ts";
  const guideKeys = FAMILY_GUIDE_IDS.map((id) => `@codecaine-ai/canvas/authoring/guides/${id}.prompt.json`);
  if (typeof __DOCS_RUNTIME_SOURCES__ !== "undefined" && __DOCS_RUNTIME_SOURCES__[familyGuidesKey]) {
    return [
      { key: familyGuidesKey, file: "" },
      ...guideKeys.map((key) => ({ key, file: "" })),
    ];
  }
  const entry = createRequire(join(PACKAGE_ROOT, "package.json")).resolve("@codecaine-ai/canvas/family-guides");
  const authoringDir = dirname(entry);
  return [
    { key: familyGuidesKey, file: entry },
    ...FAMILY_GUIDE_IDS.map((id) => ({
      key: `@codecaine-ai/canvas/authoring/guides/${id}.prompt.json`,
      file: join(authoringDir, "guides", `${id}.prompt.json`),
    })),
  ];
}

const runtimeEntries = (): readonly { key: string; file: string }[] => [
  ...repoRuntimeFiles.map((path) => ({ key: path, file: join(REPO_ROOT, path) })),
  ...canvasRuntimeEntries(),
];
// JavaScript metadata is imported once. A service restart is necessary after its sources change.
declare const __DOCS_RUNTIME_SOURCES__: Record<string, string> | undefined;
/** The sequence package's WRITING_GUIDE, served as topic `sequence-writing`. */
export const SEQUENCE_WRITING_SOURCE = "@codecaine-ai/sequence/language#WRITING_GUIDE";

function replaceRequired(text: string, target: string, replacement: string, label: string): string {
  if (!text.includes(target)) {
    throw new Error(`trimLintedSequenceWritingGuide drift: expected "${label}" in sequence WRITING_GUIDE.`);
  }
  return text.replace(target, replacement);
}

/**
 * Trim reader rules from the external sequence package's WRITING_GUIDE that are fully
 * enforced by deterministic sequence lints (`long-label`, `long-guard`, `sequence.participant-cap`,
 * `sequence.message-cap`) and the unified envelope. Keeps every non-linted or partially-linted
 * reader rule (including "Draw one arrow for each call"). Fails loud if upstream wording drifts.
 */
export function trimLintedSequenceWritingGuide(guide: string): string {
  // The standalone sequence editor supports style overrides. Docs rejects them at the write gate.
  let out = replaceRequired(
    guide,
    "  - Set colors and spacing with `docs_sequence_set_style`, never in the program.",
    "  - Leave style empty to inherit the locked Docs theme. The Docs write gate rejects overrides from `docs_sequence_set_style`.",
    "locked Docs theme",
  );
  out = replaceRequired(
    out,
    "These rules keep a program readable and faithful to its brief. The lints of `docs_sequence_set_program` check four of them.",
    "These rules keep a program readable and faithful to its brief.",
    "reader intro lint note",
  );
  out = replaceRequired(
    out,
    "  - Keep a plain-words label to 40 characters or fewer and a code call to 56. Keep each argument the brief names and drop the others.\n",
    "  - Keep each argument the brief names and drop the others.\n",
    "long-label length limit",
  );
  out = replaceRequired(
    out,
    "  - Keep a guard to 60 characters or fewer by cutting filler words, never a condition. A note cannot restrict a branch, so a condition never moves to a note.\n",
    "  - A note cannot restrict a branch, so a condition never moves to a note.\n",
    "long-guard length limit",
  );
  out = replaceRequired(
    out,
    "- **Size, Notes and Findings**\n",
    "- **Notes**\n",
    "size/notes/findings heading",
  );
  out = replaceRequired(
    out,
    "  - Keep a diagram to about 5 participants and 20 messages, and split a larger flow into two blocks.\n",
    "",
    "participant/message size cap",
  );
  out = replaceRequired(
    out,
    "  - Fix each `long-label`, `long-guard`, `joined-calls` or `leftward-call` finding in a `docs_sequence_set_program` result.\n",
    "",
    "manual findings reminder",
  );
  out = replaceRequired(
    out,
    "  - Read `docs_guidance` topic `sequence-writing` with your `task_id` before you write a program. The docs server refuses `docs_sequence_set_program` and a new sequence sidecar until the task reads it.",
    "  - Read `docs_guidance` topic `sequence-writing` with your `task_id` before you write a program, or unlock sequence writes via the `sequence` micro-card (from `docs_component_read` with `task_id`, or attached inline on a first write refusal for retry). The docs server refuses `docs_sequence_set_program` and a new sequence sidecar until the task reads the topic or receives the micro-card.",
    "sequence write unlock rule",
  );
  return out;
}

const sequenceWritingSection = (guide: string): string =>
  `<sequence_writing source="${SEQUENCE_WRITING_SOURCE}">\n${trimLintedSequenceWritingGuide(guide).trimEnd()}\n</sequence_writing>`;

/** The chart guides section: one `<chart_guide>` page per chartType, split into topics `chart-<chartType>`. */
export const chartGuidesSection = (): string => [
  `<chart_guides source="${CHART_GUIDES_SOURCE}">`,
  ...CHART_GUIDES.map(guide => `<chart_guide topic="${guide.topic}">\n${guide.text}\n</chart_guide>`),
  `</chart_guides>`,
].join("\n");

/** The five Canvas family guides section, split into bare family topics. */
export const canvasFamilyGuidesSection = (): string => [
  `<canvas_family_guides source="${CANVAS_FAMILY_GUIDES_SOURCE}">`,
  ...getCanvasFamilyGuides().map(guide => `<canvas_family_guide topic="${guide.id}">\n${guide.text}\n</canvas_family_guide>`),
  `</canvas_family_guides>`,
].join("\n");

/** Guidance could not be read: a file is missing or not a valid doc, a section is missing, or the runtime changed. */
class GuidanceInvalid extends Data.TaggedError("GuidanceInvalid")<{ readonly message: string }> {}

const read = (file: string) =>
  Effect.tryPromise({ try: () => readFile(file, "utf8"), catch: (cause) => new GuidanceInvalid({ message: cause instanceof Error ? cause.message : String(cause) }) });

/** The hash of each runtime file when this process started: hashed once, at module load. */
const initialRuntimeSources = Effect.runPromise(Effect.forEach(runtimeEntries(), ({ key, file }) =>
  typeof __DOCS_RUNTIME_SOURCES__ !== "undefined" && __DOCS_RUNTIME_SOURCES__[key]
    ? Effect.succeed({ path: key, file, hash: __DOCS_RUNTIME_SOURCES__[key] })
    : read(file).pipe(Effect.map((content) => ({ path: key, file, hash: hashGuidanceContent(content) }))), { concurrency: "unbounded" }));

const renderChecked = (file: string, content: string) => Effect.gen(function* () {
  const parsed = yield* Effect.try({ try: (): unknown => JSON.parse(content), catch: () => new GuidanceInvalid({ message: `Authoring guidance is not valid JSON: ${file}` }) });
  const validated = validateDocDocument(parsed);
  if (!validated.ok) return yield* new GuidanceInvalid({ message: `Authoring guidance is structurally invalid: ${file}: ${JSON.stringify(validated.issues)}` });
  return projectToMarkdown(validated.document);
});

/** Read canonical guidance each task. No project overrides or cached corpus text. */
export const loadGuidanceEffect = Effect.fn("guidance.load")(function* (options: { docsRoot?: string } = {}) {
  const docsRoot = resolve(options.docsRoot ?? join(REPO_ROOT, "docs"));
  const components = componentGuidance();
  const sources: GuidanceSource[] = [];
  const inputs = yield* Effect.forEach(AUTHORING_BUNDLES, (bundle) => Effect.gen(function* () {
    const file = guidanceBundleFile(docsRoot, bundle);
    const content = yield* read(file);
    yield* renderChecked(file, content);
    return { path: file, status: "ok", content, bundle };
  }), { concurrency: "unbounded" });
  for (const input of inputs) sources.push({
    path: `docs/${input.bundle}/doc.json`,
    sha256: hashGuidanceContent(input.content),
    kind: STANDARDS_BUNDLES.includes(input.bundle)
      ? "standard"
      : WORKFLOW_BUNDLES.includes(input.bundle)
        ? "workflow"
        : "style",
  });
  const componentReferences: Record<string, string> = {};
  for (const component of components) {
    const file = guidanceBundleFile(docsRoot, component.docsPath);
    const content = yield* read(file);
    componentReferences[component.name] = yield* renderChecked(file, content);
    sources.push({ path: `docs/${component.docsPath}/doc.json`, sha256: hashGuidanceContent(content), kind: "component-doc" });
  }
  const managed = readSetting(Config.String("CODECAINE_DOCS_MANAGED").pipe(Config.withDefault(""))) === "1";
  const initialSources = yield* Effect.tryPromise({ try: () => initialRuntimeSources, catch: (cause) => cause instanceof GuidanceInvalid ? cause : new GuidanceInvalid({ message: String(cause) }) });
  for (const initial of initialSources) {
    if (!managed) {
      const current = hashGuidanceContent(yield* read(initial.file));
      if (current !== initial.hash) return yield* new GuidanceInvalid({ message: `Authoring runtime changed: ${initial.path}. Restart the Docs System service before beginning a new task.` });
    }
    sources.push({ path: initial.path, sha256: initial.hash, kind: initial.path.endsWith("manifest.ts") ? "component-manifest" : "renderer" });
  }
  // A writer can complete a task without requesting any topic. Fingerprint what
  // the client receives at startup, on docs_begin and on first block use too.
  for (const [name, content] of Object.entries({
    instructions: INSTRUCTIONS,
    authoring_guide: renderCoreAuthoringGuideXml(),
    component_cards: JSON.stringify(COMPONENT_MICRO_CARDS),
  })) {
    sources.push({ path: `@codecaine-ai/docs-mcp#${name}`, sha256: hashGuidanceContent(content), kind: "renderer" });
  }
  const trimmedSequenceGuide = trimLintedSequenceWritingGuide(WRITING_GUIDE);
  sources.push({ path: SEQUENCE_WRITING_SOURCE, sha256: hashGuidanceContent(trimmedSequenceGuide), kind: "sequence-writing" });
  const text = `${assembleAuthoringGuidance(docsRoot, inputs)}\n${sequenceWritingSection(WRITING_GUIDE)}\n${chartGuidesSection()}\n${canvasFamilyGuidesSection()}`;
  // Include the projection itself so a changed projection dependency cannot keep the old identity.
  const problem = splitTopics({ text }).problem;
  if (problem) return yield* new GuidanceInvalid({ message: problem });
  const snapshotId = `sha256:${hashGuidanceContent(JSON.stringify({ version: GUIDANCE_SCHEMA_VERSION, sources, components, text, componentReferences }))}`;
  const snapshot: GuidanceSnapshot = { text, snapshotId, components, sources, componentReferences };
  return snapshot;
});

/** Promise facade of loadGuidanceEffect. It rejects with GuidanceInvalid. */
export const loadGuidance = (options: { docsRoot?: string } = {}): Promise<GuidanceSnapshot> => Effect.runPromise(loadGuidanceEffect(options));

let servedTextHook: ((text: string) => string) | undefined;
/** Test hook for the manifest mutation test. It rewrites each served topic text and component reference. The snapshot and the manifest stay unchanged. */
export function setServedTextHook(hook?: (text: string) => string): void { servedTextHook = hook; }
/** Guidance text as docs_guidance serves it. */
export const servedText = (text: string): string => servedTextHook ? servedTextHook(text) : text;
/** One component's reference as the generated skill file holds it, from the fields docs_guidance serves for that component. */
const componentReferenceText = (component: Pick<ComponentGuidance, "whenToUse" | "example" | "docsPath">, reference: string): string =>
  `${component.whenToUse}\n\nExample: ${component.example}\n\nCanonical document: \`${component.docsPath}\`.\n\n${reference}`;

export type GuidanceTopic = { topic: string; title: string; covers: string; text: string };
/** Readable topic name for one structure-standards bundle, such as `standards-cross-doc-linking`. */
const standardsTopic = (bundle: string): string => `standards-${bundle.slice(bundle.lastIndexOf("/") + 1).replace(/^\d+-/, "")}`;
/** Cover lines for standards that need more than the default "<title> standard." line. */
const STANDARDS_COVERS: Readonly<Record<string, string>> = {
  "10-system-design/10-doc-standards/10-structure": "Page structure and depth. See which facts to keep beside a decision and when to link to a child page for details.",
  "10-system-design/10-doc-standards/40-layout-patterns": "Layout patterns standard. Read when starting or reorganizing a corpus.",
  "10-system-design/10-doc-standards/50-code-mapping": "Optional code mapping standard. Read when linking docs directly to repo-relative source files, symbols, or lines.",
};
/** Topic names in index order. Each stays small enough for a client to show inline, except `all`, the unsplit text. */
export const GUIDANCE_TOPICS: readonly string[] = [
  "style",
  "workflow",
  "components",
  ...STANDARDS_BUNDLES.map(standardsTopic),
  "sequence-writing",
  ...CHART_GUIDES.map(guide => guide.topic),
  ...FAMILY_GUIDE_IDS,
  "all",
];
const unescapeAttribute = (value: string): string => value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * Split a snapshot's assembled text into topics. Every topic line is a verbatim line of `snapshot.text`, so a task's
 * topics come from its pinned snapshot. loadGuidance refuses a text with a missing section or page, so a loaded
 * snapshot always splits.
 */
export function guidanceTopics(snapshot: Pick<GuidanceSnapshot, "text">): GuidanceTopic[] {
  const split = splitTopics(snapshot);
  invariant(split.problem === undefined, split.problem ?? "");
  return split.topics.map(topic => ({ ...topic, text: servedText(topic.text) }));
}
/** The topics of a text, or the first missing section or page as `problem`. */
function splitTopics(snapshot: Pick<GuidanceSnapshot, "text">): { topics: GuidanceTopic[]; problem?: string } {
  const lines = snapshot.text.split("\n");
  let problem: string | undefined;
  const missing = (text: string) => { problem ??= text; };
  const section = (tag: string): string[] => {
    const start = lines.findIndex(line => line.startsWith(`<${tag} `) || line === `<${tag}>`);
    const end = start < 0 ? -1 : lines.indexOf(`</${tag}>`, start);
    if (end < 0) missing(`Authoring guidance has no ${tag} section.`);
    return end < 0 ? [] : lines.slice(start, end + 1);
  };
  // Section bodies are indented one level, so a page's closing tag is the first two-space `</doc>` after its opening line.
  const page = (block: string[], bundle: string) => {
    const start = block.findIndex(line => line.startsWith(`  <doc path="${bundle}"`));
    const opening = block[start] ?? "";
    const end = start < 0 ? -1 : opening.endsWith("</doc>") ? start : block.indexOf("  </doc>", start);
    if (end < 0) missing(`Authoring guidance has no ${bundle} page.`);
    const title = /\btitle="([^"]*)"/.exec(opening)?.[1];
    return { lines: block.slice(start, end + 1), title: title ? unescapeAttribute(title) : bundle };
  };
  const style = section("docs_style_guide");
  const standards = section("docs_structure_standards");
  const workflow = section("docs_editor_workflow");
  const chart = section("chart_guides");
  const canvasFamily = section("canvas_family_guides");
  const topics: GuidanceTopic[] = [
    { topic: "style", title: "Style Guide", covers: `Style guide reference (${STYLE_GUIDE_BUNDLES.map(bundle => page(style, bundle).title).join(", ").replace(/, ([^,]*)$/, " and $1")}). Optional deep reference: docs_begin returns the compact authoring guide inline and unlocks editing immediately.`, text: style.join("\n") },
    { topic: "workflow", title: page(workflow, WORKFLOW_BUNDLES[0]!).title, covers: "Editor workflow: the task steps, requests, page titles, page and asset management, and html blocks.", text: workflow.join("\n") },
    { topic: "components", title: "Components", covers: "Visual-component selection and the component catalog. Pass component for one component's full reference.", text: [...section("docs_visual_components"), ...section("docs_component_catalog")].join("\n") },
    ...STANDARDS_BUNDLES.map(bundle => {
      const doc = page(standards, bundle);
      return { topic: standardsTopic(bundle), title: `${doc.title} Standard`, covers: STANDARDS_COVERS[bundle] ?? `${doc.title} standard.`, text: [standards[0]!, ...doc.lines, standards.at(-1)!].join("\n") };
    }),
    { topic: "sequence-writing", title: "Sequence Writing", covers: "The sequence language, column order, the writing rules for sequence programs, and the sequence design decisions. Reading this topic or receiving the sequence micro-card (via docs_component_read with task_id or inline on a first write refusal) unlocks sequence writes once per task.", text: section("sequence_writing").join("\n") },
    ...CHART_GUIDES.map(guide => {
      // Each chart topic is its one page inside the section's opening and closing lines.
      const start = chart.indexOf(`<chart_guide topic="${guide.topic}">`);
      const end = start < 0 ? -1 : chart.indexOf("</chart_guide>", start);
      if (end < 0) missing(`Authoring guidance has no ${guide.topic} chart guide.`);
      return { topic: guide.topic, title: guide.title, covers: guide.covers, text: end < 0 ? "" : [chart[0]!, ...chart.slice(start, end + 1), chart.at(-1)!].join("\n") };
    }),
    ...getCanvasFamilyGuides().map(guide => {
      const start = canvasFamily.indexOf(`<canvas_family_guide topic="${guide.id}">`);
      const end = start < 0 ? -1 : canvasFamily.indexOf("</canvas_family_guide>", start);
      if (end < 0) missing(`Authoring guidance has no ${guide.id} canvas family guide.`);
      return {
        topic: guide.id,
        title: guide.title,
        covers: CANVAS_FAMILY_COVERS[guide.id] ?? `${guide.title} guide.`,
        text: end < 0 ? "" : [canvasFamily[0]!, ...canvasFamily.slice(start, end + 1), canvasFamily.at(-1)!].join("\n"),
      };
    }),
    { topic: "all", title: "All Guidance", covers: "Every topic in one text. Prefer single topics.", text: snapshot.text },
  ];
  return problem === undefined ? { topics } : { topics, problem };
}
