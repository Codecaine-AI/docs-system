/**
 * Feedback for Canvas and Sequence sidecars: the canvas package's board lints,
 * the sequence package's program and document diagnostics and its quality
 * lints, and a rendered SVG
 * of a sequence an agent can open as an image. Edits and `docs_check` report
 * them in one finding shape.
 */
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Resvg as ResvgClass } from "@resvg/resvg-js";
import { FINISHING_RULES, LAYOUT_RULES, runDiagnostics, type Severity } from "@codecaine-ai/canvas/lints";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { atomicWriteFile } from "./atomic-write";
import * as sequencePackage from "@codecaine-ai/sequence";
import { renderSequenceSvgString, serializeSequenceProgram } from "@codecaine-ai/sequence";
import type { SequenceDocument, SequenceItem } from "@codecaine-ai/sequence/schema";
import { Schema } from "effect"

// Port note (S-STRUCT): ComponentFinding stays a TypeScript type: it uses the imported type Severity.
/** One Canvas or Sequence finding as an edit result or `docs_check` reports it. */
export interface ComponentFinding {
  rule: string;
  severity: Severity;
  /** Canvas object or connection IDs the finding names. */
  at?: string[];
  problem: string;
  fix?: string;
}

/**
 * The board lints over a canvas sidecar. Edits run the always-on rules and
 * `docs_check` adds the finishing rules, as canvas edits and `canvas_check` do.
 * The rules, their severities and their words are the canvas package's: this
 * function renames `message` to `problem` and `suggestion` to `fix`, and
 * drops the runner's id and the crop region.
 */
export function canvasFindings(
  canvas: InteractiveCanvasDocument,
  options: { finishing?: boolean } = {},
): ComponentFinding[] {
  const rules = options.finishing ? FINISHING_RULES : LAYOUT_RULES;
  return runDiagnostics(canvas, rules)
    .map(({ rule, severity, at, message, suggestion }) => ({
      rule, severity, ...(at.length ? { at } : {}), problem: message, ...(suggestion ? { fix: suggestion } : {}),
    }));
}

/** Sequence program and schema diagnostics, which refuse a write or a read, as findings. */
export function sequenceFindings(issues: ReadonlyArray<{ message: string }>): ComponentFinding[] {
  return issues.map(({ message }) => ({
    rule: /^Line \d+:/.test(message) ? "sequence-program" : "sequence-schema",
    severity: "error",
    problem: message,
  }));
}

/** One result of the sequence package's `lintSequence`. */
export const SequenceLintResult = Schema.Struct({
  rule: Schema.mutableKey(Schema.String),
  severity: Schema.mutableKey(Schema.Literals(["error", "warning", "info"])),
  message: Schema.mutableKey(Schema.String),
  /** Item or participant id the result points at. */
  target: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type SequenceLintResult = typeof SequenceLintResult.Type
export type SequenceLinter = (sequence: SequenceDocument) => readonly SequenceLintResult[];

/** A sequence package's `lintSequence`, or null when the package predates the lints. */
export function sequenceLinter(module: object): SequenceLinter | null {
  const lint = (module as { lintSequence?: unknown }).lintSequence;
  return typeof lint === "function" ? lint as SequenceLinter : null;
}
/** The installed sequence package's lints. */
export const installedSequenceLinter = sequenceLinter(sequencePackage);

/**
 * The sequence quality lints over a saved sequence, as warnings. They advise:
 * a write that has them still applies, and they never fail `docs_check`.
 * Without a linter, or when the linter throws, a sequence has no lint findings.
 */
export function sequenceLintFindings(sequence: SequenceDocument, lint: SequenceLinter | null): ComponentFinding[] {
  if (!lint) return [];
  let results: readonly SequenceLintResult[];
  try { results = lint(sequence); } catch { return []; }
  return results.map(({ rule, message, target }) => ({ rule, severity: "warning", ...(target ? { at: [target] } : {}), problem: message }));
}

/** Advisory participant cap before recommending splitting the diagram. */
export const SEQUENCE_PARTICIPANT_CAP = 6;
/** Advisory message count cap across top-level items and nested fragment operands. */
export const SEQUENCE_MESSAGE_CAP = 20;

function collectSequenceStats(items: readonly SequenceItem[]): { messageCount: number; usedParticipants: Set<string> } {
  let messageCount = 0;
  const usedParticipants = new Set<string>();
  const walk = (list: readonly SequenceItem[]): void => {
    for (const item of list) {
      if (item.kind === "message") {
        messageCount += 1;
        usedParticipants.add(item.from);
        usedParticipants.add(item.to);
      } else if (item.kind === "note") {
        if (typeof item.anchor === "string" && item.anchor.length > 0) {
          usedParticipants.add(item.anchor);
        }
      } else if (item.kind === "fragment") {
        for (const operand of item.operands) walk(operand.items);
      }
    }
  };
  walk(items);
  return { messageCount, usedParticipants };
}

/**
 * Structural and size checks for a saved sequence sidecar.
 * - `sequence.empty-participants` (error): zero participants declared.
 * - `sequence.empty-items` (error): zero items in the sequence body.
 * - `sequence.style-override` (error): per-diagram style overrides set instead of inheriting the locked Docs theme.
 * - `sequence.unused-participant` (warning): a declared participant never appears in any message or note.
 * - `sequence.participant-cap` (warning): more than SEQUENCE_PARTICIPANT_CAP participants.
 * - `sequence.message-cap` (warning): more than SEQUENCE_MESSAGE_CAP messages.
 */
export function sequenceStructuralFindings(
  sequence: SequenceDocument,
  options: { includeAdvisory?: boolean } = {},
): ComponentFinding[] {
  const includeAdvisory = options.includeAdvisory ?? true;
  const findings: ComponentFinding[] = [];
  const participants = Array.isArray(sequence.participants) ? sequence.participants : [];
  const items = Array.isArray(sequence.items) ? sequence.items : [];

  if (participants.length === 0) {
    findings.push({
      rule: "sequence.empty-participants",
      severity: "error",
      problem: "Sequence diagram declares zero participants.",
      fix: "Write a complete sequence program with docs_sequence_set_program declaring every participant.",
    });
  }
  if (items.length === 0) {
    findings.push({
      rule: "sequence.empty-items",
      severity: "error",
      problem: "Sequence diagram has zero messages, fragments, or notes.",
      fix: "Add the ordered messages and returns inside seq with docs_sequence_set_program.",
    });
  }
  const styleKeys =
    sequence.style && typeof sequence.style === "object" && !Array.isArray(sequence.style)
      ? Object.keys(sequence.style as Record<string, unknown>)
      : [];
  if (styleKeys.length > 0) {
    findings.push({
      rule: "sequence.style-override",
      severity: "error",
      problem: `Sequence sets per-diagram style overrides (${styleKeys.join(", ")}), which breaks the locked Docs theme.`,
      fix: "Leave sequence style empty ({}) so every diagram inherits the locked Docs theme.",
    });
  }
  if (!includeAdvisory) return findings;

  const { messageCount, usedParticipants } = collectSequenceStats(items);
  if (participants.length > 0 && items.length > 0) {
    for (const participant of participants) {
      if (!usedParticipants.has(participant.id)) {
        const label = participant.label ?? participant.name;
        findings.push({
          rule: "sequence.unused-participant",
          severity: "warning",
          at: [participant.id],
          problem: `Participant "${label}" appears in no message or note.`,
          fix: "Remove unused participants or connect them with the messages they send or receive.",
        });
      }
    }
  }
  if (participants.length > SEQUENCE_PARTICIPANT_CAP) {
    findings.push({
      rule: "sequence.participant-cap",
      severity: "warning",
      problem: `Sequence has ${participants.length} participants (recommended max ${SEQUENCE_PARTICIPANT_CAP}).`,
      fix: "Split a wide interaction into two focused sequence blocks or omit passive intermediaries.",
    });
  }
  if (messageCount > SEQUENCE_MESSAGE_CAP) {
    findings.push({
      rule: "sequence.message-cap",
      severity: "warning",
      problem: `Sequence has ${messageCount} messages (recommended max ${SEQUENCE_MESSAGE_CAP}).`,
      fix: "Split a long flow into two bounded sequence blocks.",
    });
  }
  return findings;
}

/**
 * Findings that fail a write or a check: errors only, as the canvas package's
 * own commit gate blocks (`blockingDiagnostics`). A warning advises: the board
 * rules family-limit, entity-row-budget, self-loop-clearance and
 * cardinality-end report in `docs_check` and never refuse a board.
 */
export const blockingFindings = (findings: readonly ComponentFinding[]): ComponentFinding[] =>
  findings.filter((finding) => finding.severity === "error");

/** The program text of a saved sequence, as `setProgram` would read it back. */
export const sequenceProgram = (sequence: SequenceDocument): string => serializeSequenceProgram(sequence);

/** A rendered image for a tool result: PNG bytes as base64. */
export const RenderedImage = Schema.Struct({
  data: Schema.mutableKey(Schema.String),
  mimeType: Schema.mutableKey(Schema.Literal("image/png")),
  width: Schema.mutableKey(Schema.Number),
  height: Schema.mutableKey(Schema.Number)
})
export type RenderedImage = typeof RenderedImage.Type

/**
 * The SVG paints with CSS variables and their fallbacks, as in `var(--seq-bg, var(--ds-color-surface-page, #fdfdfd))`,
 * so a page theme can restyle it. A rasterizer has no page, so each variable takes its fallback, innermost first.
 */
function resolveCssVariables(svg: string): string {
  let out = svg;
  for (let previous = ""; previous !== out;) {
    previous = out;
    out = out.replace(/var\(--[\w-]+\s*,\s*([^()]*)\)/g, (_, fallback: string) => fallback.trim());
  }
  return out;
}

let resvg: Promise<typeof ResvgClass> | undefined;
/**
 * resvg is a native module, and the supervisor bundles the managed runtime into one JavaScript file, which
 * cannot hold it. So it loads at run time from the docs-server package: the managed runtime names the
 * docs-mcp package root in CODECAINE_DOCS_PACKAGE_ROOT, and an unbundled server resolves from this file.
 */
function loadResvg(): Promise<typeof ResvgClass> {
  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const from = packageRoot ? join(packageRoot, "..", "docs-server", "src") : import.meta.dir;
  resvg ??= import(Bun.resolveSync("@resvg/resvg-js", from)).then((module) => module.Resvg as typeof ResvgClass);
  return resvg;
}

/** The longest edge of a sequence image. Vision models scale larger images down to about this size. */
export const SEQUENCE_IMAGE_MAX_EDGE = 1568;
/** The largest PNG a tool result carries. Model image limits sit near 5 MB, and base64 adds a third. */
export const SEQUENCE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

// Stays async: a CPU render with no failure of its own; an MCP tool awaits it.
/**
 * Render a saved sequence to a PNG that a tool result carries as image content, so an
 * agent on any machine sees the diagram. A small diagram scales up to 2x for legibility,
 * the longest edge stays at or below SEQUENCE_IMAGE_MAX_EDGE, and a PNG above
 * SEQUENCE_IMAGE_MAX_BYTES renders again at half the size until it fits.
 */
export async function renderSequencePng(sequence: SequenceDocument): Promise<RenderedImage> {
  const Resvg = await loadResvg();
  const svg = resolveCssVariables(renderSequenceSvgString(sequence));
  const options = { font: { loadSystemFonts: true, defaultFontFamily: "Helvetica", sansSerifFamily: "Helvetica" } };
  const natural = new Resvg(svg, options);
  let zoom = Math.min(2, SEQUENCE_IMAGE_MAX_EDGE / Math.max(natural.width, natural.height, 1));
  for (;;) {
    const rendered = new Resvg(svg, { ...options, fitTo: { mode: "zoom", value: zoom } }).render();
    const png = rendered.asPng();
    if (png.byteLength <= SEQUENCE_IMAGE_MAX_BYTES || zoom < 0.1) {
      return { data: Buffer.from(png).toString("base64"), mimeType: "image/png", width: rendered.width, height: rendered.height };
    }
    zoom /= 2;
  }
}

// Stays async: one atomicWriteFile call; its I/O error rejects unchanged.
/**
 * Render a saved sequence to an SVG file the server owns, outside the docs
 * root so no render becomes a corpus asset. The path is stable for a docs
 * root and sidecar, and each edit overwrites it.
 */
export async function renderSequenceSvgFile(
  docsRoot: string,
  sequenceRelPath: string,
  sequence: SequenceDocument,
): Promise<string> {
  const root = createHash("sha256").update(docsRoot).digest("hex").slice(0, 16);
  const path = join(tmpdir(), "codecaine-docs-renders", root, sequenceRelPath.replace(/\.json$/, ".svg"));
  // A reader can open the file during the next edit, so it never sees a partial render.
  await atomicWriteFile(path, renderSequenceSvgString(sequence));
  return path;
}
