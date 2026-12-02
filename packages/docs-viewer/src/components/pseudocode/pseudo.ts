/**
 * Pseudocode block support.
 *
 * Two parts, both display-only (stored text and copy text are never changed):
 *  - `pseudoGrammar`: a small highlight.js grammar, registered on the
 *    pseudocode block's own highlighter instance (highlight.ts) — control words (if / else / for each /
 *    while / return), action verbs that start a step (set / add / remove),
 *    literals, calls, `.property` access, `->`, strings, numbers, and `//`
 *    comments. Plain-English words such as in, is, not, and, or and end stay
 *    plain text, and so does a file name such as `doc.json`, so only code
 *    roles take a color.
 *  - `renderPseudoLines`: each source line split into its highlighted code,
 *    its trailing `// …` comment (rendered in one aligned grid column that
 *    wraps inside the panel) and, when `diff` is set, the mark read from the
 *    leading `+` / `-` / space column.
 *
 * Diff markers are only read when the author sets `props.diff: true` — no
 * auto-detection, so a pseudocode line that starts with `-` stays literal.
 */

import type { HLJSApi, Language } from "highlight.js";
import { Schema } from "effect"

export const PSEUDO_LANGUAGE = "pseudo";

/** Control-flow words; highlight.ts tags them hljs-control (purple), like the code block's `if`. */
export const PSEUDO_CONTROL_WORDS = ["if", "else", "for", "each", "while", "return", "break", "continue", "skip", "stop", "try", "throw", "emit", "yield", "await", "then", "until", "repeat", "do", "leave"];

/**
 * Action verbs that start a step, such as "set parent to ..." or "remove every trailing slash". highlight.ts tags
 * one hljs-verb only where it starts a statement and a word follows it, so "the set of names", setParent and
 * "set = 1" stay plain. The list is the verbs climb writers start steps with, plus the guidance's own examples.
 */
export const PSEUDO_VERBS = [
  "set", "add", "append", "insert", "remove", "delete", "replace", "move", "push", "pop", "sort", "split", "join",
  "mark", "record", "read", "write", "parse", "build", "create", "update", "call", "check", "make",
];

/** File extensions that make `name.ext` a file name, which stays plain text instead of reading as `.property` access. */
const FILE_EXTENSIONS = ["json", "jsonl", "md", "mdx", "ts", "tsx", "js", "jsx", "mjs", "css", "html", "png", "svg", "yaml", "yml", "toml", "txt", "sh", "log"];

export function pseudoGrammar(hljs: HLJSApi): Language {
  return {
    name: "Pseudocode",
    aliases: ["pseudocode"],
    keywords: {
      keyword: [...PSEUDO_CONTROL_WORDS, "let", "def"],
      verb: PSEUDO_VERBS,
      // "none" and "nil" stay plain: writers use them as English, as in "when usage has none".
      literal: ["true", "false", "null"],
    },
    contains: [
      hljs.C_LINE_COMMENT_MODE,
      // A string has no escapes: in "\" the backslash is the text and the second quote ends it.
      { scope: "string", begin: /"/, end: /"/, illegal: /\n/ },
      // A file name such as doc.json or metrics.failed.json: consumed as plain text. A name followed by "(" is a
      // method call, such as response.json() or console.log(value), and the call rule below colors it.
      { match: new RegExp(`[\\w-]+(?:\\.[\\w-]+)*\\.(?:${FILE_EXTENSIONS.join("|")})\\b(?!\\()`) },
      hljs.C_NUMBER_MODE,
      { scope: "operator", match: /->|=>/ },
      // A call: a name directly followed by "(" — but never a control word (`if (x)`).
      {
        scope: "title.function",
        match: /\b(?!(?:if|while|for|return|each|not|and|or|in|is)\b)[A-Za-z_][\w]*(?=\()/,
      },
      // `.name` or `?.name` after a name or a closing bracket, never after a range's `..`. A `.name(` is a call, above.
      { scope: "property", match: /(?<=[\w)\]]\??\.)[A-Za-z_]\w*(?![\w(])/ },
    ],
  };
}

export const PseudoDiffMark = Schema.NullOr(Schema.Literals(["add", "del"]))
export type PseudoDiffMark = typeof PseudoDiffMark.Type

/** One source line, split for the block's row grid. Every field is escaped or highlighted HTML. */
export const PseudoLine = Schema.Struct({
  /** Diff mark when `diff` is on and the line starts with `+` / `-`; else null. */
  mark: Schema.mutableKey(PseudoDiffMark),
  /** The line's code with its indent, highlighted; a comment-only line keeps its comment here. */
  code: Schema.mutableKey(Schema.String),
  /** The trailing `// …` comment, escaped, for the aligned comment column; null when there is none. */
  comment: Schema.mutableKey(Schema.NullOr(Schema.String))
})
export type PseudoLine = typeof PseudoLine.Type

/**
 * Split a line into its code and its TRAILING `//` comment. A `//` inside a
 * double-quoted string is not a comment. Strings have no escapes, as in the
 * grammar, so `"\"` is a whole string. A line that is only a comment keeps
 * it inline (comment === null) so it highlights in place.
 */
export function splitTrailingComment(line: string): { code: string; comment: string | null } {
  let inString = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') inString = !inString;
    else if (!inString && char === "/" && line[index + 1] === "/") {
      const code = line.slice(0, index).trimEnd();
      if (!code.trim()) return { code: line, comment: null };
      return { code, comment: line.slice(index) };
    }
  }
  return { code: line, comment: null };
}

/** Reads the leading diff column: `+` added, `-` removed, one space (or nothing) unchanged. */
function parseDiffMark(line: string): { mark: PseudoDiffMark; rest: string } {
  const first = line[0];
  if (first === "+") return { mark: "add", rest: line.slice(1) };
  if (first === "-") return { mark: "del", rest: line.slice(1) };
  if (first === " ") return { mark: null, rest: line.slice(1) };
  return { mark: null, rest: line };
}

/**
 * One entry per source line (always `code.split("\n").length`). Without
 * `diff` every character of the line stays in `code` + `comment`; with it the
 * first column is read as the diff mark and dropped. `highlight` turns one
 * code fragment into escaped token HTML; `escape` escapes plain text.
 */
export function renderPseudoLines(
  code: string,
  options: { diff: boolean; highlight: (fragment: string) => string; escape: (text: string) => string },
): PseudoLine[] {
  return code.split("\n").map((raw) => {
    const { mark, rest } = options.diff ? parseDiffMark(raw) : { mark: null, rest: raw };
    const split = splitTrailingComment(rest);
    return {
      mark,
      code: split.code ? options.highlight(split.code) : "",
      comment: split.comment === null ? null : options.escape(split.comment),
    };
  });
}
