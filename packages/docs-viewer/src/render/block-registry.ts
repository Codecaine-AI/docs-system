import type { Html } from "@effect/ui/html";
import type { DocView } from "../effect-ui/view";
import type { DeltaSpan, DocBlock, DocBlockType } from "@codecaine-ai/docs-model/doc-schema";
import { DOC_BLOCK_TYPES } from "@codecaine-ai/docs-model/doc-schema";
import type { DocBlockLayout } from "./block-layout";
import { invariant } from "../lib/invariant";
import type { AppEmbedHost } from "../components/rich-text/app-embed-host";
import { descriptors as canvasDescriptors } from "../components/canvas/descriptor";
import { descriptors as codeDescriptors } from "../components/code/descriptor";
import { descriptors as fileTreeDescriptors } from "../components/file-tree/descriptor";
import { descriptors as interactionSurfaceDescriptors } from "../components/interaction-surface/descriptor";
import { descriptors as richTextDescriptors } from "../components/rich-text/descriptors";
import { descriptors as sequenceDescriptors } from "../components/sequence/descriptor";
import { descriptors as stateShapeDescriptors } from "../components/state-shape/descriptor";
import { descriptors as structuredTableDescriptors } from "../components/structured-table/descriptor";
import { descriptors as processOutlineDescriptors } from "../components/process-outline/descriptor";
import { descriptors as stackDescriptors } from "../components/stack/descriptor";
import { descriptors as callStackDescriptors } from "../components/call-stack/descriptor";
import { descriptors as componentTreeDescriptors } from "../components/component-tree/descriptor";
import { descriptors as pseudocodeDescriptors } from "../components/pseudocode/descriptor";
import { descriptors as fileExplorerDescriptors } from "../components/file-explorer/descriptor";
import { descriptors as chartDescriptors } from "../components/chart/descriptor";
import { descriptors as workflowTreeDescriptors } from "../components/workflow-tree/descriptor";

/** What a `canvas` block hands `ctx.renderCanvas`. */
export type DocCanvasEmbedInput = {
  id: string;
  canvasId?: string | undefined;
  src?: string | undefined;
  view?: string | undefined;
  title?: string | undefined;
};

/** What a `sequence` block hands `ctx.renderSequence`. */
export type DocSequenceEmbedInput = {
  id: string;
  sequenceId?: string | undefined;
  src?: string | undefined;
  title?: string | undefined;
};

/**
 * What a block's `render` gets from the surface that draws it: the read
 * renderer (DocBlockRenderer) or an editor node view. `M` is the message type
 * of the component whose view is being built, and every function takes that
 * view's `h` first, as an Effect UI view function does.
 */
export type DocBlockRenderContext<M = never> = {
  /** Renders delta spans to inline nodes (bold/italic/strike/code/link/reference marks). */
  renderText: (h: Html.H<M>, text: DeltaSpan[] | undefined) => DocView<M>;
  /** Renders the block's ordered children recursively. */
  renderChildren: (h: Html.H<M>, block: DocBlock) => DocView<M>;
  /** Markdown string -> nodes; used by adapted MDX block implementations. */
  renderMarkdown: (h: Html.H<M>, markdown: string) => DocView<M>;
  /** Canvas embed by id or legacy src (+ optional container view crop, D4/§4.4). */
  renderCanvas?: ((h: Html.H<M>, input: DocCanvasEmbedInput) => DocView<M>) | undefined;
  /** Sequence embed by id or sidecar src (mirrors `renderCanvas`). */
  renderSequence?: ((h: Html.H<M>, input: DocSequenceEmbedInput) => DocView<M>) | undefined;
  /** Resolves a bundle-relative image/video src to a fetchable URL. */
  resolveAssetSrc?: ((src: string) => string) | undefined;
  /** Resolves `app-embed` references to URLs. Omit it and app embeds render their "App not available here" state. */
  appEmbeds?: AppEmbedHost | undefined;
  /** The page's color scheme; static pages leave it out (light). */
  colorScheme?: "light" | "dark" | undefined;
  /**
   * True only in the workbench: a chart adds its tooltip, focusable marks and
   * legend toggle. Static publish, its client script and PDF export leave it
   * out, so a chart there keeps only the native title on each mark.
   */
  interactiveCharts?: boolean | undefined;
};

/**
 * A block type's view: `(h, block, ctx) => nodes`. Key the block's own
 * element with `block.id`, and key a component child with `block.id` too.
 */
export type DocBlockRender = <M>(h: Html.H<M>, block: DocBlock, ctx: DocBlockRenderContext<M>) => DocView<M>;

export type { AppEmbedHost, AppEmbedRef } from "../components/rich-text/app-embed-host";

export type DocBlockDescriptor = {
  type: DocBlockType;
  targetKind: string;
  label: string;
  agentDescription: string;
  /** Typed doc ops applicable to this block type (see doc-ops.ts DocOp union). */
  patchOps: readonly string[];
  /**
   * Where this block type sits on the page: which width lane it claims and
   * whether that lane is left-anchored or centered (block-layout.ts). Omit
   * for the default — the standard text measure, left-justified — which is
   * what every text-like block type wants. The read renderer and atom editor
   * NodeViews read this declaration; editable text nodes use the editor
   * host's shared text-lane fallback.
   */
  layout?: DocBlockLayout | undefined;
  render: DocBlockRender;
};

export { deltaToMarkdown, deltaToPlainText } from "./descriptor-helpers";

const COMPONENT_DESCRIPTORS: readonly DocBlockDescriptor[][] = [
  richTextDescriptors,
  codeDescriptors,
  fileTreeDescriptors,
  structuredTableDescriptors,
  interactionSurfaceDescriptors,
  stateShapeDescriptors,
  canvasDescriptors,
  sequenceDescriptors,
  processOutlineDescriptors,
  stackDescriptors,
  callStackDescriptors,
  componentTreeDescriptors,
  pseudocodeDescriptors,
  fileExplorerDescriptors,
  chartDescriptors,
  workflowTreeDescriptors,
];

function buildRegistry(): Map<DocBlockType, DocBlockDescriptor> {
  const { registry, duplicates } = COMPONENT_DESCRIPTORS.flat().reduce(
    (state, descriptor) => {
      const { registry, duplicates } = state;
      if (registry.has(descriptor.type)) duplicates.add(descriptor.type);
      registry.set(descriptor.type, descriptor);
      return state;
    },
    {
      registry: new Map<DocBlockType, DocBlockDescriptor>(),
      duplicates: new Set<string>(),
    },
  );

  const expected = new Set<string>(DOC_BLOCK_TYPES);
  const missing = DOC_BLOCK_TYPES.filter((type) => !registry.has(type));
  const extra = [...registry.keys()].filter((type) => !expected.has(type));
  const issues = [
    missing.length ? `missing: ${missing.join(", ")}` : null,
    extra.length ? `extra: ${extra.join(", ")}` : null,
    duplicates.size ? `duplicate: ${[...duplicates].join(", ")}` : null,
  ].filter((issue): issue is string => issue !== null);

  invariant(issues.length === 0, `Doc block registry drift — ${issues.join("; ")}`);

  return registry;
}

const BLOCK_REGISTRY = buildRegistry();

export function getDocBlockDescriptor(type: string): DocBlockDescriptor | null {
  return BLOCK_REGISTRY.get(type as DocBlockType) ?? null;
}
