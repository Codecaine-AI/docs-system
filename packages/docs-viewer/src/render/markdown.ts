import type { Html } from "@effect/ui/html";
import { urlAttributes } from "html-url-attributes";
import { find, html } from "property-information";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { rehypeHljsRoles } from "../components/code/highlight";
import type { DocNode, DocView } from "../effect-ui/view";
import { rehypeInlineCodeChips } from "./rehype-inline-code-chips";

// Markdown string -> view nodes, for markdown-projected block content (callout
// bodies and the adapted MDX blocks). It runs the pipeline the React renderer
// ran through react-markdown: remark-parse, remark-gfm, remark-rehype, then
// the same rehype plugins, and draws the resulting hast tree with `h`.
//
// - rehype-highlight tokenizes fenced code; rehypeHljsRoles then adds the same
//   role classes (hljs-control / hljs-type / hljs-null) the `code` block gets
//   from highlight.ts, so fenced code colors identically.
// - rehypeInlineCodeChips gives inline code the same typed chip delta-span
//   code wears.
// - A fenced block is a code panel like the `code` block, so its <pre> carries
//   the same `data-code-surface` marker (the host's "code panels" setting keys
//   on it). Inline code is untouched.

/** The slice of the hast shape this module reads (no @types/hast dependency). */
type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

let processor: { parse(value: string): unknown; runSync(tree: never): unknown } | undefined;

const SAFE_PROTOCOL = /^(https?|ircs?|mailto|xmpp)$/i;

/** react-markdown's default URL transform: a URL with an unsafe protocol becomes "". */
function safeUrl(value: string): string {
  const colon = value.indexOf(":");
  const questionMark = value.indexOf("?");
  const numberSign = value.indexOf("#");
  const slash = value.indexOf("/");
  if (
    colon === -1 ||
    (slash !== -1 && colon > slash) ||
    (questionMark !== -1 && colon > questionMark) ||
    (numberSign !== -1 && colon > numberSign) ||
    SAFE_PROTOCOL.test(value.slice(0, colon))
  ) return value;
  return "";
}

const URL_ATTRIBUTES: Readonly<Record<string, ReadonlyArray<string> | null>> = urlAttributes;

/** What react-markdown did to the tree after the plugins: raw HTML becomes text, and URLs are made safe. */
function sanitize(node: HastNode): void {
  const children = node.children;
  if (!children) return;
  for (const [index, child] of children.entries()) {
    if (child.type === "raw") {
      children[index] = { type: "text", value: child.value ?? "" };
      continue;
    }
    if (child.type !== "element") continue;
    const properties = child.properties ?? {};
    for (const [name, tags] of Object.entries(URL_ATTRIBUTES)) {
      if (!Object.hasOwn(properties, name)) continue;
      if (tags === null || tags.includes(child.tagName ?? "")) properties[name] = safeUrl(String(properties[name] || ""));
    }
    sanitize(child);
  }
}

// The parsed tree of each markdown string a view drew lately. A view runs on
// every render of its component, and the React renderer parsed on every one.
const PARSED_MAX = 256;
const parsed = new Map<string, HastNode>();

function parseMarkdown(content: string): HastNode {
  const known = parsed.get(content);
  if (known !== undefined) return known;
  processor ??= unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeHighlight)
    .use(rehypeHljsRoles)
    .use(rehypeInlineCodeChips) as never;
  const active = processor as NonNullable<typeof processor>;
  const tree = active.runSync(active.parse(content) as never) as HastNode;
  sanitize(tree);
  if (parsed.size >= PARSED_MAX) {
    const oldest = parsed.keys().next();
    if (!oldest.done) parsed.delete(oldest.value);
  }
  parsed.set(content, tree);
  return tree;
}

const TABLE_ELEMENTS = new Set(["table", "tbody", "thead", "tfoot", "tr"]);
const TABLE_CELLS = new Set(["td", "th"]);
const WHITESPACE = /^[ \t\n\f\r]*$/;

/** One hast property as a DOM attribute, or `undefined` for a value that sets none. */
function attributeOf(name: string, value: unknown): readonly [string, string] | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "number" && Number.isNaN(value)) return undefined;
  const info = find(html, name);
  if (typeof value === "boolean") {
    // As React set them: a `data-` or `aria-` attribute takes the boolean as text, and any
    // other attribute is present with no value, or absent.
    if (/^(data|aria)-/.test(info.attribute)) return [info.attribute, String(value)];
    return value ? [info.attribute, ""] : undefined;
  }
  return [info.attribute, Array.isArray(value) ? value.join(info.commaSeparated ? ", " : " ") : String(value)];
}

const HastElement = <M>(h: Html.H<M>, node: HastNode): DocNode<M> => {
  const tag = node.tagName ?? "div";
  let builder = h.el(tag);
  let align: string | undefined;
  let style: string | undefined;
  for (const [name, value] of Object.entries(node.properties ?? {})) {
    if (name === "children") continue;
    const attribute = attributeOf(name, value);
    if (attribute === undefined) continue;
    // A table cell's `align` becomes its text-align style, as react-markdown rendered it.
    if (attribute[0] === "align" && TABLE_CELLS.has(tag)) align = attribute[1];
    else if (attribute[0] === "style") style = attribute[1];
    else builder = builder.attr(attribute[0], attribute[1]);
  }
  if (align !== undefined) style = style ? `${style};text-align:${align}` : `text-align:${align}`;
  if (style !== undefined) builder = builder.attr("style", style);
  if (tag === "img") builder = builder.attr("data-visual-surface", "");
  if (tag === "pre") builder = builder.attr("data-code-surface", "true");
  return builder.children(HastChildren(h, node, TABLE_ELEMENTS.has(tag)));
}

// The nodes are static content, matched by position.
const HastChildren = <M>(h: Html.H<M>, parent: HastNode, dropWhitespace: boolean): Array<DocNode<M>> => {
  const nodes: Array<DocNode<M>> = [];
  for (const child of parent.children ?? []) {
    if (child.type === "text") {
      const value = child.value ?? "";
      if (!(dropWhitespace && WHITESPACE.test(value))) nodes.push(value);
    } else if (child.type === "element") {
      nodes.push(HastElement(h, child));
    }
  }
  return nodes;
}

/** Markdown as view nodes, with the DOM the React renderer's `<ReactMarkdown>` produced. */
export const MarkdownContent = <M>(h: Html.H<M>, content: string): DocView<M> =>
  HastChildren(h, parseMarkdown(content), false);
