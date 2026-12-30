/**
 * STE 5.2: one action with its check and stop in each numbered step. Judge-only: Jev reads
 * blocks that read as instructions, either because they open with a command or because they
 * are steps: numbered items or task items.
 */
import type { DocBlock } from "@codecaine-ai/docs-model";
import { markdownSentences, nearestHeading } from "../../text/context";
import { opensWithCommand } from "../../text/imperative";
import { blockMarkdown, proseText, sentences } from "../../text";
import type { StyleRule } from "../../types";

/** A numbered step or a task item (`- [ ]` / `- [x]`): one unit the reader does. */
const numbered = (block: DocBlock | undefined) =>
  block?.type === "list-item" && (block.props.ordered === true || typeof block.props.checked === "boolean");
/** A block whose text is all bold is a label for the bullets under it, not an instruction. */
const label = (block: DocBlock | undefined) => !!block?.text?.length && block.text.every((span) => span.attributes?.bold || !span.insert.trim());

export const oneInstructionRule: StyleRule = {
  id: "ste.one-instruction",
  layer: "structure",
  // R1 found 20% of its rewrites bad. The finding stays for a person in the editor phase.
  rewrite: "none",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  summary: "One action per sentence or numbered step, with its check and stop (STE 5.2).",
  hint: "Give each instruction its own sentence, in the order the reader does them. Keep a numbered step with its check and stop.",
  judge: {
    appliesTo: ["list-item", "paragraph"],
    select: (doc, id) => {
      const block = doc.blocks[id];
      if (label(block)) return false;
      if (numbered(block)) return true;
      const first = sentences(proseText(block?.text))[0];
      return first !== undefined && opensWithCommand(first);
    },
    // Keep the step together so the judge can relate a check or stop to its action.
    state: (doc, id) => {
      const markdown = blockMarkdown(doc.blocks[id]);
      return { heading: nearestHeading(doc, id), step: numbered(doc.blocks[id]) ? [markdown] : markdownSentences(markdown) };
    },
    // Calibrated on 10 pages. Asked about the whole block, Jev flagged blocks of one-command
    // sentences and commands with several objects (AUC 0.70). Asked per sentence, with the
    // several-objects case named, it separates (AUC 0.98 on the 4 calibration pages).
    question: "Does any one sentence in `step` tell the reader to do two separate actions, each with its own verb? One verb with several objects is one action. A numbered step may include its related check and stop in separate sentences. Count those together as one action.",
    threshold: 0.75,
    message: "A sentence or numbered step gives unrelated instructions.",
  },
};
