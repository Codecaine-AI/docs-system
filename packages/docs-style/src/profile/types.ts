import { Schema } from "effect"

/**
 * The shape of the STE profile data. The data itself lives in the sibling files; rules read it
 * through src/profile/index.ts. This data is the single source of truth for STE vocabulary and limits.
 */

/** The numeric limits of the profile. */
export const Thresholds = Schema.Struct({
  /** STE 5.1: words in one instruction. */
  proceduralSentenceWords: Schema.mutableKey(Schema.Number),
  /** STE 6.3: words in one descriptive sentence. */
  descriptiveSentenceWords: Schema.mutableKey(Schema.Number),
  /** STE 6.6, tightened: sentences in one paragraph block. */
  paragraphSentences: Schema.mutableKey(Schema.Number),
  /** The paragraph must exceed both limits to warrant a split. */
  paragraphWords: Schema.mutableKey(Schema.Number),
  /** STE 2.1: nouns in one cluster. A registered multi-word technical noun counts as one. */
  nounClusterNouns: Schema.mutableKey(Schema.Number),
  /** Guardrail: the most of its words a rewrite may remove, as a fraction (0.2 = 20%). */
  shrinkLimit: Schema.mutableKey(Schema.Number),
  /** Pilot metric: the human rejection rate above which the guardrails must tighten. */
  rewriteRejectLimit: Schema.mutableKey(Schema.Number)
})
export type Thresholds = typeof Thresholds.Type

/**
 * - autofix: a 1:1 swap that cannot change meaning. A lint applies it with no review.
 * - pos: a swap that is safe only for one part of speech. A lint applies it only when the tagger agrees.
 * - flag: a suggestion. A person or the rewrite model picks the fix.
 */
export const ReplacementTier = Schema.Literals(["autofix", "pos", "flag"])
export type ReplacementTier = typeof ReplacementTier.Type

export const PartOfSpeech = Schema.Literals(["verb", "noun", "adjective", "adverb"])
export type PartOfSpeech = typeof PartOfSpeech.Type

/**
 * Which corpora a deny-list row or a naming group applies to. Without a scope, it applies to
 * every corpus, as the rows from public style guides do.
 * - house: the owner's own spelling and phrasing habits, such as "subagent" to "sub-agent". They
 *   hold in every corpus the owner writes, so they apply everywhere too.
 * - docs-system: docs-system product vocabulary and naming decisions, such as "page" over "doc".
 *   They apply only to the docs-system corpus, because other corpora use these words in other
 *   senses, such as Discord threads and single-thread CPU work.
 */
export const ProfileScope = Schema.Literals(["house", "docs-system"])
export type ProfileScope = typeof ProfileScope.Type

/** One row of the deny list. Words that are not on the deny list are always allowed. */
export const Replacement = Schema.Struct({
  /** The word or phrase to find, lowercase, as written in prose. */
  find: Schema.mutableKey(Schema.String),
  /**
   * What to write instead. "" means delete it (filler). Several options are joined with " | ",
   * and a row with options is never autofixed.
   */
  replace: Schema.mutableKey(Schema.String),
  tier: Schema.mutableKey(ReplacementTier),
  /** For tier "pos": the part of speech the swap applies to. */
  pos: Schema.mutableKey(Schema.optionalKey(PartOfSpeech)),
  /** For example "wordy phrase", "simple word", "filler", "naming", "Latin abbreviation". */
  category: Schema.mutableKey(Schema.String),
  note: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Where the row comes from: public style guides, the owner's own habits, or the filler list. */
  origin: Schema.mutableKey(Schema.Literals(["style-guides", "habit", "filler"])),
  /** Which corpora the row applies to. Omitted: every corpus. */
  scope: Schema.mutableKey(Schema.optionalKey(ProfileScope)),
  /**
   * Corpora that keep the word as their own term, as project names. The row never applies there,
   * so it neither flags nor swaps the word: network-setup uses "purchased" as an equipment status.
   */
  skipCorpora: Schema.mutableKey(Schema.optionalKey(Schema.Array(Schema.String)))
})
export type Replacement = typeof Replacement.Type

/** One concept with one name. The one-name rule flags a page that uses two names from a group. */
export const NamingGroup = Schema.Struct({
  concept: Schema.mutableKey(Schema.String),
  /** The name to use in prose. */
  use: Schema.mutableKey(Schema.String),
  /** Other names for the same concept, lowercase. */
  avoid: Schema.mutableKey(Schema.Array(Schema.String)),
  note: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Which corpora the group applies to. Omitted: every corpus. */
  scope: Schema.mutableKey(Schema.optionalKey(ProfileScope))
})
export type NamingGroup = typeof NamingGroup.Type

/** The deny-list rows and naming groups that apply to one corpus (see profileFor). */
export const CorpusProfile = Schema.Struct({
  replacements: Schema.mutableKey(Schema.Array(Replacement)),
  namingCanon: Schema.mutableKey(Schema.Array(NamingGroup))
})
export type CorpusProfile = typeof CorpusProfile.Type

/**
 * A page section that no tier may change: its heading plus everything after it, up to the next
 * heading of the same or a higher level. The heading "*" stands for the whole page.
 */
export const ExemptSection = Schema.Struct({
  /** The bundle path relative to the docs root, such as "00-foundation/00-manifesto". */
  page: Schema.mutableKey(Schema.String),
  heading: Schema.mutableKey(Schema.String),
  reason: Schema.mutableKey(Schema.String),
  /** The corpus the page is in, as a project name. Omitted: the page at this path in every corpus. */
  corpus: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ExemptSection = typeof ExemptSection.Type

/** A whole corpus that some or all tiers skip. */
export const CorpusExemption = Schema.Struct({
  /** The project name, such as "Personal Site Writing". */
  corpus: Schema.mutableKey(Schema.String),
  /**
   * - all: no tier reads or changes the corpus.
   * - rewrite: Tier 3 skips the corpus. Tier 1 and Tier 2 still run, and autofix still applies.
   */
  tiers: Schema.mutableKey(Schema.Literals(["all", "rewrite"])),
  reason: Schema.mutableKey(Schema.String)
})
export type CorpusExemption = typeof CorpusExemption.Type

/** The exemptions that apply to one corpus (see exemptionsFor). */
export const CorpusExemptions = Schema.Struct({
  /** Set when the whole corpus skips some or all tiers. */
  corpus: Schema.mutableKey(Schema.optionalKey(CorpusExemption)),
  sections: Schema.mutableKey(Schema.Array(ExemptSection))
})
export type CorpusExemptions = typeof CorpusExemptions.Type

/** A technical noun or verb: allowed vocabulary on top of the STE approved words. */
export const Term = Schema.Struct({
  /** Lowercase. A multi-word technical noun counts as one noun in the noun-cluster rule. */
  term: Schema.mutableKey(Schema.String),
  meaning: Schema.mutableKey(Schema.String)
})
export type Term = typeof Term.Type

/** A modal verb the profile replaces with "must" or "can". */
export const ModalRule = Schema.Struct({
  word: Schema.mutableKey(Schema.String),
  use: Schema.mutableKey(Schema.String),
  note: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ModalRule = typeof ModalRule.Type
