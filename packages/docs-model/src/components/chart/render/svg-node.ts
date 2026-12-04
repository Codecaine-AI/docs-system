/**
 * A plain SVG element tree. The chart renderer builds it with no DOM, so a
 * server, a static export and the viewer can all use the same output.
 */
export type SvgNode = {
  tag: string;
  attrs: Readonly<Record<string, string | number>>;
  children: readonly (SvgNode | string)[];
};

export function svg(
  tag: string,
  attrs: Readonly<Record<string, string | number | undefined>> = {},
  children: readonly (SvgNode | string)[] = [],
): SvgNode {
  const clean: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined) clean[key] = value;
  }
  return { tag, attrs: clean, children };
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

/** Serializes the tree to SVG markup. Text and attribute values are escaped. */
export function svgToString(node: SvgNode): string {
  const attrs = Object.entries(node.attrs)
    .map(([key, value]) => ` ${key}="${escapeAttr(String(value))}"`)
    .join("");
  const root = node.tag === "svg" && !("xmlns" in node.attrs) ? ' xmlns="http://www.w3.org/2000/svg"' : "";
  if (node.children.length === 0) return `<${node.tag}${root}${attrs}/>`;
  const inner = node.children.map((child) => (typeof child === "string" ? escapeText(child) : svgToString(child))).join("");
  return `<${node.tag}${root}${attrs}>${inner}</${node.tag}>`;
}
