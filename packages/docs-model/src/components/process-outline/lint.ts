import type { LintRule, RuleMatch } from '../../lint/types';
import { proseText } from '../../writing/prose';
import { titleCaseViolations, toTitleCase } from '../../writing/title-case';

/** A completed outline names one process and nests its actions beneath it. */
export const processOutlineRootRule: LintRule = {
  id: 'process-outline.single-parent',
  docsPath: '10-system-design/40-block-vocabulary/50-flow-and-diagrams/10-process-outline',
  severity: 'error',
  enforcement: ['complete'],
  applicability: 'Document-owned Process Outline blocks.',
  exclusions: ['Draft edits remain writable so authors can build or restructure an outline.'],
  suggestion: 'Use one named root with action children. Nest phases of the same process beneath it; put independent processes in separate Process Outline blocks.',
  check({ blocks }) {
    return blocks.flatMap(block => {
      if (block.type !== 'process-outline') return [];
      const steps = block.props.steps;
      // Malformed state belongs to the component schema validator.
      if (!Array.isArray(steps)) return [];
      const root = steps[0];
      const valid = steps.length === 1 && root && root.kind !== 'note'
        && typeof root.text === 'string' && root.text.trim().length > 0
        && Array.isArray(root.steps) && root.steps.some((child: any) => child && child.kind !== 'note');
      if (valid) return [];
      return [{
        blockId: block.id,
        field: 'props.steps',
        message: 'A completed Process Outline must have one named parent with at least one action child.',
        evidence: JSON.stringify(steps),
      }];
    });
  },
};

const isStep = (item: any) => !!item && typeof item === 'object' && !Array.isArray(item) && typeof item.text === 'string';
const hasChildren = (item: any) => Array.isArray(item.steps) && item.steps.some(isStep);
/**
 * Titles are the lines the renderer draws at title weight: each root step (the panel
 * head) and each phase, a first-level non-note step with its own substeps. Fields
 * address the stored props, so a skipped malformed entry never shifts an index.
 */
function titles(steps: unknown): { field: string; text: string; root: boolean }[] {
  if (!Array.isArray(steps)) return [];
  return steps.flatMap((root, r) => {
    if (!isStep(root) || root.kind === 'note') return [];
    const head = { field: `props.steps[${r}].text`, text: root.text as string, root: true };
    const phases = Array.isArray(root.steps) ? root.steps.flatMap((phase: any, p: number) =>
      isStep(phase) && phase.kind !== 'note' && hasChildren(phase)
        ? [{ field: `props.steps[${r}].steps[${p}].text`, text: phase.text as string, root: false }] : []) : [];
    return [head, ...phases];
  });
}
/** Process and phase titles read as labels, so they take Title Case like headings. */
export const processOutlinePhaseTitleCaseRule: LintRule = {
  id: 'process-outline.phase-title-case',
  docsPath: '10-system-design/40-block-vocabulary/50-flow-and-diagrams/10-process-outline',
  severity: 'warning',
  enforcement: [],
  applicability: 'Process Outline root titles and phases: first-level steps with their own substeps.',
  exclusions: [
    'Substeps, leaf first-level steps and notes, which stay sentence case',
    'Backtick code spans, acronyms, numbers and code-looking identifiers',
    'Minor words such as "of" and "the" unless first or last',
  ],
  suggestion: 'Write the process title and each phase as a short Title Case label. Keep substeps as sentence case actions.',
  check({ blocks }) {
    return blocks.flatMap(block => {
      if (block.type !== 'process-outline') return [];
      return titles(block.props.steps).flatMap(({ field, text, root }): RuleMatch[] => {
        const words = titleCaseViolations(proseText(text), { skipIdentifiers: true });
        if (!words.length) return [];
        const fixed = toTitleCase(text, { skipIdentifiers: true });
        return [{
          blockId: block.id,
          field,
          message: `${root ? 'Process title' : 'Phase'} is not in Title Case: ${words.join(', ')}.`,
          evidence: text,
          suggestion: `Use "${fixed}". ${processOutlinePhaseTitleCaseRule.suggestion}`,
        }];
      });
    });
  },
};

const DOCS_PATH = '10-system-design/40-block-vocabulary/50-flow-and-diagrams/10-process-outline';

/** Calibrated from 16 real corpus outlines (245 steps): p50=2, p90=4, max=4. */
export const MAX_PROCESS_OUTLINE_DEPTH = 4;
/** Calibrated from 245 real corpus steps: p50=7, p90=14, p95=17, max=23 words. */
export const MAX_PROCESS_OUTLINE_STEP_WORDS = 22;

interface WalkedStep {
  field: string;
  depth: number;
  kind: 'step' | 'note';
  text: string;
}

function walkSteps(steps: unknown, pathPrefix = 'props.steps', depth = 0): WalkedStep[] {
  if (!Array.isArray(steps)) return [];
  const out: WalkedStep[] = [];
  steps.forEach((item, index) => {
    if (!isStep(item)) return;
    const field = `${pathPrefix}[${index}].text`;
    out.push({
      field,
      depth,
      kind: item.kind === 'note' ? 'note' : 'step',
      text: item.text as string,
    });
    if (Array.isArray(item.steps)) {
      out.push(...walkSteps(item.steps, `${pathPrefix}[${index}].steps`, depth + 1));
    }
  });
  return out;
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/** Rejects blank or whitespace-only steps and notes inside a Process Outline. */
export const processOutlineEmptyStepRule: LintRule = {
  id: 'process-outline.empty-step',
  docsPath: DOCS_PATH,
  severity: 'warning',
  enforcement: [],
  applicability: 'Every step and note inside a Process Outline block.',
  exclusions: [],
  suggestion: 'Write a short action or note text, or remove the empty step.',
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== 'process-outline') continue;
      for (const step of walkSteps(block.props.steps)) {
        if (step.text.trim().length === 0) {
          matches.push({
            blockId: block.id,
            field: step.field,
            evidence: 'empty step',
            message: 'Process Outline contains an empty step or note. Fill in the text or remove it.',
          });
        }
      }
    }
    return matches;
  },
};

/** Rejects manual flow arrows (->, =>, >) or manual numbering (1., 2)) pasted into step text. */
export const processOutlineNotationPrefixRule: LintRule = {
  id: 'process-outline.notation-prefix',
  docsPath: DOCS_PATH,
  severity: 'warning',
  enforcement: [],
  applicability: 'Step and note text in Process Outline blocks.',
  exclusions: [],
  suggestion: 'Remove leading arrows (->, =>, >) or manual step numbers (1., 2)). The block renders structure and flow markers automatically.',
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== 'process-outline') continue;
      const seen = new Set<string>();
      for (const step of walkSteps(block.props.steps)) {
        const trimmed = step.text.trim();
        if (!trimmed) continue;
        if (!/^(?:(?:->|=>|→|>)\s+|\d+[.)]\s+)/.test(trimmed)) continue;
        if (seen.has(trimmed)) continue;
        seen.add(trimmed);
        matches.push({
          blockId: block.id,
          field: step.field,
          evidence: trimmed,
          message: `Step "${trimmed.slice(0, 60)}" starts with manual notation or numbering. Write plain step text without leading arrows or numbers.`,
        });
      }
    }
    return matches;
  },
};

/** Caps Process Outline nesting depth at 4 levels below the root. */
export const processOutlineDepthCapRule: LintRule = {
  id: 'process-outline.depth-cap',
  docsPath: DOCS_PATH,
  severity: 'warning',
  enforcement: [],
  applicability: 'Process Outline nesting depth beyond 4 levels below the root.',
  exclusions: [],
  suggestion: `Keep Process Outline nesting within ${MAX_PROCESS_OUTLINE_DEPTH} levels below the root. Split deeper subflows into a separate outline or pseudocode block.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== 'process-outline') continue;
      const walked = walkSteps(block.props.steps);
      const maxDepth = walked.reduce((acc, s) => Math.max(acc, s.depth), 0);
      if (maxDepth > MAX_PROCESS_OUTLINE_DEPTH) {
        matches.push({
          blockId: block.id,
          field: 'props.steps',
          evidence: 'over cap',
          message: `Process Outline reaches depth ${maxDepth} (max ${MAX_PROCESS_OUTLINE_DEPTH} levels below root). Flatten or split deeper subflows.`,
        });
      }
    }
    return matches;
  },
};

/** Advisory check for overly long step or note lines (>22 words). */
export const processOutlineStepLengthRule: LintRule = {
  id: 'process-outline.step-length',
  docsPath: DOCS_PATH,
  severity: 'warning',
  enforcement: [],
  applicability: 'Advisory check for Process Outline steps and notes longer than 22 words.',
  exclusions: [],
  suggestion: `Keep each Process Outline step to ${MAX_PROCESS_OUTLINE_STEP_WORDS} words or fewer. Split multi-action steps or move detail to a note.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== 'process-outline') continue;
      const seen = new Set<string>();
      for (const step of walkSteps(block.props.steps)) {
        const trimmed = step.text.trim();
        const words = wordCount(trimmed);
        if (words <= MAX_PROCESS_OUTLINE_STEP_WORDS) continue;
        if (seen.has(trimmed)) continue;
        seen.add(trimmed);
        matches.push({
          blockId: block.id,
          field: step.field,
          evidence: trimmed,
          message: `Process Outline step has ${words} words (advisory max ${MAX_PROCESS_OUTLINE_STEP_WORDS}). Shorten or split into substeps.`,
        });
      }
    }
    return matches;
  },
};

/** Additional cp11 Process Outline rules gated or advised through docs-mcp. */
export const processOutlineExtraLintRules: readonly LintRule[] = [
  processOutlineEmptyStepRule,
  processOutlineNotationPrefixRule,
  processOutlineDepthCapRule,
  processOutlineStepLengthRule,
];
