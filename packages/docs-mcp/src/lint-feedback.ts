import { isDeepStrictEqual } from "node:util";
import type { DocBlockType, DocDocument } from "@codecaine-ai/docs-model";
import { lintDocument, type LintReport, type RuleMatch } from "@codecaine-ai/docs-model/lint";
import { addJevSpan } from "@codecaine-ai/docs-server/call-timing";
import { Cause, Data, Effect } from "effect";
import { blockMarkdown, listRun, nearestHeading, nextSibling, parentOf, previousSibling } from "./doc-context";

/**
 * Write-time style policy. A gated rule fails docs_check when the current task introduced it.
 * Ungated rules are editorial review only: write results report them and docs_check does not
 * block on them. Unlisted rule IDs are ungated. Error rules block through lint.blocking instead.
 */
export const STYLE_RULE_POLICY: Record<string, { gate: boolean }> = {
  "writing.semicolon": { gate: true },
  "structure.list-length": { gate: true },
  "structure.list-item-sentences": { gate: true },
  "structure.heading-title-case": { gate: true },
  "process-outline.phase-title-case": { gate: true },
  "structure.label-colon-opener": { gate: true },
  "structure.opening-length": { gate: true },
  "structure.opening-paragraph": { gate: true },
  "structure.heading-order": { gate: true },
  "structure.deep-list": { gate: true },
  "structure.image-alt": { gate: true },
  "structure.split-ordered-list": { gate: true },
  "structure.callout-focus": { gate: true },
  "structure.sequence-bullets": { gate: true },
  "structure.split-bullet-list": { gate: true },
  "writing.mixed-literal-marks": { gate: true },
  "interaction-surface.returns-prose": { gate: true },
  "code.language": { gate: true },
  "code.annotation-range": { gate: true },
  "pseudocode.code-syntax": { gate: true },
  "interaction-surface.example-missing": { gate: true },
  "interaction-surface.field-shape": { gate: true },
  "stack.badge-repeats-name": { gate: true },
  "component-tree.bare-ellipsis": { gate: true },
  "writing.sentence-length": { gate: false },
  "writing.filler": { gate: false },
};

export function isGatedStyleRule(ruleId: string): boolean {
  return Object.hasOwn(STYLE_RULE_POLICY, ruleId) && STYLE_RULE_POLICY[ruleId]!.gate;
}

/** One finding as a write result reports it. */
export interface StyleFinding {
  /** Block to edit. Absent for document-level findings such as the title. */
  block?: string;
  rule: string;
  /** The rule message plus a short excerpt of the offending text. */
  problem: string;
  fix: string;
  /** Set when docs_check with the task's id fails on this finding while it stays open. */
  blocks_check?: true;
}
/** The worst findings first, capped at STYLE_FINDINGS_LIMIT. omitted counts the rest. */
export interface StyleFindings {
  shown: StyleFinding[];
  omitted: number;
}
const STYLE_FINDINGS_LIMIT = 5;
const EXCERPT_CHARS = 80;

interface JudgmentRuleBase {
  /** Stable rule ID, reported as `rule`. */
  id: string;
  /** The typed question asked about each applicable block. Backticked names refer to fields of the rule's state. */
  question: string;
  appliesTo: readonly DocBlockType[];
  /** Minimum probability that reports a finding in write results. */
  threshold: number;
  /** Minimum probability that fails docs_check when the rule is gated. Defaults to JUDGMENT_GATE_THRESHOLD. */
  gateThreshold?: number;
  /** Gated rules rank with gated lint and block docs_check above gateThreshold. */
  gate: boolean;
  /** The finding's message. */
  problem?: string;
  /** Narrows appliesTo to the blocks the rule judges. */
  select?(doc: DocDocument, id: string): boolean;
  /** The blocks to judge when a write touches `id`. Defaults to the block itself. */
  anchors?(doc: DocDocument, id: string): string[];
  /** The state Jev reads for one block. Keep it to the block and the context the question needs. */
  state?(doc: DocDocument, id: string): Record<string, unknown>;
}
/**
 * A model-judged style rule. Jev (TypeSafe System One) answers typed questions about state with
 * calibrated probabilities, and the rule, not the model, supplies the fix text.
 * - noul: P(true) of a yes/no question. invert reports 1 - P(true), for questions phrased as the good case.
 * - choice: each option is a diagnosis with its own fix. An option without a fix is acceptable.
 * - score: a rating over ordered levels, normalized to 0 to 1, where higher is worse.
 */
export type JudgmentRule =
  | (JudgmentRuleBase & { kind: "noul"; fix: string; invert?: boolean; criteria?: { true: string; false: string } })
  | (JudgmentRuleBase & { kind: "score"; fix: string; levels?: readonly string[] })
  | (JudgmentRuleBase & { kind: "choice"; options: readonly { label: string; description?: string; problem?: string; fix?: string }[] });

export interface JudgedFinding extends RuleMatch {
  ruleId: string;
  /**
   * P(true) for noul. For choice, the summed probability of the options that carry a fix, and the
   * fix of the likeliest of them. For score, the score scaled to 0 to 1.
   */
  probability: number;
  /** The rule's fix, or the chosen option's fix for a choice rule. */
  fix: string;
}
export interface JudgmentEngine {
  /**
   * Ask each rule about the blockIds it applies to. Returns every answer as a finding, and the
   * pipeline applies each rule's thresholds. Throws when judgment is unavailable.
   */
  judge(input: { doc: DocDocument; blockIds: string[]; rules: readonly JudgmentRule[] }): Promise<JudgedFinding[]>;
}
const JUDGMENT_GATE_THRESHOLD = 0.85;
export const gateThresholdOf = (rule: JudgmentRule) => rule.gateThreshold ?? JUDGMENT_GATE_THRESHOLD;

/** True when the rule judges this block: its type is listed and select, when present, accepts it. */
export function ruleApplies(rule: JudgmentRule, doc: DocDocument, id: string): boolean {
  const type = doc.blocks[id]?.type;
  return type !== undefined && rule.appliesTo.includes(type) && (rule.select?.(doc, id) ?? true);
}
/** The blocks a rule judges when the given blocks changed. */
export function ruleTargets(rule: JudgmentRule, doc: DocDocument, touched: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const id of touched) for (const anchor of rule.anchors?.(doc, id) ?? [id]) if (ruleApplies(rule, doc, anchor)) out.add(anchor);
  return [...out];
}

const textOf = (doc: DocDocument, id: string | undefined) => blockMarkdown(id ? doc.blocks[id] : undefined);
/** A checklist item (`- [ ]` / `- [x]`): short imperative tasks, not prose bullets. */
const isTaskItem = (doc: DocDocument, id: string) => typeof doc.blocks[id]?.props?.checked === "boolean";
/** List items that are not sub-bullets, numbered steps, or task items. */
const topLevelBullet = (doc: DocDocument, id: string) => {
  const block = doc.blocks[id];
  const parent = parentOf(doc, id);
  return block?.type === "list-item" && block.props?.ordered !== true && !isTaskItem(doc, id) && (parent === undefined || doc.blocks[parent]?.type !== "list-item");
};
/** The first item of a run of three or more top-level bullets that have no sub-bullets. */
const flatRunStart = (doc: DocDocument, id: string) => {
  const run = listRun(doc, id);
  return run[0] === id && run.length >= 3 && run.every((item) => topLevelBullet(doc, item) && !doc.blocks[item]?.children?.length);
};
/** The paragraph right before the run that holds a list item. */
const leadOf = (doc: DocDocument, id: string) => {
  const run = listRun(doc, id);
  const lead = run.length ? previousSibling(doc, run[0]!) : undefined;
  return lead && doc.blocks[lead]?.type === "paragraph" ? lead : undefined;
};
const MAX_BULLETS = 8;
const bulletTexts = (doc: DocDocument, run: readonly string[]) => run.slice(0, MAX_BULLETS).map((item) => textOf(doc, item));

/**
 * The shipped judgment rules. Each asks one narrow question that the deterministic lint cannot
 * answer, and each fix follows docs/10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints.
 */
export const judgmentRules: readonly JudgmentRule[] = [
  {
    id: "judgment.packed-bullet",
    kind: "choice",
    appliesTo: ["list-item"],
    threshold: 0.6,
    gateThreshold: 0.85,
    gate: true,
    problem: "Bullet packs more than one idea.",
    // A parent with sub-bullets is a label by design, so only leaf bullets are judged. Task items
    // are terse imperatives ("Install Bun."), so the fragment diagnosis must not fire on them.
    select: (doc, id) => !doc.blocks[id]?.children?.length && !isTaskItem(doc, id),
    state: (doc, id) => {
      const parent = parentOf(doc, id);
      return {
        heading: nearestHeading(doc, id) ?? "",
        parent_bullet: parent && doc.blocks[parent]?.type === "list-item" ? textOf(doc, parent) : "",
        bullet: textOf(doc, id),
        sibling_bullets: bulletTexts(doc, listRun(doc, id).filter((item) => item !== id)),
      };
    },
    question: "How much does the documentation bullet `bullet` carry? `sibling_bullets` are the other bullets in its list and `parent_bullet` is the bullet it sits under.",
    // Tuned on real pages: "two ideas" alone fired on compound instructions in the style guide,
    // so one_point absorbs a supporting second sentence and a short list of names.
    options: [
      { label: "one_point", description: "One point. A second sentence, if any, adds a detail, reason, or example for the same point. A short list of names or topics is one point." },
      { label: "unrelated_points", description: "Two or more unrelated points about different subjects that belong in separate bullets.",
        problem: "Bullet joins two ideas.", fix: "Keep the first idea in this bullet. Move the second idea to its own sub-bullet or sibling bullet." },
      { label: "paragraph", description: "A dense paragraph: three or more sentences of explanation, or one long sentence that strings together several separate claims.",
        problem: "Bullet is a whole paragraph.", fix: "Make the bullet a bold-label parent. Put each fact in its own one-sentence sub-bullet." },
      { label: "fragment", description: "A top-level bullet that is only a topic label, such as \"Kernel changes\", while its sibling bullets are full sentences. A noun phrase under a parent bullet is a gloss, not a fragment.",
        problem: "Bullet is a label fragment.", fix: "Write the bullet as a complete sentence. Or make it a bold label and add sub-bullets with the facts." },
    ],
  },
  {
    id: "judgment.flat-hierarchy",
    kind: "noul",
    appliesTo: ["list-item"],
    threshold: 0.7,
    gateThreshold: 0.85,
    gate: true,
    problem: "Flat list should be grouped under bold-label parents.",
    select: flatRunStart,
    // Any edit to a run re-judges the run, which reports on its first item.
    anchors: (doc, id) => {
      const lead = doc.blocks[id]?.type === "paragraph" ? nextSibling(doc, id) : id;
      const run = lead ? listRun(doc, lead) : [];
      return run.length ? [run[0]!] : [];
    },
    state: (doc, id) => ({
      heading: nearestHeading(doc, id) ?? "",
      lead: textOf(doc, leadOf(doc, id)),
      bullets: bulletTexts(doc, listRun(doc, id)),
    }),
    // Asking directly about regrouping scored 0.2 to 0.6 on every list. The wall-of-text framing separates.
    question: "Read the flat documentation list `bullets`. Is it a wall of text: bullets that pack a claim together with its explanation, details, or examples, instead of short parallel items?",
    fix: "Group the bullets under bold-label parent bullets after the lead sentence, and give each parent one-sentence sub-bullets. When a group is a subsection with no lead to join, make its label an h3 heading instead.",
  },
  {
    id: "judgment.join-test",
    kind: "noul",
    appliesTo: ["paragraph"],
    threshold: 0.5,
    gateThreshold: 0.85,
    gate: true,
    problem: "Lead and bullets fail the join test.",
    select: (doc, id) => doc.blocks[nextSibling(doc, id) ?? ""]?.type === "list-item",
    anchors: (doc, id) => doc.blocks[id]?.type === "list-item" ? [leadOf(doc, id) ?? ""] : [id],
    state: (doc, id) => {
      const first = nextSibling(doc, id)!;
      return { heading: nearestHeading(doc, id) ?? "", lead: textOf(doc, id), bullets: bulletTexts(doc, listRun(doc, first)) };
    },
    // The literal "reads as one paragraph" question failed almost every lead. Naming the two failure modes separates.
    question: "Does the pair `lead` and `bullets` fail to read as prose? It fails when `lead` is a bare label or fragment instead of a complete sentence, or when it does not introduce what `bullets` say.",
    fix: "Make the lead a complete sentence that introduces the bullets. Make each bullet a complete sentence that follows from it.",
  },
  {
    // The rich-text quality climb's judges (Muse, Fable and Opus) most often marked a callout down for a second,
    // unrelated sentence after its message, or for a label weaker or stronger than the message.
    id: "judgment.callout-message",
    kind: "choice",
    appliesTo: ["callout"],
    threshold: 0.6,
    gateThreshold: 0.85,
    gate: true,
    problem: "Callout does not carry one message that fits its label.",
    // The body includes nested blocks, so an edit to one of them re-judges the callout that holds it.
    anchors: (doc, id) => {
      for (let at: string | undefined = id; at; at = parentOf(doc, at)) if (doc.blocks[at]?.type === "callout") return [at];
      return [id];
    },
    state: (doc, id) => {
      const block = doc.blocks[id]!;
      const props = block.props as { tone?: string; kind?: string; title?: string };
      return {
        heading: nearestHeading(doc, id) ?? "",
        label: props.kind || props.tone || "info",
        title: props.title ?? "",
        body: [textOf(doc, id), ...(block.children ?? []).map((child) => textOf(doc, child))].filter(Boolean).join("\n"),
      };
    },
    question: "What does the documentation callout tell the reader? `label` is its printed label, such as warning, info or decision, `title` its optional title and `body` its text.",
    options: [
      { label: "one_message", description: "One message whose force fits the label. A second sentence, if any, gives the reason, the exception, or the action for that same message." },
      { label: "two_messages", description: "Two separate messages, such as a warning followed by an unrelated fact or tip.",
        problem: "Callout carries a second message.", fix: "Keep the message that fits the label in the callout. Move the other sentence into the prose before or after the callout." },
      { label: "label_mismatch", description: "A message whose force does not fit the label, such as a plain fact under a warning label or a refusal the reader must avoid under an info label.",
        problem: "Callout label does not fit its message.", fix: "Set tone to fit the message: warning or risk for what can go wrong, decision for a choice made, success for a result, and info for a neutral fact." },
    ],
  },
];

/** Collapse whitespace, mark literal spans, and cap the evidence at EXCERPT_CHARS characters on a whole word. */
function excerpt(evidence: string): string {
  const chars = Array.from(evidence.replaceAll("\u0000", "…").replace(/\s+/g, " ").trim());
  if (chars.length <= EXCERPT_CHARS) return chars.join("");
  const cut = chars.slice(0, EXCERPT_CHARS - 1).join("");
  const whole = chars[EXCERPT_CHARS - 1] === " " ? cut : cut.replace(/ \S*$/, "") || cut;
  return `${whole.trimEnd()}…`;
}

function compact(match: RuleMatch & { ruleId: string }, fix: string): StyleFinding {
  const quoted = excerpt(match.evidence);
  return {
    ...(match.blockId ? { block: match.blockId } : {}),
    rule: match.ruleId,
    problem: quoted && !match.message.includes(quoted) ? `${match.message} Evidence: "${quoted}"` : match.message,
    fix,
  };
}

/**
 * Blocks a write touched: new blocks, blocks whose type, props, or text changed, and the named
 * IDs that still exist. A child-order change alone does not count, and the root never does.
 */
export function touchedBlockIds(before: DocDocument | null, after: DocDocument, named: Iterable<string> = []): Set<string> {
  const touched = new Set([...named].filter((id) => id in after.blocks));
  for (const [id, block] of Object.entries(after.blocks)) {
    const prior = before?.blocks[id];
    if (!prior || prior.type !== block.type || !isDeepStrictEqual(prior.props, block.props)
      || !isDeepStrictEqual(prior.text ?? null, block.text ?? null)) touched.add(id);
  }
  touched.delete(after.root);
  return touched;
}

/**
 * Compact feedback for one write. A lint finding is relevant when the write introduced it or it
 * sits on a touched block. Judged findings count when they clear their rule's threshold. Errors
 * come first, then gated rules, then the rest. Within a group, rules take turns, in input order. Returns undefined when
 * nothing is relevant, so a clean write adds no keys.
 */
export function summarizeStyleFindings(
  report: LintReport,
  touched: Iterable<string>,
  judged: readonly JudgedFinding[] = [],
  rules: readonly JudgmentRule[] = judgmentRules,
  checkBlocks: CheckBlocks = NO_CHECK_BLOCKS,
): StyleFindings | undefined {
  const blocks = new Set(touched);
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  // A finding docs_check fails on leads, so the writer fixes it before the one check it runs.
  const mark = (finding: StyleFinding, blocking: boolean) => blocking ? { ...finding, blocks_check: true as const } : finding;
  const ranked = [
    ...report.findings
      .filter((finding) => finding.introduced || (finding.blockId !== undefined && blocks.has(finding.blockId)))
      .map((finding) => {
        const blocking = checkBlocks.lint.has(findingKey(finding.ruleId, finding.blockId));
        return {
          rank: blocking ? 0 : finding.severity === "error" ? 1 : isGatedStyleRule(finding.ruleId) ? 2 : 3,
          finding: mark(compact(finding, finding.suggestion), blocking),
        };
      }),
    ...judged.flatMap((finding) => {
      const rule = byId.get(finding.ruleId);
      if (!rule || finding.probability < rule.threshold) return [];
      const blocking = checkBlocks.judged && rule.gate === true && finding.probability >= gateThresholdOf(rule)
        && !checkBlocks.inherited?.has(findingKey(finding.ruleId, finding.blockId));
      return [{ rank: blocking ? 0 : rule.gate ? 2 : 3, finding: mark(compact(finding, finding.fix), blocking) }];
    }),
  ];
  // Within a rank, each rule's first finding comes before any rule's second, so four findings of
  // one rule cannot push a different rule past the cap. Ties keep input order.
  const seen = new Map<string, number>();
  const ordered = ranked.map((entry, index) => {
    const key = `${entry.rank}\u0000${entry.finding.rule}`;
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    return { ...entry, nth, index };
  }).sort((a, b) => a.rank - b.rank || a.nth - b.nth || a.index - b.index);
  if (!ordered.length) return undefined;
  return {
    shown: ordered.slice(0, STYLE_FINDINGS_LIMIT).map(({ finding }) => finding),
    omitted: Math.max(0, ordered.length - STYLE_FINDINGS_LIMIT),
  };
}

/**
 * What docs_check fails on, for marking write feedback: lint findings by rule and block, and whether
 * judged findings on gated rules count (only under a task, as in docs_check).
 */
export interface CheckBlocks {
  lint: ReadonlySet<string>; judged: boolean;
  /** The task's pinned baseline, for dropping judged findings the page had before the task (as docs_check does). */
  baseline?: DocDocument | null | undefined;
  /** Judged findings by rule and block that the baseline already had: docs_check does not fail on them. */
  inherited?: ReadonlySet<string>;
}
const NO_CHECK_BLOCKS: CheckBlocks = { lint: new Set(), judged: false };
const findingKey = (rule: string, block: string | undefined) => `${rule}\u0000${block ?? ""}`;
/**
 * The findings on `doc` that docs_check fails on: lint errors it blocks on, and with a task, the gated
 * findings the task introduced since `taskBaseline` (null for a page the task made, undefined with no task).
 */
export function checkBlocksFor(doc: DocDocument, taskBaseline: DocDocument | null | undefined, gate: readonly StyleFinding[] = []): CheckBlocks {
  const lint = new Set(lintDocument(doc, { phase: "complete" }).blocking.map((f) => findingKey(f.ruleId, f.blockId)));
  for (const finding of gate) lint.add(findingKey(finding.rule, finding.block));
  return { lint, judged: taskBaseline !== undefined, baseline: taskBaseline };
}

/** docs_check's blocking list: every gated finding the task introduced, uncapped, in report order. */
export function styleGate(report: LintReport): StyleFinding[] {
  return report.findings
    .filter((finding) => finding.introduced && isGatedStyleRule(finding.ruleId))
    .map((finding) => compact(finding, finding.suggestion));
}

/** The judgment engine failed. Judgment is advisory, so callers turn this into no findings or an unavailable gate. */
class JudgeFailed extends Data.TaggedError("JudgeFailed")<{ readonly message: string }> {}
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
/** One engine call. */
const askEngine = (engine: JudgmentEngine, input: Parameters<JudgmentEngine["judge"]>[0]) =>
  Effect.tryPromise({ try: () => engine.judge(input), catch: (cause) => new JudgeFailed({ message: messageOf(cause) }) });
/** Charge the wall-clock span of `effect` to the current tool call, even when it fails or times out. */
const chargedToCall = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.suspend(() => {
  const started = performance.now();
  return effect.pipe(Effect.ensuring(Effect.sync(() => addJevSpan(performance.now() - started))));
});

/** One judge call over the blocks some rule targets after a change to `touched`. Fails when the engine does. */
const judgeTouched = (engine: JudgmentEngine, rules: readonly JudgmentRule[], doc: DocDocument, touched: Iterable<string>) => chargedToCall(Effect.gen(function* () {
  const ids = [...touched];
  const targets = new Map<string, ReadonlySet<string>>();
  const blockIds = new Set<string>();
  const scopedRules = rules.flatMap((rule) => {
    const blocks = ruleTargets(rule, doc, ids);
    if (!blocks.length) return [];
    const selected = new Set(blocks);
    targets.set(rule.id, selected);
    for (const block of selected) blockIds.add(block);
    // The engine batches all rules together. Restrict each rule to its own anchors.
    return [{ ...rule, select: (_doc: DocDocument, id: string) => selected.has(id) }];
  });
  if (!blockIds.size) return [];
  const judged = yield* askEngine(engine, { doc, blockIds: [...blockIds], rules: scopedRules });
  return judged.filter((finding) => finding.blockId !== undefined && targets.get(finding.ruleId)?.has(finding.blockId));
}));

export type JudgedGate = { available: true; gate: StyleFinding[] } | { available: false; reason: string };
/** A judged finding that clears its gated rule's threshold and gate threshold. */
const clearsGate = (byId: ReadonlyMap<string, JudgmentRule>, finding: JudgedFinding) => {
  const rule = byId.get(finding.ruleId);
  return rule !== undefined && finding.probability >= gateThresholdOf(rule) && finding.probability >= rule.threshold;
};

/**
 * The gate-clearing findings in `found` that `prior` already had on the same block, by rule and block.
 * One engine call over those blocks of `prior`, made only when some finding sits on a block `prior` has. Fails when the engine does.
 */
const inheritedJudged = (engine: JudgmentEngine, rules: readonly JudgmentRule[], prior: DocDocument | null, found: readonly JudgedFinding[]) => Effect.gen(function* () {
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const existed = prior ? found.filter((f) => byId.has(f.ruleId) && ruleApplies(byId.get(f.ruleId)!, prior, f.blockId!)) : [];
  if (!prior || !existed.length) return new Set<string>();
  // A direct engine call, outside judgeTouched: its span is charged here, once.
  const again = yield* chargedToCall(askEngine(engine, { doc: prior, blockIds: [...new Set(existed.map((f) => f.blockId!))], rules: rules.filter((rule) => existed.some((f) => f.ruleId === rule.id)) }));
  return new Set(again.filter((f) => clearsGate(byId, f)).map((f) => findingKey(f.ruleId, f.blockId)));
});

/**
 * docs_check's judged gate: gated rules judged over the blocks the task changed since its baseline,
 * kept at or above each rule's gateThreshold. A finding the baseline already had at that level on
 * the same block is not the task's, so it does not block. Never rejects.
 */
export function judgedStyleGate(input: {
  engine?: JudgmentEngine | undefined;
  baseline: DocDocument | null;
  doc: DocDocument;
  rules?: readonly JudgmentRule[];
}): Promise<JudgedGate> {
  const rules = (input.rules ?? judgmentRules).filter((rule) => rule.gate);
  const engine = input.engine;
  if (!engine) return Promise.resolve({ available: false, reason: "No judgment engine is configured." });
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  return Effect.runPromise(Effect.gen(function* () {
    const touched = touchedBlockIds(input.baseline, input.doc);
    const found = (yield* judgeTouched(engine, rules, input.doc, touched)).filter((f) => clearsGate(byId, f));
    const inherited = yield* inheritedJudged(engine, rules, input.baseline, found);
    const gate: JudgedGate = { available: true, gate: found.filter((f) => !inherited.has(findingKey(f.ruleId, f.blockId))).map((f) => compact(f, f.fix)) };
    return gate;
  }).pipe(Effect.catchCause((cause) => Effect.succeed<JudgedGate>({ available: false, reason: messageOf(Cause.squash(cause)) }))));
}

/**
 * Style feedback for a saved write: lint `after` against `before` (null for a new document),
 * then merge one judge call over the touched blocks when an engine and rules exist.
 * The write is already saved and judgment is advisory, so a judgment failure reports no judged findings.
 */
export function writeStyleFeedback(input: {
  before: DocDocument | null;
  after: DocDocument;
  /** Block IDs the write named: op targets, store changedIds, and normalization ops. */
  named?: Iterable<string> | undefined;
  engine?: JudgmentEngine | undefined;
  rules?: readonly JudgmentRule[];
  /** What docs_check fails on for this page (checkBlocksFor). Without it, no finding is marked blocks_check. */
  checkBlocks?: CheckBlocks | undefined;
}): Promise<StyleFindings | undefined> {
  const rules = input.rules ?? judgmentRules;
  const engine = input.engine;
  return Effect.runPromise(Effect.gen(function* () {
    const report = lintDocument(input.after, { phase: "complete", ...(input.before ? { baseline: input.before } : {}) });
    const touched = touchedBlockIds(input.before, input.after, input.named);
    const judged = engine && rules.length ? yield* judgeTouched(engine, rules, input.after, touched).pipe(Effect.catchCause(() => Effect.succeed([]))) : [];
    const checkBlocks = input.checkBlocks ?? NO_CHECK_BLOCKS;
    // A judged finding the task's baseline already had does not fail docs_check, so it is not marked blocks_check.
    let inherited: Set<string> = new Set();
    let judgedBlocks = checkBlocks.judged;
    if (engine && judgedBlocks && checkBlocks.baseline) {
      const gated = rules.filter((rule) => rule.gate);
      const byId = new Map(gated.map((rule) => [rule.id, rule]));
      // When the baseline cannot be judged, docs_check reports judgment unavailable and blocks on none of it, so mark none.
      const result = yield* inheritedJudged(engine, gated, checkBlocks.baseline, judged.filter((f) => clearsGate(byId, f))).pipe(Effect.catchCause(() => Effect.succeed(undefined)));
      if (result) inherited = result; else judgedBlocks = false;
    }
    return summarizeStyleFindings(report, touched, judged, rules, { ...checkBlocks, judged: judgedBlocks, inherited });
  }));
}
