/**
 * Single source of truth mapping every Docs System content shape to its block type.
 * Used by Layer 1 docs_begin XML guidance, docs_guidance(topic: "components"),
 * and the judge.shape-in-prose check.
 *
 * One entry per DocBlock.type, always. A block that draws several kinds of
 * diagram lists them as `subtypes` on its one entry and names the field that
 * stores the choice in `subtypeField`. Canvas does this with its five diagram
 * families (`family`). A chart block takes the same slot with
 * `subtypeField: "chartType"`, so every authoring surface renders it with no
 * new code.
 */

/** One kind of diagram a block can draw, chosen by the block's `subtypeField`. */
export interface BlockChoiceSubtype {
  /** Exact subtype identifier (e.g. Canvas `family` or future Chart `chartType`). */
  readonly id: string;
  /** Short shape name a writer or reader recognizes first. */
  readonly shape: string;
  /** One concise rule stating when to choose this subtype. */
  readonly useWhen: string;
  /** Optional boundary noting which sibling block or subtype handles a nearby shape. */
  readonly notFor?: string;
  /** Optional guidance topic to read when authoring this subtype. */
  readonly guideTopic?: string;
}

export interface BlockChoiceEntry {
  /** Exact DocBlock.type name. */
  readonly block: string;
  /** Short shape name a writer or reader recognizes first. */
  readonly shape: string;
  /** One concise rule stating when to choose this block. */
  readonly useWhen: string;
  /** Optional boundary noting which sibling block handles a nearby shape. */
  readonly notFor?: string;
  /** Field name on the block or sidecar that carries the subtype (e.g. "family" for canvas, "chartType" for chart). */
  readonly subtypeField?: string;
  /** Ordered subtypes for this block. Omitted for single-shape blocks. */
  readonly subtypes?: readonly BlockChoiceSubtype[];
}

export interface BlockChoiceGroup {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly entries: readonly BlockChoiceEntry[];
}

// Keep the block map, catalog and first-use cards consistent for batch and single edits.
export const BAR_LOOKUP_RULE = "Choose the orientation that keeps category names readable. Horizontal bars with one series label every value. Supply exact counts if labels omit them.";
export const SCATTER_LOOKUP_RULE = "If readers need exact values for a scatter point, label it with both values and units.";
export const ROLE_MAP_RULE = "Show who owns each part. Use exact names when they fit. Otherwise key short roles to exact names nearby. Label arrows so readers can distinguish a request from the data it returns.";
export const NARROW_FLOW_RULE = "In narrow flows, stack one check per step in dependency order. Use the available width and add height before shrinking labels.";
export const LOOKUP_FLOW_RULE = "When a lookup determines the route, give the values in a structured-table first. Use the same labels in the canvas flow.";
export const REFERENCE_EXAMPLE_RULE = "For a common task, state any limits on where it works, then show a working example before lookup tables.";
export const NAVIGATION_RULE = "Group instructions by task. Use action headings. Define terms at first use. Give the rule before the example.";
export const CODE_NOTE_RULE = "Show a focused diff for a change. Keep runnable examples complete. Annotate the exact line or range without changing the output. Pair each request with its reply to trace a case. To compare replies as a group, keep request order and make each match clear.";
export const PREPARATION_RULE = "Separate one-time setup from the steps readers repeat.";
export const TASK_ROLE_RULE = "State any role restriction before the first affected step. Never infer exclusive access.";
export const CONFIRMATION_RULE = "Say what a confirmation proves, what remains pending and how to check the actual result.";
export const TABLE_COMPARISON_RULE = "Put choices and their shared criteria in one matrix. Mark only what the source confirms. Keep a short exception in its cell. Point from the cell to a longer exception below. If a decision spans rows, explain the comparison and next action once below.";
export const FILE_TREE_RULE = "Show paths and sibling files. Add short notes in the tree about what each file does.";
export const SETTING_VALUES_RULE = "To compare setting values, prefer code blocks headed by filename.";
export const CONFIG_EXAMPLE_RULE = "Label each configuration by when it applies. Give a complete example readers can copy as is. Apply omissions in the example itself.";
export const OUTCOME_LIST_RULE = "For a breakdown, state the total or main result first. Give each outcome a bullet. Nest its details under that bullet.";
export const CALLOUT_LIST_RULE = "Name the preventive action in a warning title. For a capacity warning, include the amount and unit. Nest one or two short bullets inside a titled callout only if they support its message. Keep other facts and longer procedures outside.";
export const OPTIONAL_PATH_RULE = "Show where an optional step branches off and where the two paths rejoin.";
export const WIRE_RULE = "Use each line style for one meaning. Explain special marks on the link or in a key before the board.";
export const RELATION_RULE = "Connect the exact fields on entity cards. Show counts at both ends, including whether zero is allowed. Prefer crow's-foot marks. Name the roles of otherwise ambiguous links.";
export const TRANSITION_RULE = "Show the trigger and any condition for each transition. For a refused event, show that the state stays the same. Never draw a route the source forbids.";
export const CHART_RULE = "Distinguish a measured zero from a missing value. Give exact values near the chart when the task requires a lookup.";
export const OPERATION_RULE = "Group operations by purpose. Distinguish reads, changes and events. Put each limit or refusal with its operation.";
export const TABLE_RULE = "Use a table for a lookup across the same fields. Put shared units in column headers. Prefer a list or dedicated block when it suffices.";

/** Better shapes for content that a writer often puts in a table, in the words of the Block Choice Map. */
export const TABLE_ALTERNATIVES: readonly string[] = [
  "A list of files or folders: use `file-tree`.",
  "Stages in order: use `process-outline`. Draw branching routes with `canvas`. Number the steps a reader follows.",
  "The fields of one record: use `state-shape`.",
  "Layouts side by side: use `html` when position or proportion explains the difference.",
];

export const BLOCK_CHOICE_GROUPS: readonly BlockChoiceGroup[] = [
  {
    id: "diagrams_and_visuals",
    title: "Diagrams and Visuals",
    summary: "Match the diagram to the relationships.",
    entries: [
      {
        block: "canvas",
        shape: "System map, flow, hierarchy, state machine, or data model on a board",
        useWhen: `Draw connections, ownership boundaries or alternate paths. Set the board family. ${WIRE_RULE}`,
        notFor: "Calls over time (sequence), vertical layers (stack) or one record with an example (state-shape).",
        subtypeField: "family",
        subtypes: [
          {
            id: "system-map",
            shape: "Deployed systems, ownership zones, and dependencies",
            useWhen: ROLE_MAP_RULE,
            notFor: "Steps in an order (use family flow).",
            guideTopic: "system-map",
          },
          {
            id: "flow",
            shape: "Ordered steps, decisions, and branches",
            useWhen: `Show paths that split, rejoin or loop. ${OPTIONAL_PATH_RULE} Label each exit with its condition and any exact flag value it sets. Say which fallback wins. Show the retry target, limit and stop condition at the loop. ${NARROW_FLOW_RULE}`,
            notFor: "Calls and returns between participants over time (use sequence).",
            guideTopic: "flow",
          },
          {
            id: "hierarchy",
            shape: "Single-parent tree, org chart, or containment",
            useWhen: "Show one root and exactly one parent for each other node.",
            notFor: "A node with two parents or a cross-link (use family system-map), or a folder layout (use file-tree).",
            guideTopic: "hierarchy",
          },
          {
            id: "state-machine",
            shape: "States, transitions, guards, and self-loops",
            useWhen: `Trace one thing through its states. ${TRANSITION_RULE}`,
            notFor: "Steps that different actors do (use family flow).",
            guideTopic: "state-machine",
          },
          {
            id: "data-model",
            shape: "Two or more related records with fields and cardinality",
            useWhen: RELATION_RULE,
            notFor: "One record with its fields and an example (use state-shape).",
            guideTopic: "data-model",
          },
        ],
      },
      {
        block: "sequence",
        shape: "Time-ordered calls, returns, waits, retries, and branches",
        useWhen: "Trace calls and replies across participants. Put waits, retries and failures where they occur.",
        notFor: "Static architecture (use canvas) or single-process function traces (use call-stack).",
      },
      {
        block: "chart",
        shape: "Numbers drawn as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart",
        useWhen: `Set chartType to show one takeaway in numbers or dates. ${CHART_RULE}`,
        notFor: "Lookup alone (use structured-table) or boxes and wires (use canvas).",
        subtypeField: "chartType",
        subtypes: [
          {
            id: "bar",
            shape: "One value per category",
            useWhen: `Compare up to 8 categories in 1 or 2 series. ${BAR_LOOKUP_RULE}`,
            notFor: "A trend over time (use chartType line).",
            guideTopic: "chart-bar",
          },
          {
            id: "line",
            shape: "A trend over an ordered x axis",
            useWhen: "Show how 1 to 5 series change over 4 to 12 ordered x values, such as weeks or versions.",
            notFor: "Unordered categories (use chartType bar).",
            guideTopic: "chart-line",
          },
          {
            id: "scatter",
            shape: "How two continuous values relate",
            useWhen: `Plot 5 to 30 items by two measures. Label at most 3. ${SCATTER_LOOKUP_RULE}`,
            notFor: "Fewer than 5 points (use a short list or a structured-table for shared fields).",
            guideTopic: "chart-scatter",
          },
          {
            id: "heatmap",
            shape: "The standout cell in a grid",
            useWhen: "Show one value per row and column pair in a 3 to 7 by 3 to 8 grid.",
            notFor: "A diverging scale on unsigned data.",
            guideTopic: "chart-heatmap",
          },
          {
            id: "timeline",
            shape: "Releases, milestones and incidents on dates",
            useWhen: "Place up to 15 dated events on one time axis.",
            notFor: "Tasks with a start and an end (use chartType gantt).",
            guideTopic: "chart-timeline",
          },
          {
            id: "gantt",
            shape: "Tasks with start and end dates, grouped by phase",
            useWhen: "Show up to 12 tasks as bars between their start and end dates.",
            notFor: "Dependency arrows and critical paths (use canvas family flow).",
            guideTopic: "chart-gantt",
          },
          {
            id: "quadrant",
            shape: "Two-axis priority, such as effort against value",
            useWhen: "Sort up to 12 items into four quadrants by two 0 to 1 scores.",
            notFor: "Exact values (use chartType scatter).",
            guideTopic: "chart-quadrant",
          },
        ],
      },
      {
        block: "stack",
        shape: "Vertical architectural layers and boundary rules",
        useWhen: "Show strict top-to-bottom layers, uses arrows, and the exact rule enforced at each boundary line.",
        notFor: "Free placement or cross-cutting graphs (use canvas).",
      },
      {
        block: "html",
        shape: "UI mockup, wireframe, physical layout, or interactive model",
        useWhen: "Use self-contained HTML and CSS when a standard block would lose meaningful position, proportion or visible changes inside an object.",
        notFor: "Tables, trees, or standard diagrams that already have a typed block.",
      },
    ],
  },
  {
    id: "structured_reference",
    title: "Structured Reference and Comparison",
    summary: "Use typed blocks for records and APIs.",
    entries: [
      {
        block: "state-shape",
        shape: "Persisted or in-memory data schema and example",
        useWhen: "Show typed fields, nesting and an example. Distinguish omitted fields from null. Keep key defaults visible without expanding descriptions.",
        notFor: "Two or more related records with cardinality (use canvas with family data-model) or operations acting on state (use interaction-surface).",
      },
      {
        block: "interaction-surface",
        shape: "Actions, queries, commands, or events on a system",
        useWhen: `Show typed calls and results. ${OPERATION_RULE}`,
        notFor: "Static data schemas (use state-shape) or plain comparison matrices (use structured-table).",
      },
      {
        block: "structured-table",
        shape: "Comparison across shared fields",
        useWhen: `${TABLE_RULE} ${TABLE_COMPARISON_RULE} ${LOOKUP_FLOW_RULE} Keep each cell short.`,
        notFor: "Files (file-tree), steps (process-outline), one record (state-shape), or position and scale (html).",
      },
    ],
  },
  {
    id: "code_flows_and_trees",
    title: "Code, Flows, and Trees",
    summary: "Show code, paths or structure.",
    entries: [
      {
        block: "code",
        shape: "Verbatim source snippet with line annotations",
        useWhen: `Tag the language. ${SETTING_VALUES_RULE} ${CODE_NOTE_RULE} ${CONFIG_EXAMPLE_RULE} ${REFERENCE_EXAMPLE_RULE}`,
        notFor: "Condensed logic without syntax noise (use pseudocode).",
      },
      {
        block: "pseudocode",
        shape: "Algorithm or logic diff in plain words",
        useWhen: "Show branches, invariants or changes without language syntax.",
        notFor: "Verbatim source code (use code) or high-level phases (use process-outline).",
      },
      {
        block: "process-outline",
        shape: "Expected execution workflow with phases and actor-action steps",
        useWhen: "Group consecutive steps by role when work changes hands. Keep local retries and exceptions under the step they affect. Draw loops across stages and paths that rejoin with canvas instead.",
        notFor: "User-followed procedures (use numbered list-item) or exact function calls (use call-stack).",
      },
      {
        block: "workflow-tree",
        shape: "Work that forks into parallel lanes and merges back",
        useWhen: "Show what each lane depends on, what blocks a merge and which work was dropped.",
        notFor: "A straight sequence (use process-outline) or static layers (use stack).",
      },
      {
        block: "call-stack",
        shape: "Exact function-to-function call path with file:line sources",
        useWhen: "Trace concrete code calls with branch conditions, source chips, and optional diff markers.",
        notFor: "High-level prose workflows (use process-outline) or React render trees (use component-tree).",
      },
      {
        block: "component-tree",
        shape: "React or UI component render hierarchy",
        useWhen: "Use screen labels for UI structure. Use JSX and source conditions to trace rendering. Show relevant hooks on their own rows.",
        notFor: "Plain function call paths (use call-stack).",
      },
      {
        block: "file-tree",
        shape: "Static directory and file layout",
        useWhen: FILE_TREE_RULE,
        notFor: "Git diff sidebar (file-explorer).",
      },
      {
        block: "file-explorer",
        shape: "Changed-files editor sidebar with +, -, ~, > markers",
        useWhen: "Show the files a change added, modified, removed, or renamed with short change notes.",
        notFor: "Static directory layout listings (use file-tree).",
      },
    ],
  },
  {
    id: "media_and_embeds",
    title: "Media and Live Embeds",
    summary: "Show images, clips or live apps.",
    entries: [
      {
        block: "image",
        shape: "One standalone illustration, photo, or screenshot",
        useWhen: "Embed one uploaded ./assets/images/ file with factual alt text describing what it shows.",
        notFor: "2 or more related comparison images (use image-grid).",
      },
      {
        block: "image-grid",
        shape: "Two or more related images side by side",
        useWhen: "Compare stages, angles or changes. Give each panel a heading or caption.",
        notFor: "One standalone illustration (use image).",
      },
      {
        block: "video",
        shape: "Motion walkthrough, demo recording, or external clip",
        useWhen: "Embed a local ./assets/videos/ MP4 or an https:// YouTube, Vimeo, or Loom URL.",
        notFor: "Static before/after frames (use image-grid).",
      },
      {
        block: "app-embed",
        shape: "Live interactive app view inside the page",
        useWhen: "Mount a declared app by ID. State what to try and what to expect even if the app cannot load.",
        notFor: "Static UI mockups (use html or image).",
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
        useWhen: "Open a page in 1 to 4 sentences or orient a reader before a typed block.",
        notFor: "3 or more stacked prose blocks or repeated structured fields.",
      },
      {
        block: "heading",
        shape: "Ordered section boundaries (H2, H3)",
        useWhen: `Use Title Case. Do not skip levels or repeat the page title. ${NAVIGATION_RULE} ${PREPARATION_RULE}`,
      },
      {
        block: "list-item",
        shape: "Facts, steps or tasks",
        useWhen: `List up to 5 related facts, number sequential human steps, or track open/done checklist tasks. Use direct commands. Give the exact control label before its effect. Nest checks and recovery under their step. ${OUTCOME_LIST_RULE} ${TASK_ROLE_RULE}`,
        notFor: "Comparisons (structured-table) or traces (process-outline).",
      },
      {
        block: "callout",
        shape: "One high-signal takeaway, warning, or constraint",
        useWhen: `Highlight one message in 1 or 2 sentences. ${CALLOUT_LIST_RULE}`,
      },
      {
        block: "divider",
        shape: "Major horizontal break between unrelated sections",
        useWhen: "Separate sections only if headings do not suffice.",
      },
    ],
  },
];

export const ALL_BLOCK_CHOICE_ENTRIES: readonly BlockChoiceEntry[] = BLOCK_CHOICE_GROUPS.flatMap((g) => g.entries);

export const NON_NARRATIVE_BLOCK_CHOICE_ENTRIES: readonly BlockChoiceEntry[] = BLOCK_CHOICE_GROUPS.filter(
  (g) => g.id !== "text_and_narrative",
).flatMap((g) => g.entries);

export const ALL_BLOCK_CHOICE_TYPES: readonly string[] = ALL_BLOCK_CHOICE_ENTRIES.map((e) => e.block);

/** Comma-separated list of all non-narrative typed blocks for judge.shape-in-prose and prompt rules. */
export function formatTypedBlockList(): string {
  return NON_NARRATIVE_BLOCK_CHOICE_ENTRIES.map((e) => e.block).join(", ");
}

/** Compact "block for shape" list derived directly from BLOCK_CHOICE_GROUPS so judge.shape-in-prose never drifts. */
export function formatShapeInProseCatalog(): string {
  return NON_NARRATIVE_BLOCK_CHOICE_ENTRIES.map((e) => `${e.block} for ${e.shape.toLowerCase()}`).join(", ");
}

/** `text` with its first letter in lower case, for a clause that continues a sentence. */
const lowerFirst = (text: string): string => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** `text` safe inside a double-quoted XML attribute or as XML text. */
const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Concise bullet and sub-bullet routing map for Layer 1 XML (`docs_begin`) and `components` guidance.
 * Shows every block type grouped by category so an agent scans capabilities fast and pulls deeper
 * specifics on demand via micro-cards or `docs_guidance(component)`. A block with subtypes gets one
 * sub-bullet per subtype, led by the field and value that selects it.
 */
export function renderBlockChoiceBullets(indent = "", groups: readonly BlockChoiceGroup[] = BLOCK_CHOICE_GROUPS): string {
  const lines: string[] = [];
  for (const group of groups) {
    lines.push(`${indent}- **${group.title}** (${group.summary})`);
    for (const entry of group.entries) {
      const boundary = entry.notFor ? ` Not for ${lowerFirst(entry.notFor)}` : "";
      lines.push(`${indent}  - \`${entry.block}\` for ${entry.shape.toLowerCase()}. ${entry.useWhen}${boundary}`);
      for (const subtype of entry.subtypes ?? []) {
        const subtypeBoundary = subtype.notFor ? ` Not for ${lowerFirst(subtype.notFor)}` : "";
        lines.push(
          `${indent}    - \`${entry.subtypeField}: "${subtype.id}"\` for ${subtype.shape.toLowerCase()}. ${subtype.useWhen}${subtypeBoundary}`,
        );
      }
    }
  }
  return lines.join("\n");
}

/**
 * Compact Markdown lookup table mapping each non-narrative content shape to its closed typed block.
 * A block with subtypes adds one row per subtype, so a shape such as a data model finds its block
 * and the field value in one lookup.
 */
export function renderBlockChoiceTable(groups: readonly BlockChoiceGroup[] = BLOCK_CHOICE_GROUPS): string {
  const rows = groups.filter((g) => g.id !== "text_and_narrative").flatMap((g) =>
    g.entries.flatMap((e) => [
      `| ${e.shape} | \`${e.block}\` | ${e.notFor ?? "Plain prose or short fact lists"} |`,
      ...(e.subtypes ?? []).map(
        (subtype) =>
          `| ${subtype.shape} | \`${e.block}\` with \`${e.subtypeField}: "${subtype.id}"\` | ${subtype.notFor ?? e.notFor ?? "Plain prose or short fact lists"} |`,
      ),
    ]),
  );
  return [
    "| Shape in the section | Typed block | When to pick another block |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/**
 * The Layer 1 lines of one block that has subtypes: a `<block>` element holding the block's own rule and one
 * `<subtype>` per choice. `field` names where the choice is stored, and `guide` names the subtype's guide topic.
 */
function renderSubtypedBlockXml(entry: BlockChoiceEntry, indent: string): string[] {
  const lines = [
    `${indent}<block type="${escapeXml(entry.block)}" shape="${escapeXml(entry.shape)}">`,
    `${indent}  <use_when>${escapeXml(entry.useWhen)}</use_when>`,
  ];
  if (entry.notFor) lines.push(`${indent}  <not_for>${escapeXml(entry.notFor)}</not_for>`);
  lines.push(`${indent}  <subtypes field="${escapeXml(entry.subtypeField ?? "")}">`);
  for (const subtype of entry.subtypes ?? []) {
    const guide = subtype.guideTopic ? ` guide="${escapeXml(subtype.guideTopic)}"` : "";
    const boundary = subtype.notFor ? ` Avoid for ${lowerFirst(subtype.notFor)}` : "";
    lines.push(
      `${indent}    <subtype id="${escapeXml(subtype.id)}" shape="${escapeXml(subtype.shape)}"${guide}>${escapeXml(`${subtype.useWhen}${boundary}`)}</subtype>`,
    );
  }
  lines.push(`${indent}  </subtypes>`, `${indent}</block>`);
  return lines;
}

/**
 * XML `<block_selection>` body for Layer 1 `docs_begin` guidance, generated directly from `BLOCK_CHOICE_GROUPS`.
 * A single-shape block is one line. A block with subtypes is a `<block>` element with a `<subtypes>` list.
 * Every renderer here reads only the entry fields, so a new block with subtypes needs an entry and no renderer change.
 */
export function renderBlockSelectionXml(groups: readonly BlockChoiceGroup[] = BLOCK_CHOICE_GROUPS): string {
  const lines: string[] = [`  <block_selection>`];
  for (const group of groups) {
    lines.push(`    <${group.id} title="${group.title}">`);
    for (const entry of group.entries) {
      if (entry.subtypes?.length) {
        lines.push(...renderSubtypedBlockXml(entry, "      "));
        continue;
      }
      const notForClause = entry.notFor ? ` Avoid for ${lowerFirst(entry.notFor)}` : "";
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
