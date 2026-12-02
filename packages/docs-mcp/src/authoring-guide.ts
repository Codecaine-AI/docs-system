/**
 * Single source of truth for agent-facing XML guidance cards and gated rule statements.
 *
 * Layer 1 (`renderCoreAuthoringGuideXml`): pushed inline by `docs_begin` on every edit task.
 * Layer 2 (`COMPONENT_MICRO_CARDS`): rich XML working cards for every Docs System block type,
 * pushed once per task on first touch (or inline on a direct sequence refusal).
 *
 * No artificial byte limits: each card carries every rule, nuance, and example an agent needs
 * to author cleanly on the first try, while keeping full human essays pull-only in `docs_guidance`.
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
 * Core text & page rules enforced by the gate (docs-style + docs-model page density + judge).
 * One owner per rule: `ste.sentence-length`, `ste.paragraph-length`, and `ste.filler` supersede
 * the duplicate `writing.*` checks in docs-model.
 */
export const CORE_RULE_REGISTRY: readonly AuthoringRuleSpec[] = [
  // Voice (STE profile)
  {
    id: "ste.sentence-length",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "One idea per sentence: max 20 words for instructions, max 25 words for descriptions.",
  },
  {
    id: "ste.paragraph-length",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Keep paragraphs short: max 4 sentences, one topic per paragraph.",
  },
  {
    id: "writing.semicolon",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "No semicolons in prose. Split into two sentences or use a comma.",
  },
  {
    id: "ste.dash-gloss",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "No em-dash (—) or parenthetical dash glosses. Use periods or commas.",
  },
  {
    id: "ste.replacement",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Use plain everyday words instead of banned jargon (e.g., \"use\" not \"utilize\", \"deploy\" or \"merge\" not \"ship\", \"help\" not \"facilitate\").",
  },
  {
    id: "ste.filler",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Cut filler and hedges (\"simply\", \"just\", \"easily\", \"basically\", \"in order to\", \"it is important to note\").",
  },
  {
    id: "ste.modal-verbs",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "advise",
    promptRule: "Use \"must\" for requirements and \"can\" for capability; avoid \"should\" or \"may\".",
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

  // Page shape & density
  {
    id: "structure.opening-paragraph",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Open every page with one plain sentence stating what it covers (never repeat the page title as an opening H1).",
  },
  {
    id: "page.wall-of-text",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "No walls of text: never stack 3+ prose paragraphs in a row without a heading, list, table, or diagram.",
  },
  {
    id: "page.section-prose",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "gate",
    promptRule: "Keep section prose concise (max 250 prose words per section); move structured detail into typed blocks.",
  },
  {
    id: "page.total-prose",
    card: "core",
    section: "page_shape",
    engine: "code",
    mode: "advise",
    promptRule: "Keep whole-page prose under 900 words; split large pages or use structured blocks.",
  },
  {
    id: "judge.packed-bullet",
    card: "core",
    section: "page_shape",
    engine: "judge",
    mode: "advise",
    promptRule: "One idea per bullet: never pack multiple unrelated facts into a single list item.",
  },
];

/** IDs of rules that gate on writes in cp4 (in addition to existing STYLE_RULE_POLICY). */
export const GATED_CP4_RULE_IDS = new Set<string>(
  CORE_RULE_REGISTRY.filter((r) => r.mode === "gate").map((r) => r.id),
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
    `      - Write a whole page or multi-block edit in one docs_apply_ops batch when possible to preserve stable block IDs and avoid extra turns.`,
    `      - On a revision conflict (409), read the current page with docs_read and reconcile before retrying.`,
    `      - Keep read-only queries (docs_tree, docs_search, docs_read) free of docs_begin; never edit doc.json or sidecars directly on disk.`,
    `      - Run docs_check with task_id on every changed page before reporting completion.`,
    `    </task_lifecycle>`,
    `    <tree_and_requests>`,
    `      - Page titles live in document metadata (change via docs_set_title), never as an opening H1 heading.`,
    `      - Moves (docs_move), deletes (docs_delete), restores (docs_management_restore), and title changes preview first, then apply with preview:false and expected_tree_hash.`,
    `      - Before deleting a page that owns a shared asset, move the asset first with docs_move.`,
    `      - When working through review requests, read them with docs_annotations, update the page, then resolve each request via docs_annotation_write.`,
    `    </tree_and_requests>`,
    `  </how_it_works>`,
    ``,
    `  <voice standard="Simplified Technical English (ASD-STE100)" scope="listed-rules">`,
    `    <truthfulness>`,
    `      - Match the source: read the real function body before stating what code returns, skips, or refuses. Never invent paths, flags, or behaviors.`,
    `      - State exact conditions, limits, and refusal outcomes instead of vague hedges or internal helper names.`,
    `      - Use real numbers, real paths, and real names in backticks (e.g., \`checkDocsPath\`, \`"docs-mcp"\`).`,
    `      - No preamble, no recap, no closing remarks, and no conversation artifacts ("as requested", "here is").`,
    `    </truthfulness>`,
    `    <ste_rules>`,
    `      - Follow our Simplified Technical English (ASD-STE100) profile—specifically the rules below:`,
    ...voiceRules.map((r) => `      - ${r.promptRule}`),
    `      - Write instructions as direct imperative commands in present tense.`,
    `      - Put the condition or warning first ("If the hash is stale, read the page again.").`,
    `      - Keep modifiers next to the words they change ("fails only on growth", not "only fails on growth").`,
    `    </ste_rules>`,
    `  </voice>`,
    ``,
    `  <page_shape>`,
    `    <visuals_first>`,
    `      - Lead with a diagram, table, or typed block before prose whenever the subject has structure, flow, or comparison.`,
    `      - Do not duplicate a table, state shape, or diagram in prose above or below it; use one lead sentence to orient the reader.`,
    `      - When 2+ images show the same thing across stages, angles, or before/after, put them side by side in one image-grid (never stack single image blocks).`,
    `    </visuals_first>`,
    `    <skim_path>`,
    ...shapeRules.map((r) => `      - ${r.promptRule}`),
    `      - Use Title Case for headings and keep heading levels ordered (H2 -> H3, never skip levels).`,
    `      - Lead every bullet list with a sentence stating the claim each bullet supports (avoid hollow leads like "These rules apply:").`,
    `      - Use numbered lists for ordered steps; nest code blocks or callouts under the step they belong to so the list stays unbroken.`,
    `      - Use a checklist (list-item with checked boolean) only for open/done work items, never for plain facts.`,
    `      - Use a callout for one focused fact in 1-2 sentences; add a title only when it adds a fact the body lacks.`,
    `    </skim_path>`,
    `  </page_shape>`,
    ``,
    `  <block_selection>`,
    `    <visual_and_diagrams>`,
    `      - sequence: bounded interaction over time (calls, returns, waits, retries, failures between participants).`,
    `      - canvas: system architecture, ownership boundaries, spatial layout, dependencies, or free-form graphs.`,
    `      - stack: vertical layering and the exact rule enforced at each boundary line between layers.`,
    `      - html: self-contained HTML/CSS UI mockup, wireframe, annotated layout, or interactive diagram.`,
    `      - image / image-grid / video / app-embed: visual evidence, side-by-side comparisons, or live app views.`,
    `    </visual_and_diagrams>`,
    `    <structured_engineering>`,
    `      - state-shape: persisted or in-memory state schema, nested typed fields, optionality, and a real JSON example.`,
    `      - interaction-surface: actions, queries, and events on a state/system with parameters, return shapes, and example calls.`,
    `      - structured-table: side-by-side comparison, index, or matrix sharing the same columns across rows.`,
    `      - process-outline: expected execution workflow with nested Title Case phases and actor-action substeps.`,
    `      - code: verbatim annotated source code as implementation evidence.`,
    `      - pseudocode: algorithm or logic diff in plain words without source-language punctuation noise.`,
    `      - call-stack: exact function-to-function call path with file:line and branch/change markers.`,
    `      - component-tree: React/UI render hierarchy showing which component renders which.`,
    `      - file-tree: directory layout explaining what each folder or file owns.`,
    `      - file-explorer: changed-files sidebar view with +, -, ~, > diff gutter markers.`,
    `    </structured_engineering>`,
    `    <dynamic_cards>`,
    `      - First use of a block (via docs_insert, docs_component_create, or docs_component_read) automatically pushes that block's full XML card once per task.`,
    `      - Call docs_guidance(component: "<name>") anytime if you want a block's deep corpus chapter.`,
    `    </dynamic_cards>`,
    `  </block_selection>`,
    ``,
    `  <feedback>`,
    `    - Every page-mutating tool returns AgentMutationEnvelope: { ok, hash, issues?, <tokens> }.`,
    `    - ok:true means saved cleanly with no blocking issues.`,
    `    - ok:false WITHOUT isError means the edit IS saved, and issues lists every blocking check to fix before reporting done.`,
    `    - isError:true means the call was refused (stale hash, bad args, path escape) and nothing saved.`,
    `    - Visual blocks (canvas, sequence, html) and overflowing tables return an inline PNG image item right after "block: <id>". Inspect it before moving on.`,
    `    - docs_check returns { ok, hash, issues?, advisory? } covering blocking issues and non-blocking advisory items.`,
    `  </feedback>`,
    `</docs_authoring_guide>`,
  ].join("\n");
}

/**
 * Layer 2 XML working cards for every Docs System block type.
 * Pushed automatically once per task on first touch (and inline on direct sequence refusal).
 * Sized by clarity and completeness—no artificial byte limits.
 */
export const COMPONENT_MICRO_CARDS: Readonly<Record<Exclude<GuidanceCardTarget, "core">, string>> = {
  sequence: [
    `<sequence_card>`,
    `  <when_to_use>`,
    `    - Use for a bounded interaction where participant order, calls, returns, waits, retries, or failures explain behavior.`,
    `    - Verify every call, branch, and return against real source or trace evidence.`,
    `  </when_to_use>`,
    `  <grammar version="1">`,
    `    - Three parts in order: optional title line, participant declarations, blank line, then "seq" block indented by 2 spaces (tabs are errors).`,
    `    - Optional title (line 1 only): title "Login flow"`,
    `    - Participants (left-to-right in call order, dense 1..N):`,
    `      participant 1 text=Client kind=actor`,
    `      participant 2 text=Service kind=participant`,
    `      participant 3 text=DB kind=database label="Primary DB"`,
    `      Kinds: actor, participant, database, queue, service, external. Optional: label="...", stereotype="...".`,
    `    - Messages inside seq (indent 2 spaces):`,
    `      1 > 2 text="POST /save"        (sync call)`,
    `      2 --> 1 text="200 OK"          (return)`,
    `      1 ->> 2 text="emit event"      (async)`,
    `      2 > 2 text="validate hash"     (self-call)`,
    `    - Combined fragments (indent body 2 more spaces):`,
    `      alt "hash matches" ... else "stale hash" ... end`,
    `      opt "cache miss" ... end`,
    `      loop "each block" ... end`,
    `      par "branch A" ... and "branch B" ... end`,
    `    - Notes: note over 1,2 text="atomic lock"  |  note right of 2 text="timeout 2s"`,
    `  </grammar>`,
    `  <design_rules>`,
    `    - Order columns left-to-right to minimize crossing lifelines and leftward calls.`,
    `    - Keep message labels short and concrete; avoid long guards or compound calls joined on one arrow.`,
    `    - Save through docs_component_create / docs_sequence_set_program (pass expected_hash and expected_component_hash from docs_component_read).`,
    `    - Inspect the inline PNG returned on every edit. Full reference: docs_guidance(topic: "sequence-writing").`,
    `  </design_rules>`,
    `</sequence_card>`,
  ].join("\n"),

  canvas: [
    `<canvas_card>`,
    `  <when_to_use>`,
    `    - Use for system connections, ownership boundaries, spatial architecture, and dependency graphs.`,
    `    - Use Sequence for ordered calls/waits over time; use Stack for strict vertical layer boundaries.`,
    `  </when_to_use>`,
    `  <workflow>`,
    `    - Create sidecar with docs_component_create(component: "canvas", src: "./assets/canvases/<name>.canvas.json"), insert canvas block, then edit via docs_canvas_* tools using both doc expected_hash and expected_component_hash.`,
    `    - Every docs_canvas_* edit saves the sidecar and returns an inline resvg PNG of the board.`,
    `    - Part-built judging: consecutive writes to the same canvas defer the Judge until you edit another block or call docs_check.`,
    `  </workflow>`,
    `  <layout_rules>`,
    `    - Never overlap boxes or cover another box's text (covered-content lint blocks writes and docs_check).`,
    `    - Leave clean visual breathing room (at least 48-64px) between sibling boxes and group related nodes inside sections.`,
    `    - Label every edge with the concrete data or action crossing it (e.g., "DocOp[]", "PNG bytes"), never generic arrows.`,
    `    - Inspect the returned PNG after every layout change to verify readability, alignment, and non-clipped labels.`,
    `  </layout_rules>`,
    `</canvas_card>`,
  ].join("\n"),

  html: [
    `<html_card>`,
    `  <when_to_use>`,
    `    - Use for realistic UI mockups, wireframes, layout comparisons, annotated screens, or physical/device sketches.`,
    `    - Use Canvas for boxes-and-arrows architecture; use Sequence for message timelines.`,
    `  </when_to_use>`,
    `  <structure>`,
    `    - Supply props { title, html } (and allowScripts: true only when interactive JS is truly needed).`,
    `    - Keep everything self-contained in one HTML snippet with inline <style> and inline SVG/data URIs.`,
    `    - Scripts run in an opaque-origin sandbox with fetch and external network subresources blocked.`,
    `  </structure>`,
    `  <rules>`,
    `    - Design cleanly for dark/light surfaces using crisp borders, readable contrast, and concise labels.`,
    `    - Avoid external fonts, CDN scripts, or remote images (headless Chromium aborts all network requests).`,
    `    - Inspect the inline Chromium PNG returned immediately after writing the html block to catch clipping or overflow.`,
    `  </rules>`,
    `</html_card>`,
  ].join("\n"),

  "structured-table": [
    `<structured_table_card>`,
    `  <when_to_use>`,
    `    - Use for a side-by-side comparison, index, or mapping where every row shares the same properties.`,
    `    - Use State Shape instead for nested typed fields or JSON schemas.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Keep column headers short and cells concise so the table fits the wide lane (1,100px screen / 688px print) without sideways scrolling.`,
    `    - If a table overflows (layout.table-fit), the write returns an inline Chromium PNG showing the overflow—shorten headers, split long paths, or drop redundant columns.`,
    `    - Do not restate table rows as prose bullets above or below the table.`,
    `    - Edit rows and columns with docs_structured_table_* tools.`,
    `  </rules>`,
    `</structured_table_card>`,
  ].join("\n"),

  code: [
    `<code_card>`,
    `  <when_to_use>`,
    `    - Use verbatim, annotated source listings as evidence of the real implementation.`,
    `    - Use Pseudocode for high-level algorithms without syntax noise; use State Shape for JSON state instances.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Always set language on every code block (code.language blocks writes and docs_check).`,
    `    - Keep code lines within 118 columns so lines do not wrap awkwardly in the code panel (layout.code-line-width).`,
    `    - Mark any omitted lines verbatim with a comment line (e.g., // ...).`,
    `    - Keep every annotation's startLine/endLine within the block's actual line count (code.annotation-range blocks otherwise).`,
    `    - Annotate branches that reject or transform input with WHY and what the caller must do.`,
    `  </rules>`,
    `</code_card>`,
  ].join("\n"),

  "state-shape": [
    `<state_shape_card>`,
    `  <when_to_use>`,
    `    - Use to define persisted or in-memory state, nested typed fields, optionality, and a real JSON example instance.`,
    `    - Place State Shape BEFORE the Interaction Surface that reads or mutates it.`,
    `  </when_to_use>`,
    `  <field_rules>`,
    `    - Copy each type verbatim from the source (keep readonly, null, undefined). Mark optional fields required: false; omit for required fields (never explain ? in surrounding prose).`,
    `    - Give every field a description that adds a real fact its name and type do not say: format/unit, constraint, default, null/omitted meaning, or which code reads/sets it.`,
    `    - Start descriptions with the fact (e.g., "Wait before the next try, in milliseconds. 0 retries at once."), never "The retry delay".`,
    `    - For a named union/alias of a few values, list the allowed values in the description. Wrap code names and literals in backticks.`,
    `    - For a map keyed by dynamic IDs, list one field named in angle brackets (e.g., <blockId>) and populate the example with real IDs.`,
    `  </field_rules>`,
    `  <example_rules>`,
    `    - Provide a real JSON instance containing every required field, nested object, and array—and NO key absent from the field tree.`,
    `    - Keep invented values short (~30 chars) so they fit one line; copy real literal values from source as-is.`,
    `  </example_rules>`,
    `</state_shape_card>`,
  ].join("\n"),

  "interaction-surface": [
    `<interaction_surface_card>`,
    `  <when_to_use>`,
    `    - Use to document the actions, queries, and events available on a state or system (parameters, return shapes, example calls).`,
    `    - Pair with State Shape. Use Sequence when ordering across multiple participants is the focus.`,
    `  </when_to_use>`,
    `  <operation_rules>`,
    `    - Name each operation by the exact call a caller writes: receiver.method (e.g., DraftLockStore.acquire) or reducer with literal action (e.g., docPeekReducer(state, { type: "open" })).`,
    `    - Set kind accurately: "query" ONLY if it mutates nothing; anything that creates, renews, deletes, or prunes (even expired entries) is "action"; listener callbacks are "event".`,
    `    - List every signature parameter in params with its exact type, required: false when optional, and nested fields under object types.`,
    `    - Give every operation an exampleCall (interaction-surface.example-missing blocks): concrete literal values, no undefined variables, passing every argument that fixes the result.`,
    `    - Keep returns to a type name or primitive (interaction-surface.returns-prose blocks prose conditions in returns). Use returnShape for object returns + an example matching exampleCall.`,
    `    - For discriminated unions, type the discriminant with its literals (true | false) and start branch-only field descriptions with the branch ("Only when ok is true.").`,
    `    - State every rule, limit, refusal, and side effect directly in the description (never just name an internal helper). Share one scenario across operations when they share state.`,
    `  </operation_rules>`,
    `</interaction_surface_card>`,
  ].join("\n"),

  "file-tree": [
    `<file_tree_card>`,
    `  <when_to_use>`,
    `    - Use to show where files live and what each directory or file owns.`,
    `    - Use File Explorer instead when showing a git diff / touched-files sidebar with change glyphs.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Use clean repo-relative paths (no leading ./, /, or double slashes).`,
    `    - Add a concise ownership note on notable folders and files.`,
    `    - Use roster colors only to distinguish 2+ meaningful groups, and state what each color means in the lead prose.`,
    `  </rules>`,
    `</file_tree_card>`,
  ].join("\n"),

  "file-explorer": [
    `<file_explorer_card>`,
    `  <when_to_use>`,
    `    - Use to show the files a change touches like an editor sidebar, with +, -, ~, or > gutter glyphs.`,
    `    - Use File Tree for a static directory layout listing.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Use valid change markers (+ added, - removed, ~ modified, > renamed with "from" set).`,
    `    - Keep paths repo-relative and add a short note on what changed in each file.`,
    `  </rules>`,
    `</file_explorer_card>`,
  ].join("\n"),

  "process-outline": [
    `<process_outline_card>`,
    `  <when_to_use>`,
    `    - Use for an expected execution workflow with nested phases and actor-action steps that can be compared against a trace.`,
    `    - Use Call Stack for exact function-to-function code calls; use Component Tree for UI render trees.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Maintain a single connected root (process-outline.single-parent blocks disconnected roots).`,
    `    - Use short Title Case labels for the root title and phases (process-outline.phase-title-case blocks otherwise).`,
    `    - Write substeps as sentence-case actor-and-action steps.`,
    `    - Model a loop or branch as a parent step opening with its keyword (For each, While, If, When, On failure) holding every step it governs.`,
    `    - Put an early return in its own branch step, never inline before the main path. Notes hold reasons, limits, or results—never actions.`,
    `  </rules>`,
    `</process_outline_card>`,
  ].join("\n"),

  stack: [
    `<stack_card>`,
    `  <when_to_use>`,
    `    - Use to show vertical architectural layering and the exact rule enforced at each boundary line between layers.`,
    `    - Use Canvas when the architecture needs free placement or arbitrary cross-edges.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Mark a node "uses" ONLY when source code imports or calls its next sibling (a parameter type alone is not a call).`,
    `    - Add a boundary beneath the layer whose code enforces a restriction or required interface—name the exact check, function, refused outcome, and exceptions (never vague labels like "Lexical checks").`,
    `    - Write detail as segments separated by " · ": file path first, then exports called by the layer above (keep under 506px so details stay one line).`,
    `    - Badge is one role word not already in the node name (e.g., pure, host); never put file paths in badges (stack.badge-repeats-name blocks).`,
    `    - Wrap code identifiers in backticks so they render in code face. Keep layer count in prose equal to the stack nodes.`,
    `  </rules>`,
    `</stack_card>`,
  ].join("\n"),

  "call-stack": [
    `<call_stack_card>`,
    `  <when_to_use>`,
    `    - Use to show which function calls which along one concrete execution path, with exact file:line locations.`,
    `    - Use Process Outline for high-level prose phases; use Component Tree for React/UI render trees.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Record real function names, file paths, and line numbers from source.`,
    `    - Mark conditional branches with kind: "branch" and changed frames with change markers.`,
    `  </rules>`,
    `</call_stack_card>`,
  ].join("\n"),

  "component-tree": [
    `<component_tree_card>`,
    `  <when_to_use>`,
    `    - Use to show which UI component renders which in a render hierarchy.`,
    `    - Use Call Stack for plain function calls.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Write each row as a rendered JSX element or conditional branch; avoid bare ellipsis rows (component-tree.bare-ellipsis).`,
    `    - Add a hook row ONLY when the page is specifically about that hook—never for useMemo or useCallback.`,
    `  </rules>`,
    `</component_tree_card>`,
  ].join("\n"),

  pseudocode: [
    `<pseudocode_card>`,
    `  <when_to_use>`,
    `    - Use to explain an algorithm or logic change clearly without source-language syntax noise.`,
    `    - Use Code when the reader needs the verbatim source listing.`,
    `  </when_to_use>`,
    `  <rules>`,
    `    - Write every step in plain words ("equals", "is empty", "and", "or", "add 1 to")—NEVER use source syntax like ===, &&, ??, ?., +=, or object literals (pseudocode.code-syntax blocks writes and docs_check).`,
    `    - Start each line with a control word (if, skip, return, leave) or colored action verb (set, add, append, insert, remove, delete, replace, move, push, pop, sort, split, join, mark, record, read, write, parse, build, create, update, call, check, make).`,
    `    - Keep lines around 70 characters, preserve real function/field names and branch order, and keep trailing // comments to a concise ~40-char reason.`,
    `    - Set diff: true with +/-/space markers when explaining a change in logic.`,
    `  </rules>`,
    `</pseudocode_card>`,
  ].join("\n"),
};

export function microCardFor(name: string): string | undefined {
  return COMPONENT_MICRO_CARDS[name as Exclude<GuidanceCardTarget, "core">];
}
