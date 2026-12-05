/** Shared standing knowledge for internal and external Docs authors. No kernel runtime. */
import { projectToMarkdown } from "./project-markdown";
import { validateDocDocument } from "./doc-schema";
import { visualComponentGuidance } from "./visual-component-guidance";
import { renderBlockChoiceBullets, renderBlockChoiceTable, TABLE_ALTERNATIVES, TABLE_RULE } from "./block-choice";
import type { ComponentManifest } from "./components/types";
import { ALL_COMPONENTS } from "./components";
import { Schema } from "effect"
import { invariant } from "./lib/invariant";

/** The flat standards (universal protocol plus opt-in layout patterns and code mapping) rendered into <docs_structure_standards>, in reading order. */
export const STANDARDS_BUNDLES: ReadonlyArray<string> = [
	"10-system-design/10-doc-standards/10-structure",
	"10-system-design/10-doc-standards/20-numbering",
	"10-system-design/10-doc-standards/30-cross-doc-linking",
	"10-system-design/10-doc-standards/40-layout-patterns",
	"10-system-design/10-doc-standards/50-code-mapping",
	"10-system-design/10-doc-standards/60-lints-and-checks",
];

/** The corpus bundles rendered into <docs_style_guide>, in reading order. */
export const STYLE_GUIDE_BUNDLES: ReadonlyArray<string> = [
	"10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
];

/** The editor workflow guide, rendered into <docs_editor_workflow>. docs_guidance serves it as topic `workflow`. */
export const WORKFLOW_BUNDLES: ReadonlyArray<string> = [
	"40-guides/15-editor-workflow",
];

const INDENT = "  ";

function indent(body: string): string {
	return body
		.split("\n")
		.map((line) => (line.length > 0 ? `${INDENT}${line}` : line))
		.join("\n");
}

/** Wraps body in a tag, indenting it one level; nested calls accumulate. */
function block(tag: string, attrs: string, body: string): string {
	const open = attrs.length > 0 ? `<${tag} ${attrs}>` : `<${tag}>`;
	return [open, indent(body), `</${tag}>`].join("\n");
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderCorpusDoc(docsRoot: string, bundle: string, raw: string): string {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return `<doc path="${bundle}" file="${escapeAttribute(guidanceBundleFile(docsRoot, bundle))}" status="unparseable"></doc>`;
	}
	const validated = validateDocDocument(parsed);
	if (!validated.ok) {
		return `<doc path="${bundle}" file="${escapeAttribute(guidanceBundleFile(docsRoot, bundle))}" status="invalid"></doc>`;
	}
	const title = validated.document.title ?? bundle;
	return block(
		"doc",
		`path="${bundle}" file="${escapeAttribute(guidanceBundleFile(docsRoot, bundle))}" title="${escapeAttribute(title)}"`,
		projectToMarkdown(validated.document),
	);
}


export const AUTHORING_COMPONENT_MANIFESTS: readonly ComponentManifest[] = ALL_COMPONENTS.map(component => component.manifest);
export const ComponentGuidance = Schema.Struct({
  name: Schema.mutableKey(Schema.String),
  ownedTypes: Schema.mutableKey(Schema.Array(Schema.String)),
  description: Schema.mutableKey(Schema.String),
  whenToUse: Schema.mutableKey(Schema.String),
  example: Schema.mutableKey(Schema.String),
  docsPath: Schema.mutableKey(Schema.String)
})
export type ComponentGuidance = typeof ComponentGuidance.Type

/** Fails on missing metadata instead of hiding a registered component from agents. */
export function componentGuidance(manifests = AUTHORING_COMPONENT_MANIFESTS): ComponentGuidance[] {
  return manifests.map(manifest => {
    invariant(
      manifest.authoring?.whenToUse && manifest.authoring.example && manifest.authoring.docsPath,
      `Component ${manifest.name} has no authoring guidance.`,
    );
    return { name: manifest.name, ownedTypes: [...manifest.ownedTypes], description: manifest.description, ...manifest.authoring };
  });
}

export function renderComponentCatalog(components = componentGuidance()): string {
  const blockChoiceSection = [
    "## Block Choice Map",
    "Scan the categories below to pick the closed typed block for each shape. First use of any block pushes its focused XML card automatically, and docs_guidance(component) opens its full chapter.",
    renderBlockChoiceBullets(),
    "### Pick a Table Last",
    `Rank \`structured-table\` last among the typed blocks. ${TABLE_RULE} Try a better shape first:`,
    TABLE_ALTERNATIVES.map(alternative => `- ${alternative}`).join("\n"),
    "### Shape-to-Block Lookup Table",
    renderBlockChoiceTable(),
  ].join("\n\n");

  const componentChapters = components.map(component => [
    `### ${component.name}`,
    `Block types: ${component.ownedTypes.join(", ")}`,
    component.whenToUse,
    `Example: ${component.example}`,
    `Details: ${component.docsPath}`,
  ].join("\n\n")).join("\n\n");

  return [blockChoiceSection, "## Component Summaries", componentChapters].join("\n\n");
}

export const AUTHORING_BUNDLES = [
  ...STANDARDS_BUNDLES,
  ...STYLE_GUIDE_BUNDLES,
  ...WORKFLOW_BUNDLES,
];
export const guidanceBundleFile = (docsRoot: string, bundle: string): string => `${docsRoot.replace(/[\\/]$/, "")}/${bundle}/doc.json`;
export const AuthoringInput = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  status: Schema.mutableKey(Schema.String),
  content: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type AuthoringInput = typeof AuthoringInput.Type

/** The same renderer is used by kernel loaders and the MCP skill/resource adapter. */
export function assembleAuthoringGuidance(docsRoot: string, inputs: readonly AuthoringInput[]): string {
  const loaded = new Map(inputs.map(input => [input.path, input]));
  const renderBundles = (bundles: readonly string[]) => bundles.map(bundle => {
    const file = guidanceBundleFile(docsRoot, bundle);
    const input = loaded.get(file);
    if (input?.status !== "ok" || input.content === undefined) {
      return `<doc path="${bundle}" file="${escapeAttribute(file)}" status="${escapeAttribute(input?.status ?? "missing")}"></doc>`;
    }
    return renderCorpusDoc(docsRoot, bundle, input.content);
  }).join("\n");
  return [
    block("docs_visual_components", 'source="docs-model component manifests"', visualComponentGuidance()),
    block("docs_component_catalog", 'source="docs-model component manifests"', renderComponentCatalog()),
    block("docs_structure_standards", 'source="docs-system corpus · 10-system-design/10-doc-standards"', renderBundles(STANDARDS_BUNDLES)),
    block("docs_style_guide", 'source="docs-system corpus · 10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints"', renderBundles(STYLE_GUIDE_BUNDLES)),
    block("docs_editor_workflow", 'source="docs-system corpus · 40-guides/15-editor-workflow"', renderBundles(WORKFLOW_BUNDLES)),
  ].join("\n");
}
