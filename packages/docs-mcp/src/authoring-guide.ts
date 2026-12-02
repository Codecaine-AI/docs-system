/**
 * Single source of truth for agent-facing XML guidance cards and gated rule statements.
 *
 * Every gated check declares its 1-line `promptRule` and target `card` here so the
 * XML `<docs_authoring_guide>` (pushed inline by `docs_begin`) and per-block XML
 * micro-cards (pushed once per task on first touch) never drift from the lint gate.
 */

export type GuidanceCardTarget =
  | "core"
  | "sequence"
  | "canvas"
  | "html"
  | "structured-table"
  | "code"
  | "state-shape"
  | "file-tree"
  | "process-outline"
  | "interaction-surface";

export interface AuthoringRuleSpec {
  id: string;
  card: GuidanceCardTarget;
  section: "voice" | "page_shape" | "component";
  engine: "code" | "judge";
  mode: "gate" | "advise";
  /** Concise STE rule included in the XML card (<= 140 chars). */
  promptRule: string;
}

/**
 * Core text & page rules enforced by the gate (docs-style + docs-model page density + judge).
 * One owner per rule: `ste.sentence-length`, `ste.paragraph-length`, `ste.filler` replace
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
    promptRule: "No em-dash (—) parenthetical glosses. Use periods or commas.",
  },
  {
    id: "ste.replacement",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Use plain everyday words instead of banned jargon (e.g., \"use\" not \"utilize\", \"help\" not \"facilitate\").",
  },
  {
    id: "ste.filler",
    card: "core",
    section: "voice",
    engine: "code",
    mode: "gate",
    promptRule: "Cut filler and hedges (\"simply\", \"just\", \"easily\", \"basically\", \"in order to\").",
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
    promptRule: "Open every page with one plain sentence stating what it covers.",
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

/** Max size in bytes of the Layer 1 core XML card pushed by docs_begin. */
export const CORE_AUTHORING_GUIDE_MAX_BYTES = 3200;

/** Max size in bytes of any Layer 2 per-component XML micro-card. */
export const COMPONENT_MICRO_CARD_MAX_BYTES = 1600;

/**
 * Generates the compact XML `<docs_authoring_guide>` pushed inline by `docs_begin`.
 * Every gated rule in `CORE_RULE_REGISTRY` is emitted directly from the registry.
 */
export function renderCoreAuthoringGuideXml(): string {
  const voiceRules = CORE_RULE_REGISTRY.filter((r) => r.card === "core" && r.section === "voice");
  const shapeRules = CORE_RULE_REGISTRY.filter((r) => r.card === "core" && r.section === "page_shape");

  const lines = [
    `<docs_authoring_guide>`,
    `  <how_it_works>`,
    `    - Pass task_id and the latest hash (expected_hash) on every edit; read first with docs_read.`,
    `    - Write a whole page in one docs_apply_ops batch when possible; use typed tools for structured blocks.`,
    `    - Moves, deletes, and title changes preview first, then apply with preview:false and expected_tree_hash.`,
    `    - Call docs_check with task_id before reporting done.`,
    `  </how_it_works>`,
    `  <voice standard="Simplified Technical English (ASD-STE100)" scope="listed-rules">`,
    `    - Follow our Simplified Technical English (ASD-STE100) profile—specifically the rules below:`,
    ...voiceRules.map((r) => `    - ${r.promptRule}`),
    `    - Put the condition first ("If X fails, retry.").`,
    `  </voice>`,
    `  <page_shape>`,
    `    - Visuals first: lead with a diagram, table, or typed block before prose whenever structure exists.`,
    ...shapeRules.map((r) => `    - ${r.promptRule}`),
    `  </page_shape>`,
    `  <block_selection>`,
    `    - Ordered interaction over time -> sequence`,
    `    - System architecture, spatial layout, flow graph -> canvas`,
    `    - Key/value schema or payload -> state-shape`,
    `    - Side-by-side comparison or matrix -> structured-table`,
    `    - Folder / file hierarchy -> file-tree or file-explorer`,
    `    - Ordered workflow phases -> process-outline`,
    `    - API / tool operations -> interaction-surface`,
    `    - Realistic UI mockup / wireframe -> html`,
    `  </block_selection>`,
    `  <feedback>`,
    `    - Every write returns { ok, hash, issues? }. Visual blocks also return an inline PNG.`,
    `    - ok:false without isError means the edit saved with blocking issues; fix them before reporting done.`,
    `    - isError:true means the write was refused and nothing saved.`,
    `  </feedback>`,
    `</docs_authoring_guide>`,
  ];
  return lines.join("\n");
}

/**
 * Layer 2 XML micro-cards (<= 1.6 KB each), pushed once per task on first touch of a block type.
 * Deep references remain pull-only via `docs_guidance(component: "<name>")` or `docs_guidance(topic: "sequence-writing")`.
 */
export const COMPONENT_MICRO_CARDS: Readonly<Record<Exclude<GuidanceCardTarget, "core">, string>> = {
  sequence: [
    `<sequence_card>`,
    `  <syntax>`,
    `    - Sections in order: optional title "Title", participant lines (1, 2, ...), blank line, "seq" block indented 2 spaces.`,
    `    - Declare participants left-to-right in call order: participant 1 text=Client kind=actor`,
    `    - Messages: 1 > 2 text=request (sync), 2 --> 1 text=response (return), 1 ->> 2 text=event (async).`,
    `  </syntax>`,
    `  <rules>`,
    `    - Keep labels short and concrete; avoid long guards or calls crossing 2+ lifelines.`,
    `    - Inspect the inline PNG returned on every sequence edit.`,
    `    - Full grammar: docs_guidance(topic: "sequence-writing").`,
    `  </rules>`,
    `</sequence_card>`,
  ].join("\n"),
  canvas: [
    `<canvas_card>`,
    `  <rules>`,
    `    - Never overlap boxes or cover another box's text (covered-content lint blocks).`,
    `    - Leave clean spacing between nodes and connect related boxes with labeled edges.`,
    `    - Inspect the inline PNG returned on every canvas edit. Judge waits until you move to another block or call docs_check.`,
    `  </rules>`,
    `</canvas_card>`,
  ].join("\n"),
  html: [
    `<html_card>`,
    `  <rules>`,
    `    - Write one self-contained HTML snippet with inline <style>; no external URLs, scripts, or network calls.`,
    `    - Use dark-theme friendly colors and concise labels; inspect the inline Chromium PNG returned after the write.`,
    `  </rules>`,
    `</html_card>`,
  ].join("\n"),
  "structured-table": [
    `<structured_table_card>`,
    `  <rules>`,
    `    - Keep column headers short and cells scannable so the table fits the 688px/1100px lane without horizontal overflow.`,
    `    - Do not repeat table rows in prose above or below the table.`,
    `  </rules>`,
    `</structured_table_card>`,
  ].join("\n"),
  code: [
    `<code_card>`,
    `  <rules>`,
    `    - Always set language on code blocks (code.language blocks otherwise).`,
    `    - Keep annotation line ranges within the block's line count (code.annotation-range blocks otherwise).`,
    `  </rules>`,
    `</code_card>`,
  ].join("\n"),
  "state-shape": [
    `<state_shape_card>`,
    `  <rules>`,
    `    - List exact field names, types, and one short meaning per field; include a compact example payload when helpful.`,
    `  </rules>`,
    `</state_shape_card>`,
  ].join("\n"),
  "file-tree": [
    `<file_tree_card>`,
    `  <rules>`,
    `    - Use clean repo-relative paths (no leading ./ or /) with one short note per notable entry.`,
    `  </rules>`,
    `</file_tree_card>`,
  ].join("\n"),
  "process-outline": [
    `<process_outline_card>`,
    `  <rules>`,
    `    - Use Title Case for phase names (process-outline.phase-title-case) and keep a single connected root (process-outline.single-parent).`,
    `  </rules>`,
    `</process_outline_card>`,
  ].join("\n"),
  "interaction-surface": [
    `<interaction_surface_card>`,
    `  <rules>`,
    `    - Give every operation structured field shapes, concise non-prose return types, and an example (interaction-surface.* rules block otherwise).`,
    `  </rules>`,
    `</interaction_surface_card>`,
  ].join("\n"),
};

export function microCardFor(name: string): string | undefined {
  return COMPONENT_MICRO_CARDS[name as Exclude<GuidanceCardTarget, "core">];
}
