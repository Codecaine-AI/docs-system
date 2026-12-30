/** Flag lengthy paragraphs without penalizing a series of short sentences. */
import { wordCount } from "@codecaine-ai/docs-model/writing/prose";
import { thresholds } from "../../profile";
import { authoredProse, sentences } from "../../text";
import type { StyleRule } from "../../types";

export const paragraphLengthRule: StyleRule = {
  id: "ste.paragraph-length",
  layer: "structure",
  // Restructuring a paragraph needs judgment, so a person does it. The finding stays a finding.
  rewrite: "none",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  summary: `Paragraphs with more than ${thresholds.paragraphSentences} sentences and more than ${thresholds.paragraphWords} words.`,
  hint: `Split the paragraph by topic. Keep every fact and condition.`,
  detect(context) {
    const limit = thresholds.paragraphSentences;
    return authoredProse(context).flatMap((field) => {
      if (!field.paragraph) return [];
      const count = sentences(field.text).length;
      const words = wordCount(field.text);
      if (count <= limit || words <= thresholds.paragraphWords) return [];
      return [
        {
          ...(field.blockId === undefined ? {} : { blockId: field.blockId }),
          field: field.field,
          message: `Paragraph has ${count} sentences and ${words} words. Split paragraphs over ${limit} sentences and ${thresholds.paragraphWords} words.`,
          evidence: field.text,
        },
      ];
    });
  },
};
