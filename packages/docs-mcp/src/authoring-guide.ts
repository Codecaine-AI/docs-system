/**
 * Single source of truth for agent-facing XML guidance cards and gated rule statements.
 *
 * Layer 1 (`renderCoreAuthoringGuideXml`): pushed inline by `docs_begin` on every edit task.
 * Layer 2 (`COMPONENT_MICRO_CARDS`): rich XML working cards for every Docs System block type,
 * pushed once per task on first touch (or inline on a direct sequence refusal).
 *
 * The guide and every card follow their own voice rules: zero em dashes, zero semicolons,
 * and no label-colon bullet openers. Enforced by cp4-text-and-guidance.test.ts.
 */

export type GuidanceCardTarget =
  | "core"
  | "sequence"
  | "canvas"
  | "html"
  | "structured-table"
  | "code"
  | "state-shape"
  | "interaction-surface"
  | "file-tree"
  | "file-explorer"
  | "process-outline"
  | "stack"
  | "call-stack"
  | "component-tree"
  | "pseudocode";

export interface AuthoringRuleSpec {
  id: string;
  card: GuidanceCardTarget;
  section: "voice" | "page_shape" | "component";
  engine: "code" | "judge";
  mode: "gate" | "advise";
  /** Concise STE rule emitted directly into the XML guide so prompt and lint never drift. */
  promptRule: string;
}

/**
 * Complete registry of gated and advisory rules across docs-style, docs-model, and judgmentRules.
 * Every gated rule in STYLE_RULE_POLICY, GATED_CP4_RULE_IDS, and judgmentRules must appear here.
 */
export const CORE_RULE_REGISTRY: readonly AuthoringRuleSpec[] = [
  // Voice (STE profile + core writing rules)
  {
    id: "ste.sentence-length",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Write one idea per sentence with at most 20 words for instructions and 25 words for descriptions.",
  },
  {
    id: "ste.paragraph-length",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Keep paragraphs short with at most 4 sentences and one topic per paragraph.",
  },
  {
    id: "writing.semicolon",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Never use semicolons in prose. Split into two sentences or use a comma.",
  },
  {
    id: "writing.no-em-dash",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Never use an em dash anywhere in prose. Use a period or a comma.",
  },
  {
    id: "ste.dash-gloss",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Avoid parenthetical dash glosses. State the explanation in its own short sentence.",
  },
  {
    id: "writing.literal-backticks",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Format inline code through docs_write_text markdown or a delta span with { code: true }. Literal backticks in raw delta text are refused.",
  },
  {
    id: "writing.mixed-literal-marks",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Use one consistent mark style for literal values and code names across a block.",
  },
  {
    id: "ste.filler",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Cut filler and hedges such as \"simply\", \"just\", \"easily\", \"basically\", and \"in order to\".",
  },
  {
    id: "ste.replacement",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "advise",
    promptRule: "Prefer plain everyday words over jargon (for example, \"use\" instead of \"utilize\" and \"help\" instead of \"facilitate\"). Advisory vocabulary suggestions appear in docs_check.",
  },
  {
    id: "ste.modal-verbs",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "advise",
    promptRule: "Use \"must\" for requirements and \"can\" for capability, and avoid \"should\" or \"may\".",
  },
  {
    id: "ste.one-name",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "advise",
    promptRule: "Give each concept one consistent name across the page and define new terms on first use.",
  },
  {
    id: "judge.passive-necessary",
    card: "core",
    section: "voice",
    engine: "judge",
    mode: "advise",
    promptRule: "Use active voice and name the actor (\"The store checks the hash\", not \"The hash is checked\").",
  },

  // Page shape, headings, lists, and density
  {
    id: "structure.opening-paragraph",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Open every page with plain prose stating what the page covers, and never repeat the page title as an opening H1.",
  },
  {
    id: "structure.opening-length",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep the opening paragraph short (1 to 4 sentences).",
  },
  {
    id: "structure.heading-title-case",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Write headings in Title Case.",
  },
  {
    id: "structure.heading-order",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep heading levels in order (H2 then H3, never skip a level).",
  },
  {
    id: "page.wall-of-text",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Never stack 3 or more prose paragraphs in a row without a heading, list, table, or diagram.",
  },
  {
    id: "page.section-prose",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep section prose concise (max 250 prose words per section) and move structured detail into typed blocks.",
  },
  {
    id: "page.total-prose",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "advise",
    promptRule: "Keep whole-page prose under 900 words by splitting large pages or using structured blocks.",
  },
  {
    id: "structure.list-length",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Cap lists at about 5 items (lists over 6 items fail the gate).",
  },
  {
    id: "structure.deep-list",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep list nesting to at most 3 levels deep.",
  },
  {
    id: "structure.list-item-sentences",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Write at most 2 sentences per list item.",
  },
  {
    id: "structure.label-colon-opener",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Do not open bullets or paragraphs with a short \"Label: text\" prefix. Write a complete sentence or use bold-label parent bullets with sub-bullets.",
  },
  {
    id: "structure.split-ordered-list",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep numbered steps in one unbroken list by nesting code blocks or callouts under the step they belong to.",
  },
  {
    id: "structure.split-bullet-list",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep parallel bullets in one unbroken list instead of splitting them with stray blocks.",
  },
  {
    id: "structure.sequence-bullets",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Use a numbered list (not bullets) for ordered steps or sequences.",
  },
  {
    id: "structure.callout-focus",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep each callout focused on one fact in 1 or 2 sentences, titled only when the title adds a fact.",
  },
  {
    id: "structure.image-alt",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Provide meaningful alt text on every image block.",
  },
  {
    id: "bundle-relative-src",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Prefix every bundle asset src (canvas, sequence, image, video, app-embed poster) with ./assets/...",
  },
  {
    id: "judgment.packed-bullet",
    card: "core",
    section: "page_shape",
    engine: "judge",
    mode: "gate",
    promptRule: "Put one idea in each bullet. Never pack multiple unrelated facts into a single list item.",
  },
  {
    id: "judgment.flat-hierarchy",
    card: "core",
    section: "page_shape",
    engine: "judge",
    mode: "gate",
    promptRule: "Group flat lists of claim-plus-detail bullets under bold-label parent bullets with concise sub-bullets.",
  },
  {
    id: "judgment.callout-message",
    card: "core",
    section: "page_shape",
    engine: "judge",
    mode: "gate",
    promptRule: "Ensure every callout states one clear takeaway that stands out from normal body prose.",
  },
  {
    id: "judgment.join-test",
    card: "core",
    section: "page_shape",
    engine: "judge",
    mode: "advise",
    promptRule: "Ensure the lead sentence plus its bullets read cleanly together as coherent prose.",
  },

  // Component-specific gated rules (also documented in each component XML card)
  {
    id: "code.language",
    card: "code",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Set language on every code block.",
  },
  {
    id: "code.annotation-range",
    card: "code",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Keep every code annotation range within the block's line count.",
  },
  {
    id: "pseudocode.code-syntax",
    card: "pseudocode",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Write pseudocode steps in plain words, never source-language punctuation.",
  },
  {
    id: "process-outline.phase-title-case",
    card: "process-outline",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Use Title Case for Process Outline root and phase labels.",
  },
  {
    id: "interaction-surface.returns-prose",
    card: "interaction-surface",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Keep Interaction Surface returns to a type name or primitive, never prose conditions.",
  },
  {
    id: "interaction-surface.example-missing",
    card: "interaction-surface",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Give every Interaction Surface operation a concrete exampleCall.",
  },
  {
    id: "interaction-surface.field-shape",
    card: "interaction-surface",
    section: "component",
    engine: "code",
    mode: "gate",
    promptRule: "Name each Interaction Surface param and return field by its real key and nest fields only under objects.",
  },
];

/** IDs of cp4 rules (docs-style STE + page-density) that gate directly inside runWriteGate. */
export const GATED_CP4_RULE_IDS = new Set<string>(
  CORE_RULE_REGISTRY.filter(
    (r) => r.mode === "gate" && (r.id.startsWith("ste.") || r.id.startsWith("page.")),
  ).map((r) => r.id),
);

/** Duplicate docs-model rules superseded by docs-style STE rules (one owner per rule). */
export const SUPERSEDED_MODEL_RULES = new Set<string>([
  "writing.sentence-length",
  "writing.dense-paragraph",
  "writing.filler",
]);

/**
 * Generates the Layer 1 XML `<docs_authoring_guide>` pushed inline by `docs_begin`.
 * Every gated rule in `CORE_RULE_REGISTRY` is emitted directly from the registry.
 */
export function renderCoreAuthoringGuideXml(): string {
  const voiceRules = CORE_RULE_REGISTRY.filter((r) => r.card === "core" && r.section === "voice");
  const shapeRules = CORE_RULE_REGISTRY.filter((r) => r.card === "core" && r.section === "page_shape");

  return [
    `<docs_authoring_guide>`,
    `  <how_it_works>`,
    `    <task_lifecycle>`,
    `      - Pass task_id and the latest page hash (expected_hash) on every write. Read the target page and relevant neighbors first with docs_read.`,
    `      - Write a whole page or multi-block edit in one docs_apply_ops batch when possible to keep stable block IDs and avoid extra turns.`,
    `      - On a revision conflict (409), read the current page with docs_read and reconcile before retrying.`,
    `      - Keep read-only queries (docs_tree, docs_search, docs_read) free of docs_begin, and never edit doc.json or sidecars directly on disk.`,
    `      - Run docs_check with task_id on every changed page before reporting completion.`,
    `    </task_lifecycle>`,
    `    <tree_and_requests>`,
    `      - Change a page title via docs_set_title instead of putting an opening H1 heading in the body.`,
    `      - Preview moves (docs_move), deletes (docs_delete), restores (docs_management_restore), and title changes first, then apply with preview:false and expected_tree_hash.`,
    `      - Before deleting a page that owns a shared asset, move the asset first with docs_move.`,
    `      - When working through review requests, read them with docs_annotations, update the page, then resolve each request via docs_annotation_write.`,
    `    </tree_and_requests>`,
    `  </how_it_works>`,
    ``,
    `  <voice standard="Simplified Technical English (ASD-STE100)" scope="listed-rules">`,
    `    <truthfulness>`,
    `      - Match the source by reading the real function body before stating what code returns, skips, or refuses. Never invent paths, flags, or behaviors.`,
    `      - State exact conditions, limits, and refusal outcomes instead of vague hedges or internal helper names.`,
    `      - Use real numbers, real paths, and real code names.`,
    `      - Omit preamble, recap, closing remarks, and conversation artifacts ("as requested", "here is").`,
    `    </truthfulness>`,
    `    <ste_rules>`,
    `      - Follow our Simplified Technical English (ASD-STE100) profile by applying the rules below.`,
    ...voiceRules.map((r) => `      - ${r.promptRule}`),
    `      - Write instructions as direct imperative commands in present tense.`,
    `      - Put the condition or warning first ("If the hash is stale, read the page again.").`,
    `      - Keep modifiers next to the words they change ("fails only on growth", not "only fails on growth").`,
    `    </ste_rules>`,
    `  </voice>`,
    ``,
    `  <page_shape>`,
    `    <visuals_first>`,
    `      - Explain how the system works first. Weave rationale into the relevant sections instead of opening a doc with a "Documented Decisions" log.`,
    `      - Lead with a diagram, table, or typed block before prose whenever the subject has structure, flow, or comparison.`,
    `      - Do not duplicate a table, state shape, or diagram in prose above or below it. Use one lead sentence to orient the reader.`,
    `      - When 2 or more images show the same thing across stages, angles, or before and after, put them side by side in one image-grid instead of stacking image blocks.`,
    `    </visuals_first>`,
    `    <skim_path>`,
    ...shapeRules.map((r) => `      - ${r.promptRule}`),
    `      - Lead every bullet list with a sentence stating the claim each bullet supports (avoid hollow leads like "These rules apply:").`,
    `      - Use a checklist (list-item with checked boolean) only for open and done work items, never for plain facts.`,
    `    </skim_path>`,
    `  </page_shape>`,
    ``,
    `  <block_selection>`,
    `    <visual_and_diagrams>`,
    `      - Use sequence for a bounded interaction over time (calls, returns, waits, retries, and failures between participants).`,
    `      - Use canvas for system architecture, ownership boundaries, spatial layout, dependencies, or free-form graphs.`,
    `      - Use stack for vertical layering and the exact rule enforced at each boundary line between layers.`,
    `      - Use html for a self-contained HTML and CSS UI mockup, wireframe, annotated layout, or interactive diagram.`,
    `      - Use image, image-grid, video, or app-embed for visual evidence, side-by-side comparisons, or live app views.`,
    `    </visual_and_diagrams>`,
    `    <structured_engineering>`,
    `      - Use state-shape for persisted or in-memory state schemas, nested typed fields, optionality, and a real JSON example.`,
    `      - Use interaction-surface for actions, queries, and events on a state or system with parameters, return shapes, and example calls.`,
    `      - Use structured-table for a side-by-side comparison, index, or matrix sharing the same columns across rows.`,
    `      - Use process-outline for an expected execution workflow with nested Title Case phases and actor-action substeps.`,
    `      - Use code for verbatim annotated source listings as implementation evidence.`,
    `      - Use pseudocode for an algorithm or logic diff in plain words without source-language syntax noise.`,
    `      - Use call-stack for an exact function-to-function call path with file and line numbers plus branch or change markers.`,
    `      - Use component-tree for a React or UI render hierarchy showing which component renders which.`,
    `      - Use file-tree for a directory layout explaining what each folder or file owns.`,
    `      - Use file-explorer for a changed-files sidebar view with +, -, ~, and > diff gutter markers.`,
    `    </structured_engineering>`,
    `    <dynamic_cards>`,
    `      - First use of a block (via docs_insert, docs_component_create, or docs_component_read) pushes that block's full XML card automatically once per task.`,
    `      - Call docs_guidance with component set to the block name anytime you want its deep corpus chapter.`,
    `    </dynamic_cards>`,
    `  </block_selection>`,
    ``,
    `  <feedback>`,
    `    - Every page-mutating tool returns AgentMutationEnvelope with ok, hash, optional issues, and continuation tokens.`,
    `    - When ok is true, the write saved cleanly with no blocking issues.`,
    `    - When ok is false without isError, the edit saved with blocking issues that you must fix before reporting done.`,
    `    - When isError is true, the call was refused (stale hash, bad arguments, or path escape) and nothing saved.`,
    `    - Visual blocks (canvas, sequence, html) and overflowing tables return an inline PNG image item right after "block: <id>". Inspect it before moving on.`,
    `    - Call docs_check to inspect both blocking issues and non-blocking advisory items.`,
    `  </feedback>`,
    `</docs_authoring_guide>`,
  ].join("\n");
}

/**
 * Layer 2 XML working cards for every Docs System block type.
 * Pushed automatically once per task on first touch (and inline on direct sequence refusal).
 * Written cleanly with zero em dashes and zero semicolons.
 */
export const COMPONENT_MICRO_CARDS: Readonly<Record<Exclude<GuidanceCardTarget, "core">, string>> = {
  sequence: [
    `<sequence_card>`,
    `  <when_to_use>`,
    `    - Use for a bounded interaction where participant order, calls, returns, waits, retries, or failures explain behavior.`,
    `    - Verify every call, branch, and return against real source or trace evidence.`,
    `  </when_to_use>`,
    `  <grammar version="1">`,
    `    - Write three parts in order: an optional title line, participant declarations, a blank line, then a "seq" block indented by 2 spaces (tabs are errors).`,
    `    - Put the optional title on line 1 only, for example title "Login flow".`,
    `    - Declare participants left-to-right in call order using dense numbers 1..N.`,
    `      participant 1 text=Client kind=actor`,
    `      participant 2 text=Service kind=participant`,
    `      participant 3 text=DB kind=database label="Primary DB"`,
    `      Allowed kinds are actor, participant, database, queue, service, and external. Optional fields are label and stereotype.`,
    `    - Write messages inside seq indented by 2 spaces.`,
    `      1 > 2 text="POST /save"        (sync call)`,
    `      2 --> 1 text="200 OK"          (return)`,
    `      1 ->> 2 text="emit event"      (async)`,
    `      2 > 2 text="validate hash"     (self-call)`,
    `    - Indent combined fragment bodies by 2 more spaces.`,
    `      alt "hash matches" ... else "stale hash" ... end`,
    `      opt "cache miss" ... end`,
    `      loop "each block" ... end`,
    `      par "branch A" ... and "branch B" ... end`,
    `    - Write notes as note over 1,2 text="atomic lock" or note right of 2 text="timeout 2s".`,
    `  </grammar>`,
    `  <design_rules>`,
    `    - Order columns left-to-right to minimize crossing lifelines and leftward calls.`,
    `    - Keep message labels short and concrete. Avoid long guards or compound calls joined on one arrow.`,
    `    - Create sidecars with bundle-relative src "./assets/sequences/<name>.sequence.json" and pass both expected_hash and expected_component_hash from docs_component_read.`,
    `    - Inspect the inline PNG returned on every edit. Call docs_guidance with topic "sequence-writing" for the full grammar.`,
    `  </design_rules>`,
    `</sequence_card>`,
  ].join("\n"),

  canvas: [
    `<canvas_card>`,
    `  <when_to_use>`,
    `    - Use for system connections, ownership boundaries, spatial architecture, and dependency graphs.`,
    `    - Use sequence for ordered calls and waits over time, and use stack for strict vertical layer boundaries.`,
    `  </when_to_use>`,
    `  <workflow>`,
    `    - Create the sidecar with docs_component_create using component "canvas" and bundle-relative src "./assets/canvases/<name>.canvas.json".`,
    `    - Insert the canvas block with that src, then edit via docs_canvas_* tools using both expected_hash and expected_component_hash.`,
    `    - Every docs_canvas_* edit saves the sidecar and returns an inline resvg PNG of the board.`,
    `    - Consecutive writes to the same canvas defer the Judge until you edit another block or call docs_check.`,
    `  </workflow>`,
    `  <layout_rules>`,
    `    - Never overlap boxes or cover another box's text (the covered-content lint blocks writes and docs_check).`,
    `    - Leave at least 48 to 64 px of spacing between sibling boxes and group related nodes inside sections.`,
    `    - Label every edge with the concrete data or action crossing it (such as "DocOp[]" or "PNG bytes"), never generic arrows.`,
    `    - Inspect the returned PNG after every layout change to confirm readability, alignment, and non-clipped labels.`,
    `  </layout_rules>`,
    `</canvas_card>`,
  ].join("\n"),

  html: [
    `<html_card>`,
    `  <when_to_use>`,
    `    - Use for realistic UI mockups, wireframes, layout comparisons, annotated screens, or physical sketches.`,
    `    - Use canvas for boxes-and-arrows architecture and sequence for message timelines.`,
    `  </when_to_use>`,
    `  <structure>`,
    `    - Supply props { title, html } and set allowScripts to true only when interactive JavaScript is necessary.`,
    `    - Keep everything self-contained in one HTML snippet with inline style tags and inline SVG or data URIs.`,
    `    - Scripts run in an opaque-origin sandbox with fetch and external network subresources blocked.`,
    `  </structure>`,
    `  <rules>`,
    `    - Design cleanly for dark and light surfaces using crisp borders, readable contrast, and concise labels.`,
    `    - Avoid external fonts, CDN scripts, or remote images because headless Chromium aborts all network requests.`,
    `    - Inspect the inline Chromium PNG returned after writing the html block to catch clipping or overflow.`,
    `  </rules>`,
    `</html_card>`,
  ].join("\n"),

  "structured-table": [
    `<structured_table_card>`,
    `  <when_to_use>`,
    `    - Use for a side-by-side comparison, index, or mapping where every row shares the same properties.`,
    `    - Use state-shape instead for nested typed fields or JSON schemas.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Keep column headers short and cells concise so the table fits the wide lane (1,100 px screen and 688 px print) without sideways scrolling.`,
    `    - If layout.table-fit fires, the write returns an inline Chromium PNG showing the overflow. Shorten headers, split long paths, or drop redundant columns.`,
    `    - Do not restate table rows as prose bullets above or below the table.`,
    `    - Edit rows and columns with docs_structured_table_* tools.`,
    `  </rules>`,
    `</structured_table_card>`,
  ].join("\n"),

  code: [
    `<code_card>`,
    `  <when_to_use>`,
    `    - Use verbatim, annotated source listings as evidence of the real implementation.`,
    `    - Use pseudocode for high-level algorithms without syntax noise, and use state-shape for JSON state instances.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Always set language on every code block (code.language blocks writes and docs_check).`,
    `    - Keep code lines within 118 columns so lines do not wrap awkwardly in the code panel (layout.code-line-width).`,
    `    - Mark any omitted lines verbatim with a comment line (for example, // ...).`,
    `    - Keep every annotation's startLine and endLine within the block's actual line count (code.annotation-range blocks otherwise).`,
    `    - Annotate branches that reject or transform input with why they reject it and what the caller must do.`,
    `  </rules>`,
    `</code_card>`,
  ].join("\n"),

  "state-shape": [
    `<state_shape_card>`,
    `  <when_to_use>`,
    `    - Use to define persisted or in-memory state, nested typed fields, optionality, and a real JSON example instance.`,
    `    - Place state-shape before the interaction-surface that reads or mutates it.`,
    `  </when_to_use>`,
    `  <field_rules>`,
    `    - Copy each type verbatim from the source (keep readonly, null, and undefined). Mark optional fields with required: false and omit it for required fields.`,
    `    - Give every field a description that adds a real fact its name and type do not say: format, unit, constraint, default, null meaning, or which code reads or sets it.`,
    `    - Start descriptions with the fact (such as "Wait before the next try, in milliseconds. 0 retries at once."), never "The retry delay".`,
    `    - For a named union or alias of a few values, list the allowed values in the description. Format code names and literals with inline code styling.`,
    `    - For a map keyed by dynamic IDs, list one field named in angle brackets (such as <blockId>) and populate the example with real IDs.`,
    `  </field_rules>`,
    `  <example_rules>`,
    `    - Provide a real JSON instance containing every required field, nested object, and array, with no key absent from the field tree.`,
    `    - Keep invented values short (around 30 characters) so they fit one line, and copy real literal values from source as-is.`,
    `  </example_rules>`,
    `</state_shape_card>`,
  ].join("\n"),

  "interaction-surface": [
    `<interaction_surface_card>`,
    `  <when_to_use>`,
    `    - Use to document the actions, queries, and events available on a state or system with parameters, return shapes, and example calls.`,
    `    - Pair with state-shape. Use sequence when ordering across multiple participants is the focus.`,
    `  </when_to_use>`,
    `  <operation_rules>`,
    `    - Name each operation by the exact call a caller writes, such as DraftLockStore.acquire or docPeekReducer(state, { type: "open" }).`,
    `    - Set kind accurately: "query" only if it mutates nothing, "action" if it creates, renews, deletes, or prunes anything, and "event" for listener callbacks.`,
    `    - List every signature parameter in params with its exact type, required: false when optional, and nested fields only under object types (interaction-surface.field-shape).`,
    `    - Give every operation a concrete exampleCall with literal values, no undefined variables, and every argument that fixes the result (interaction-surface.example-missing blocks).`,
    `    - Keep returns to a type name or primitive (interaction-surface.returns-prose blocks prose conditions in returns). Use returnShape for object returns plus an example matching exampleCall.`,
    `    - For discriminated unions, type the discriminant with its literals (true | false) and start branch-only field descriptions with the branch ("Only when ok is true.").`,
    `    - State every rule, limit, refusal, and side effect directly in the description instead of naming an internal helper. Share one scenario across operations that share state.`,
    `  </operation_rules>`,
    `</interaction_surface_card>`,
  ].join("\n"),

  "file-tree": [
    `<file_tree_card>`,
    `  <when_to_use>`,
    `    - Use to show where files live and what each directory or file owns.`,
    `    - Use file-explorer instead when showing a git diff or touched-files sidebar with change glyphs.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Use clean repo-relative listed paths with no leading ./, /, or double slashes (note: bundle asset src props on media and diagram blocks still require ./assets/...).`,
    `    - Add a concise ownership note on notable folders and files.`,
    `    - Use roster colors only to distinguish 2 or more meaningful groups, and state what each color means in the lead prose.`,
    `  </rules>`,
    `</file_tree_card>`,
  ].join("\n"),

  "file-explorer": [
    `<file_explorer_card>`,
    `  <when_to_use>`,
    `    - Use to show the files a change touches like an editor sidebar, with +, -, ~, or > gutter glyphs.`,
    `    - Use file-tree for a static directory layout listing.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Use valid change markers (+ added, - removed, ~ modified, > renamed with "from" set).`,
    `    - Keep listed paths repo-relative and add a short note on what changed in each file.`,
    `  </rules>`,
    `</file_explorer_card>`,
  ].join("\n"),

  "process-outline": [
    `<process_outline_card>`,
    `  <when_to_use>`,
    `    - Use for an expected execution workflow with nested phases and actor-action steps that can be compared against a trace.`,
    `    - Use call-stack for exact function-to-function code calls, and use component-tree for UI render trees.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Maintain a single connected root (process-outline.single-parent blocks disconnected roots).`,
    `    - Use short Title Case labels for the root title and phases (process-outline.phase-title-case blocks otherwise).`,
    `    - Write substeps as sentence-case actor-and-action steps.`,
    `    - Model a loop or branch as a parent step opening with its keyword (For each, While, If, When, On failure) holding every step it governs.`,
    `    - Put an early return in its own branch step, never inline before the main path. Put reasons, limits, or results in notes, never actions.`,
    `  </rules>`,
    `</process_outline_card>`,
  ].join("\n"),

  stack: [
    `<stack_card>`,
    `  <when_to_use>`,
    `    - Use to show vertical architectural layering and the exact rule enforced at each boundary line between layers.`,
    `    - Use canvas when the architecture needs free placement or arbitrary cross-edges.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Mark a node "uses" only when source code imports or calls its next sibling (a parameter type alone is not a call).`,
    `    - Add a boundary beneath the layer whose code enforces a restriction or required interface. Name the exact check, function, refused outcome, and exceptions instead of vague labels like "Lexical checks".`,
    `    - Write detail as segments separated by " · " with file path first, then exports called by the layer above (keep under 506 px so details stay on one line).`,
    `    - Set badge to one role word not already in the node name (such as pure or host), never a file path (stack.badge-repeats-name blocks).`,
    `    - Format code identifiers as inline code, and keep the layer count in prose equal to the stack nodes.`,
    `  </rules>`,
    `</stack_card>`,
  ].join("\n"),

  "call-stack": [
    `<call_stack_card>`,
    `  <when_to_use>`,
    `    - Use to show which function calls which along one concrete execution path, with exact file and line locations.`,
    `    - Use process-outline for high-level prose phases, and use component-tree for React or UI render trees.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Record real function names, file paths, and line numbers from source.`,
    `    - Mark conditional branches with kind "branch" and changed frames with change markers.`,
    `  </rules>`,
    `</call_stack_card>`,
  ].join("\n"),

  "component-tree": [
    `<component_tree_card>`,
    `  <when_to_use>`,
    `    - Use to show which UI component renders which in a render hierarchy.`,
    `    - Use call-stack for plain function calls.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Write each row as a rendered JSX element or conditional branch, and avoid bare ellipsis rows (component-tree.bare-ellipsis).`,
    `    - Add a hook row only when the page is specifically about that hook, never for useMemo or useCallback.`,
    `  </rules>`,
    `</component_tree_card>`,
  ].join("\n"),

  pseudocode: [
    `<pseudocode_card>`,
    `  <when_to_use>`,
    `    - Use to explain an algorithm or logic change clearly without source-language syntax noise.`,
    `    - Use code when the reader needs the verbatim source listing.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Write every step in plain words ("equals", "is empty", "and", "or", "add 1 to") and never use source syntax like ===, &&, ??, ?., +=, or object literals (pseudocode.code-syntax blocks writes and docs_check).`,
    `    - Start each line with a control word (if, skip, return, leave) or colored action verb (set, add, append, insert, remove, delete, replace, move, push, pop, sort, split, join, mark, record, read, write, parse, build, create, update, call, check, make).`,
    `    - Keep lines around 70 characters, preserve real function and field names plus branch order, and keep trailing // comments to a concise 40-character reason.`,
    `    - Set diff to true with +, -, and space markers when explaining a change in logic.`,
    `  </rules>`,
    `</pseudocode_card>`,
  ].join("\n"),
};

export function microCardFor(name: string): string | undefined {
  return COMPONENT_MICRO_CARDS[name as Exclude<GuidanceCardTarget, "core">];
}
