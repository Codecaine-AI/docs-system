/**
 * What no tier may change. exemptionsFor (corpus.ts) picks the entries for one corpus.
 * - exemptSections: pages and sections. Each one is a deliberate example of bad writing, where a
 *   fix would destroy the example, or a page where pilot rewrites did not help. An entry with a
 *   corpus applies only there. Page paths repeat across corpora, so tag every new entry.
 * - exemptCorpora: whole corpora that some or all tiers skip.
 */
import type { CorpusExemption, ExemptSection } from "./types";

export const exemptSections: readonly ExemptSection[] = [
  {
    corpus: "docs-system",
    page: "00-foundation/00-manifesto",
    heading: "*",
    reason: "Personal voice. Its real problems are typos, which need a person.",
  },
  {
    corpus: "docs-system",
    page: "10-system-design/10-doc-standards/60-lints-and-checks/10-style-enforcement",
    heading: "*",
    reason: "The design of this sweep: it names and quotes the patterns the rules flag.",
  },
];

export const exemptCorpora: readonly CorpusExemption[] = [
  { corpus: "Personal Site Writing", tiers: "all", reason: "Personal voice." },
];
