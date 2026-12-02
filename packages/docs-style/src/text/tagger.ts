/**
 * Part-of-speech tagging with wink-nlp (Universal POS tags: NOUN, VERB, AUX, ADJ, PROPN, ...).
 * Input is proseText output, so each code or reference span is one "\u0000" character. Each span
 * becomes one token with pos "PROPN" and code: true, which keeps it one noun-like unit.
 *
 * Known quirk: wink tags a participle after "be" as ADJ ("is validated" -> AUX ADJ). Rules that
 * look for the passive must accept ADJ tokens that end in -ed or -en, or that are irregular
 * participles.
 */
import winkNLP from "wink-nlp";
import model from "wink-eng-lite-web-model";
import { Schema } from "effect"

const nlp = winkNLP(model);
const its = nlp.its;
const CODE = "CODESPAN";
const MASKED_CODE = ` ${CODE} `;
const CODE_EXPANSION = MASKED_CODE.length - 1;

export const Token = Schema.Struct({
  text: Schema.mutableKey(Schema.String),
  /** Universal POS tag. */
  pos: Schema.mutableKey(Schema.String),
  /** Lowercase base form, such as "be" for "is". */
  lemma: Schema.mutableKey(Schema.String),
  /** Character offsets into the input text. */
  start: Schema.mutableKey(Schema.Number),
  end: Schema.mutableKey(Schema.Number),
  /** True for a token that stands for a code or reference span. */
  code: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type Token = typeof Token.Type

export function tag(text: string): Token[] {
  const codeOffsets = new Map<number, number>();
  const masked = text.replace(/\u0000/g, (_span, start: number) => {
    codeOffsets.set(start + codeOffsets.size * CODE_EXPANSION + 1, start);
    return MASKED_CODE;
  });
  const doc = nlp.readDoc(masked);
  const values = doc.tokens().out(its.value) as string[];
  const tags = doc.tokens().out(its.pos) as string[];
  // wink's typings do not accept its.lemma in out(), but the lite model supports it.
  const lemmas = doc.tokens().out(its.lemma as never) as unknown as string[];
  const tokens: Token[] = [];
  // Match token values in the masked text, where only the inserted positions stand for code.
  let cursor = 0;
  let expansion = 0;
  values.forEach((value, i) => {
    const at = masked.indexOf(value, cursor);
    if (at === -1) return;
    cursor = at + value.length;
    const codeStart = codeOffsets.get(at);
    if (codeStart !== undefined) {
      tokens.push({ text: "\u0000", pos: "PROPN", lemma: "\u0000", start: codeStart, end: codeStart + 1, code: true });
      expansion += CODE_EXPANSION;
      return;
    }
    const start = at - expansion;
    tokens.push({ text: value, pos: tags[i] ?? "X", lemma: (lemmas[i] ?? value).toLowerCase(), start, end: start + value.length });
  });
  return tokens;
}
