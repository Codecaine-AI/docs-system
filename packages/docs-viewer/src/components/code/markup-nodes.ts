import type { Html } from "@effect/ui/html";
import type { DocNode } from "../../effect-ui/view";

// The code surfaces build their lines as HTML strings: highlight.js output
// (highlight.ts), the wrap points of a read line (wrap-points.ts) and the
// pseudocode rows (pseudocode/descriptor.ts). Effect UI has no raw HTML, so
// this turns that markup into nodes with the same DOM. It reads only the small
// vocabulary those generators write; any other tag stays as escaped text.

/** The tags the generators write. */
const TAGS = new Set(["span", "div", "wbr", "code"]);
const VOID = new Set(["wbr"]);

const TOKEN = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'=<>/]+(?:="[^"]*")?)*)\s*\/?>/g;
const ATTR = /([^\s"'=<>/]+)(?:="([^"]*)")?/g;
const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text of an HTML text run, with its entities decoded. */
const decodeEntities = (text: string): string =>
  text.includes("&")
    ? text.replace(ENTITY, (whole, name: string) => {
      if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
      if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
      return NAMED[name] ?? whole;
    })
    : text;

type Frame<M> = { readonly tag: string; readonly attrs: Record<string, string>; readonly children: Array<DocNode<M>> };

const attrsOf = (source: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(ATTR)) attrs[match[1] ?? ""] = decodeEntities(match[2] ?? "");
  return attrs;
};

/**
 * The nodes of a generated HTML string, such as one highlighted code line.
 * The children are static inline content, so they take no keys.
 */
export const MarkupNodes = <M>(h: Html.H<M>, html: string): Array<DocNode<M>> => {
  const root: Frame<M> = { tag: "", attrs: {}, children: [] };
  const stack: Array<Frame<M>> = [root];
  const top = () => stack[stack.length - 1] ?? root;
  const close = () => {
    const frame = stack.pop();
    if (frame === undefined || frame === root) return;
    top().children.push(h.el(frame.tag).attrs(frame.attrs).children(...frame.children));
  };
  let last = 0;
  for (const match of html.matchAll(TOKEN)) {
    const [whole, slash, rawTag = "", rawAttrs = ""] = match;
    const tag = rawTag.toLowerCase();
    if (match.index > last) top().children.push(decodeEntities(html.slice(last, match.index)));
    last = match.index + whole.length;
    if (!TAGS.has(tag)) {
      top().children.push(whole);
    } else if (slash) {
      // Close up to the matching open tag. A stray close tag is dropped, as a parser does.
      if (stack.some((frame, index) => index > 0 && frame.tag === tag)) {
        while (top().tag !== tag) close();
        close();
      }
    } else if (VOID.has(tag)) {
      top().children.push(h.el(tag).attrs(attrsOf(rawAttrs)));
    } else {
      stack.push({ tag, attrs: attrsOf(rawAttrs), children: [] });
    }
  }
  if (last < html.length) top().children.push(decodeEntities(html.slice(last)));
  while (stack.length > 1) close();
  return root.children;
};
