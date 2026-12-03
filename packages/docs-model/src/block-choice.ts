/**
 * Single source of truth mapping every Docs System content shape to its block type.
 * Used by Layer 1 docs_begin XML guidance, docs_guidance(topic: "components"),
 * and the judge.shape-in-prose check.
 *
 * Extension note: future block families (such as Chart Block and Canvas Diagram
 * Families) add their shape bullets right here so every authoring surface updates
 * in one place.
 */

export interface BlockChoiceEntry {
  /** Exact DocBlock.type name. */
  readonly block: string;
  /** Short shape name a writer or reader recognizes first. */
  readonly shape: string;
  /** One concise rule stating when to choose this block. */
  readonly useWhen: string;
  /** Optional boundary noting which sibling block handles a nearby shape. */
  readonly notFor?: string;
  /** Optional component name for deeper reading via docs_guidance(component). */
  readonly guideComponent?: string;
}

export interface BlockChoiceGroup {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly entries: readonly BlockChoiceEntry[];
}

export const BLOCK_CHOICE_GROUPS: readonly BlockChoiceGroup[] = [
  {
    id: "diagrams_and_visuals",
    title: "Diagrams and Visuals",
    summary: "Pick the diagram whose structure matches the relationships you are explaining.",
    entries: [
      {
        block: "canvas",
        shape: "System map, ownership boundaries, or free-form graph",
        useWhen: "Show subsystems, dependencies, pipelines, or spatial connections (Canvas Diagram Families extends this family).",
        notFor: "Ordered time interactions (use sequence) or strict vertical layers (use stack).",
        guideComponent: "canvas",
      },
      {
        block: "sequence",
        shape: "Time-ordered calls, returns, waits, retries, and branches",
        useWhen: "Trace a bounded interaction across participants over time with sync, async, return, and failure paths.",
        notFor: "Static architecture (use canvas) or single-process function traces (use call-stack).",
        guideComponent: "sequence",
      },
      {
        block: "stack",
        shape: "Vertical architectural layers and boundary rules",
        useWhen: "Show strict top-to-bottom layers, uses arrows, and the exact rule enforced at each boundary line.",
        notFor: "Free placement or cross-cutting graphs (use canvas).",
        guideComponent: "stack",
      },
      {
        block: "html",
        shape: "UI mockup, wireframe, physical layout, or interactive model",
        useWhen: "Render a self-contained HTML and CSS visual that no closed typed block can express honestly.",
        notFor: "Tables, trees, or standard diagrams that already have a typed block.",
        guideComponent: "rich-text",
      },
    ],
  },
  {
    id: "structured_reference",
    title: "Structured Reference and Comparison",
    summary: "Put repeated fields, schemas, and API contracts into closed typed blocks instead of prose.",
    entries: [
      {
        block: "structured-table",
        shape: "Side-by-side comparison, matrix, or index",
        useWhen: "Compare rows that share the exact same columns and short scannable cells.",
        notFor: "Schema fields with types (use state-shape) or API operations (use interaction-surface).",
        guideComponent: "structured-table",
      },
      {
        block: "state-shape",
        shape: "Persisted or in-memory data schema and example",
        useWhen: "Document named typed fields, optionality, nesting, and one real JSON example.",
        notFor: "Operations or endpoints acting on state (use interaction-surface).",
        guideComponent: "state-shape",
      },
      {
        block: "interaction-surface",
        shape: "Actions, queries, commands, or events on a system",
        useWhen: "List operations with typed parameters, return shapes, and example payloads.",
        notFor: "Static data schemas (use state-shape) or plain comparison matrices (use structured-table).",
        guideComponent: "interaction-surface",
      },
    ],
  },
  {
    id: "code_flows_and_trees",
    title: "Code, Flows, and Trees",
    summary: "Match source evidence, algorithms, execution paths, and file hierarchies to their dedicated blocks.",
    entries: [
      {
        block: "code",
        shape: "Verbatim source snippet with line annotations",
        useWhen: "Show real implementation evidence from source files with an explicit language tag.",
        notFor: "Condensed logic without syntax noise (use pseudocode).",
        guideComponent: "code",
      },
      {
        block: "pseudocode",
        shape: "Algorithm or logic diff in plain words",
        useWhen: "Explain branching logic, invariants, or before/after behavior without source-language boilerplate.",
        notFor: "Verbatim source code (use code) or high-level phases (use process-outline).",
        guideComponent: "pseudocode",
      },
      {
        block: "process-outline",
        shape: "Expected execution workflow with phases and actor-action steps",
        useWhen: "Show a phased system workflow that can be compared against a trace.",
        notFor: "User-followed procedures (use numbered list-item) or exact function calls (use call-stack).",
        guideComponent: "process-outline",
      },
      {
        block: "call-stack",
        shape: "Exact function-to-function call path with file:line sources",
        useWhen: "Trace concrete code calls with branch conditions, source chips, and optional diff markers.",
        notFor: "High-level prose workflows (use process-outline) or React render trees (use component-tree).",
        guideComponent: "call-stack",
      },
      {
        block: "component-tree",
        shape: "React or UI component render hierarchy",
        useWhen: "Show which UI component renders which with JSX rows, branches, and focused hook rows.",
        notFor: "Plain function call paths (use call-stack).",
        guideComponent: "component-tree",
      },
      {
        block: "file-tree",
        shape: "Static directory and file layout",
        useWhen: "Show a folder hierarchy and explain what each path owns.",
        notFor: "Git diff or changed-files sidebar with gutter glyphs (use file-explorer).",
        guideComponent: "file-tree",
      },
      {
        block: "file-explorer",
        shape: "Changed-files editor sidebar with +, -, ~, > markers",
        useWhen: "Show the files a change added, modified, removed, or renamed with short change notes.",
        notFor: "Static directory layout listings (use file-tree).",
        guideComponent: "file-explorer",
      },
    ],
  },
  {
    id: "media_and_embeds",
    title: "Media and Live Embeds",
    summary: "Use dedicated media blocks for screenshots, visual comparisons, clips, and live apps.",
    entries: [
      {
        block: "image",
        shape: "One standalone illustration, photo, or screenshot",
        useWhen: "Embed one uploaded ./assets/images/ file with factual alt text describing what it shows.",
        notFor: "2 or more related comparison images (use image-grid).",
        guideComponent: "rich-text",
      },
      {
        block: "image-grid",
        shape: "Two or more related images side by side",
        useWhen: "Compare stages, angles, or before/after views of one subject with a heading on each panel.",
        notFor: "One standalone illustration (use image).",
        guideComponent: "rich-text",
      },
      {
        block: "video",
        shape: "Motion walkthrough, demo recording, or external clip",
        useWhen: "Embed a local ./assets/videos/ MP4 or an https:// YouTube, Vimeo, or Loom URL.",
        notFor: "Static before/after frames (use image-grid).",
        guideComponent: "rich-text",
      },
      {
        block: "app-embed",
        shape: "Live interactive app view inside the page",
        useWhen: "Mount a declared codebase app by ID with a title and a local fallback poster image.",
        notFor: "Static UI mockups (use html or image).",
        guideComponent: "rich-text",
      },
    ],
  },
  {
    id: "text_and_narrative",
    title: "Text and Narrative",
    summary: "Keep plain orientation prose, short fact lists, and reader procedures in rich-text blocks.",
    entries: [
      {
        block: "paragraph",
        shape: "Short orientation lead or plain prose",
        useWhen: "Open a page in 2 to 4 sentences or orient a reader before a typed block.",
        notFor: "3 or more stacked prose blocks or repeated structured fields.",
        guideComponent: "rich-text",
      },
      {
        block: "heading",
        shape: "Ordered section boundaries (H2, H3)",
        useWhen: "Break a page into scannable screens in Title Case without skipping levels or repeating the page title.",
        guideComponent: "rich-text",
      },
      {
        block: "list-item",
        shape: "Short fact bullets, numbered reader steps, or task checklists",
        useWhen: "List up to 5 related facts, number sequential human steps, or track open/done checklist tasks.",
        notFor: "Multi-column comparisons (use structured-table) or system execution traces (use process-outline).",
        guideComponent: "rich-text",
      },
      {
        block: "callout",
        shape: "One high-signal takeaway, warning, or constraint",
        useWhen: "Highlight one critical fact in 1 or 2 sentences that must stand out from normal prose.",
        guideComponent: "rich-text",
      },
      {
        block: "divider",
        shape: "Major horizontal break between unrelated sections",
        useWhen: "Separate distinct page zones sparingly when headings alone are not enough.",
        guideComponent: "rich-text",
      },
    ],
  },
];

export const ALL_BLOCK_CHOICE_ENTRIES: readonly BlockChoiceEntry[] = BLOCK_CHOICE_GROUPS.flatMap((g) => g.entries);

export const ALL_BLOCK_CHOICE_TYPES: readonly string[] = ALL_BLOCK_CHOICE_ENTRIES.map((e) => e.block);

/**
 * Concise bullet and sub-bullet routing map for Layer 1 XML (`docs_begin`) and `components` guidance.
 * Shows every block type grouped by category so an agent scans capabilities fast and pulls deeper
 * specifics on demand via micro-cards or `docs_guidance(component)`.
 */
export function renderBlockChoiceBullets(indent = ""): string {
  const lines: string[] = [];
  for (const group of BLOCK_CHOICE_GROUPS) {
    lines.push(`${indent}- **${group.title}** (${group.summary})`);
    for (const entry of group.entries) {
      const boundary = entry.notFor ? ` Not for ${entry.notFor.charAt(0).toLowerCase()}${entry.notFor.slice(1)}` : "";
      lines.push(`${indent}  - \`${entry.block}\` for ${entry.shape.toLowerCase()}. ${entry.useWhen}${boundary}`);
    }
  }
  return lines.join("\n");
}

/**
 * Compact Markdown lookup table mapping each non-narrative content shape to its closed typed block.
 */
export function renderBlockChoiceTable(): string {
  const rows = BLOCK_CHOICE_GROUPS.filter((g) => g.id !== "text_and_narrative").flatMap((g) =>
    g.entries.map((e) => `| ${e.shape} | \`${e.block}\` | ${e.notFor ?? "Plain prose or short fact lists"} |`),
  );
  return [
    "| Shape in the section | Typed block | When to pick another block |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/**
 * XML `<block_selection>` body for Layer 1 `docs_begin` guidance, generated directly from `BLOCK_CHOICE_GROUPS`.
 */
export function renderBlockSelectionXml(): string {
  const lines: string[] = [`  <block_selection>`];
  for (const group of BLOCK_CHOICE_GROUPS) {
    lines.push(`    <${group.id} title="${group.title}">`);
    for (const entry of group.entries) {
      const notForClause = entry.notFor ? ` Avoid for ${entry.notFor.charAt(0).toLowerCase()}${entry.notFor.slice(1)}` : "";
      lines.push(`      - Use ${entry.block} for ${entry.shape.toLowerCase()}. ${entry.useWhen}${notForClause}`);
    }
    lines.push(`    </${group.id}>`);
  }
  lines.push(`    <dynamic_cards>`);
  lines.push(`      - First use of a block (via docs_insert, docs_component_create, or docs_component_read) pushes that block's full XML card automatically once per task.`);
  lines.push(`      - Call docs_guidance with component set to the block name anytime you want its deep corpus chapter.`);
  lines.push(`    </dynamic_cards>`);
  lines.push(`  </block_selection>`);
  return lines.join("\n");
}
