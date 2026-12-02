// generated from src/components/stack/StackDocsBlock.tsx@23b1a8cdef946aa7a9aeed4945d8b78bf3037a31631663f1d9022277c5696b7c
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { StackBoundary, StackNode } from "@codecaine-ai/docs-model"
import { monoBreaks } from "../mono-breaks"
import { chipKind } from "../typed-chip"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

const STACK_STYLE = `
[data-stack]{--stack-ink:var(--docs-stack-ink,var(--docs-ink,#1f1f1f));--stack-muted:var(--docs-stack-muted,var(--docs-muted,#666562));--stack-text:var(--docs-stack-detail,var(--docs-text,#2a2a2a));--stack-page:var(--docs-page,#fdfdfd);--stack-card:var(--docs-stack-card-bg,var(--docs-page,#fdfdfd));--stack-base:var(--stack-page);--stack-t1:7%;--stack-t2:10.5%;--stack-t3:14%;--stack-chip-mix:16%;--stack-arrow:var(--docs-stack-arrow,var(--docs-muted,#666562));--stack-boundary:var(--docs-stack-boundary,var(--docs-muted,#666562));--stack-gap:var(--docs-stack-gap,12px);--stack-radius:var(--docs-stack-radius,var(--radius,2px));--stack-arrow-x:var(--ds-space-5);--stack-sans:var(--font-tx02,ui-sans-serif,system-ui,sans-serif);--stack-mono:var(--docs-font-code,ui-monospace,monospace);display:flex;flex-direction:column;width:fit-content;max-width:100%;margin:0;font-family:var(--stack-sans);color:var(--stack-ink)}
:is(.dark,[data-theme="dark"]) [data-stack]{--stack-card:var(--docs-stack-card-bg,color-mix(in srgb,var(--stack-ink) 7%,var(--docs-panel,#151b23)));--stack-t1:10%;--stack-t2:15%;--stack-t3:20%;--stack-chip-mix:20%}
[data-stack] [data-color="blue"]{--stack-c:var(--docs-stack-blue,var(--docs-cat-1,#0b6e99))}
[data-stack] [data-color="green"]{--stack-c:var(--docs-stack-green,var(--docs-cat-3,#26744f))}
[data-stack] [data-color="orange"]{--stack-c:var(--docs-stack-orange,var(--docs-cat-4,#805f01))}
[data-stack] [data-color="yellow"]{--stack-c:var(--docs-stack-yellow,var(--docs-cat-4,#805f01))}
[data-stack] [data-color="purple"]{--stack-c:var(--docs-stack-purple,var(--docs-cat-5,#6940a5))}
[data-stack] [data-color="red"]{--stack-c:var(--docs-stack-red,var(--docs-cat-6,#ad1a72))}
[data-stack] [data-color="pink"]{--stack-c:var(--docs-stack-pink,var(--docs-cat-6,#ad1a72))}
[data-stack] [data-color="gray"]{--stack-c:var(--docs-stack-gray,var(--stack-muted))}
[data-stack-group]{--stack-layer:var(--stack-c);--stack-body:color-mix(in srgb,var(--stack-c) var(--stack-t1),var(--stack-base));--stack-chip:color-mix(in srgb,var(--stack-c) var(--stack-chip-mix),var(--stack-body));--stack-line:color-mix(in srgb,var(--stack-c) 50%,transparent);min-width:0;overflow:hidden;background:var(--stack-body);border:var(--ds-border-width-hairline) solid var(--stack-line);border-radius:var(--stack-radius)}
[data-stack-group] [data-stack-group]{--stack-body:color-mix(in srgb,var(--stack-c) var(--stack-t2),var(--stack-base))}
[data-stack-group] [data-stack-group] [data-stack-group]{--stack-body:color-mix(in srgb,var(--stack-c) var(--stack-t3),var(--stack-base))}
[data-stack-head]{display:flex;flex-wrap:wrap;align-items:center;gap:var(--ds-space-3);min-width:0;min-height:var(--ds-space-7)}
[data-stack-chip]{display:inline-flex;flex:0 1 auto;flex-wrap:wrap;align-items:center;column-gap:var(--ds-space-1-5);min-width:0;max-width:100%;min-height:var(--ds-space-7);padding:var(--ds-space-1) 10px var(--ds-space-1) var(--ds-space-1-5);box-sizing:border-box;background:var(--stack-chip);border-right:var(--ds-border-width-hairline) solid var(--stack-line);border-bottom:var(--ds-border-width-hairline) solid var(--stack-line);border-bottom-right-radius:var(--stack-radius)}
[data-stack-tile]{display:inline-flex;flex:none;align-items:center;justify-content:center;width:var(--ds-space-4);height:var(--ds-space-4);border-radius:var(--ds-radius-base);background:var(--stack-c);color:var(--docs-tile-glyph,var(--stack-page))}
[data-stack-tile] svg{display:block;width:11px;height:11px}
[data-stack-chip-name]{font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-xs);font-weight:var(--ds-font-weight-semibold);line-height:1.4;letter-spacing:.08em;text-transform:uppercase;color:var(--stack-ink)}
[data-stack-body]{display:grid;grid-template-columns:repeat(var(--cols,1),minmax(0,1fr));column-gap:var(--stack-gap);padding:var(--stack-gap)}
[data-stack-body][data-cols="2"]{row-gap:var(--stack-gap)}
[data-stack-body]>[data-stack-uses],[data-stack-body]>[data-stack-boundary]{grid-column:1/-1}
:is([data-stack-box],[data-stack-group])+:is([data-stack-box],[data-stack-group]){margin-top:var(--stack-gap)}
[data-stack-body][data-cols="2"]>:is([data-stack-box],[data-stack-group]){margin-top:0}
[data-stack-box]{min-width:0;padding:10px var(--ds-space-3);background:var(--stack-card);border:var(--ds-border-width-hairline) solid color-mix(in srgb,var(--stack-layer,var(--stack-muted)) 55%,transparent);border-radius:var(--stack-radius)}
[data-stack-box][data-role]{padding-left:10px;border-left:var(--ds-border-width-rail) solid var(--stack-c,var(--stack-muted))}
[data-stack-head-row]{display:flex;align-items:baseline;justify-content:space-between;column-gap:var(--ds-space-4);min-width:0}
[data-stack-role]{flex:none;font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-sm);font-weight:var(--ds-font-weight-regular);line-height:1.4;color:color-mix(in srgb,var(--stack-muted) 50%,var(--stack-text))}
[data-stack-name]{min-width:0;font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-lg);font-weight:var(--ds-font-weight-semibold);line-height:1.4;color:var(--stack-ink);overflow-wrap:normal}
[data-stack-detail]{max-width:var(--ds-layout-lane-text);margin-top:var(--ds-space-0-5);font-size:var(--ds-font-size-ui-md);line-height:var(--ds-line-height-ui);color:var(--stack-text);overflow-wrap:anywhere}
[data-stack-detail-line]{display:block}
[data-stack-detail][data-mono]{font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-sm);line-height:1.6;overflow-wrap:normal}
[data-stack-detail][data-mono]>[data-stack-detail-line]:not([data-prose]){color:var(--stack-muted)}
[data-stack-detail-line][data-prose]{font-family:var(--stack-sans);font-size:var(--ds-font-size-ui-md);line-height:var(--ds-line-height-ui)}
[data-stack-name][data-prose]{font-family:var(--stack-sans)}
[data-stack-code]{font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-sm);white-space:nowrap}
[data-stack-nowrap]{white-space:nowrap}
[data-stack-uses],[data-stack-boundary]{position:relative;min-width:0}
[data-stack-uses]{display:flex;align-items:center;min-height:var(--ds-space-5);padding-left:calc(var(--stack-arrow-x) + var(--ds-space-2))}
[data-stack-arrow]{position:absolute;top:0;bottom:0;left:var(--stack-arrow-x);border-left:var(--ds-border-width-ring) solid var(--stack-arrow)}
[data-stack-arrow]::after{position:absolute;bottom:1px;left:-4.5px;box-sizing:content-box;width:6px;height:6px;border-right:var(--ds-border-width-ring) solid var(--stack-arrow);border-bottom:var(--ds-border-width-ring) solid var(--stack-arrow);transform:rotate(45deg);content:""}
[data-stack-uses][data-continues] [data-stack-arrow]::after{display:none}
[data-stack-uses-label]{margin:var(--ds-space-1) 0;padding:0 var(--ds-space-1-5);font-family:var(--stack-mono);font-size:var(--ds-font-size-ui-sm);line-height:1.5;color:color-mix(in srgb,var(--stack-muted) 40%,var(--stack-text));background:var(--stack-card);border:var(--ds-border-width-hairline) solid color-mix(in srgb,var(--stack-arrow) 45%,transparent);border-radius:var(--stack-radius);overflow-wrap:normal}
[data-stack-boundary]{display:flex;flex-direction:column;row-gap:var(--ds-space-1-5);padding:var(--ds-space-2) 0 var(--ds-space-3)}
[data-stack-dash]{height:0;border-top:var(--ds-border-width-ring) dashed var(--stack-boundary)}
[data-stack-boundary][data-crossed] [data-stack-dash]{margin-left:calc(var(--stack-arrow-x) + var(--ds-space-2))}
[data-stack-rule]{margin:0 var(--ds-space-3) 0 calc(var(--stack-arrow-x) + var(--ds-space-2));font-size:var(--ds-font-size-ui-md);font-weight:var(--ds-font-weight-regular);line-height:1.4;color:var(--stack-text)}
`;

type StackProps = { nodes: StackNode[]; boundaries: StackBoundary[] };

function colorAttr(node: StackNode, isGroup: boolean): string | undefined {
  return node.color ?? (isGroup ? "gray" : undefined);
}

const hoverTitle = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" — ") || undefined;

const detailSegments = (detail: string) =>
  detail.split(/\s+·\s+/).filter(Boolean).flatMap((segment) => {
    const lead = /^(`?[^\s`,]+`?),\s+(\S.*)$/.exec(segment);
    return lead && chipKind(lead[1]!.replace(/`/g, "")) === "path" ? [lead[1]!, lead[2]!] : [segment];
  });

const isProse = (text: string) => /\s/.test(text.trim()) && !(["string", "call"] as string[]).includes(chipKind(text));

function codeWords<M>(h: Html.H<M>, text: string): View.Input<M> {
  return text.split(/(`[^`]+`)/).map((part, index) => {
    if (index % 2 === 1) return h.span.key(String(index)).attr("data-stack-code", "").children(viewChild(part.slice(1, -1)));
    return part.split(/(\S*\w-\w\S*)/).map((piece, inner) =>
      inner % 2 === 1 ? h.span.key(String(`${index}:${inner}`)).attr("data-stack-nowrap", "").children(viewChild(piece)) : piece,
    );
  });
}

const TILE_GLYPH = <M>(h: Html.H<M>) => ((
  h.svg.attr("viewBox", "0 0 24 24").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "2.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").children(h.path.attr("d", "M12 2l-8 4l8 4l8 -4l-8 -4"), h.path.attr("d", "M4 10l8 4l8 -4"), h.path.attr("d", "M4 18l8 4l8 -4"), h.path.attr("d", "M4 14l8 4l8 -4"))
))

function renderNode<M>(h: Html.H<M>, node: StackNode, renderList: (nodes: StackNode[]) => View.Input<M>): View.Input<M> {
  if (node.children && node.children.length > 0) {
    const twoColumns = node.columns === 2;
    return (
      h.section.attr("data-stack-group", "").attr("data-color", viewAria(colorAttr(node, true))).children(h.header.attr("data-stack-head", "").attr("title", viewAttr(hoverTitle(node.badge, node.detail))).children(h.span.attr("data-stack-chip", "").children(h.span.attr("data-stack-tile", "").attr("aria-hidden", "true").children(viewChild(TILE_GLYPH(h))), h.span.attr("data-stack-chip-name", "").children(viewChild(node.name)))), h.div.attr("data-stack-body", "").attr("data-cols", viewAria(twoColumns ? "2" : undefined)).style(viewStyle(twoColumns ? ({ "--cols": 2 } as Readonly<Record<string, string | number | null | undefined>>) : undefined)).children(viewChild(renderList(node.children))))
    );
  }
  return (
    h.div.attr("data-stack-box", "").attr("data-role", viewAria(node.badge ? "" : undefined)).attr("data-color", viewAria(node.badge ? colorAttr(node, false) : undefined)).attr("title", viewAttr(node.badge)).children(h.div.attr("data-stack-head-row", "").children(h.span.attr("data-stack-name", "").attr("data-prose", viewAria(isProse(node.name) ? "" : undefined)).children(viewChild(monoBreaks(node.name))), viewChild(node.badge && h.span.attr("data-stack-role", "").children(viewChild(node.badge)))), viewChild(node.detail && StackDetail(h, { detail: node.detail })))
  );
}

export const StackDetail = <M>(h: Html.H<M>, { detail }: { detail: string }) => {
  const segments = detailSegments(detail);
  if (chipKind(detail.replace(/`/g, "")) !== "path") return h.div.attr("data-stack-detail", "").children(viewChild(codeWords(h, segments.join(", "))));
  const isPath = (segment: string) => !/\s/.test(segment) && chipKind(segment.replace(/`/g, "")) === "path";
  const rest = segments.filter((segment) => !isPath(segment));
  return (
    h.div.attr("data-stack-detail", "").attr("data-mono", "").children(viewChild(segments.filter(isPath).map((segment, index) => (
        h.span.key(String(index)).attr("data-stack-detail-line", "").children(viewChild(monoBreaks(segment.replace(/`/g, ""))))
      ))), viewChild(rest.length > 0 && (
        h.span.attr("data-stack-detail-line", "").attr("data-prose", "").children(viewChild(codeWords(h, rest.join(", "))))
      )))
  );
}

export const StackBlock = <M>(h: Html.H<M>, { nodes, boundaries }: StackProps) => {
  const ruleAfter = new Map(boundaries.map((boundary) => [boundary.after, boundary.rule]));
  const renderList = (list: StackNode[]): View.Input<M> =>
    list.map((node, index) => {
      const rule = ruleAfter.get(node.name);
      const crossed = node.uses !== undefined && rule !== undefined;
      return (
        [viewChild(renderNode(h, node, renderList)), viewChild(node.uses !== undefined && !(crossed && node.uses === true) && (
            h.div.attr("data-stack-uses", "").attr("data-continues", viewAria(crossed ? "" : undefined)).children(h.span.attr("data-stack-arrow", "").attr("aria-hidden", "true"), viewChild(typeof node.uses === "string" && h.span.attr("data-stack-uses-label", "").children(viewChild(monoBreaks(node.uses.replace(/`/g, ""))))))
          )), viewChild(rule !== undefined && (
            h.div.attr("data-stack-boundary", "").attr("data-crossed", viewAria(crossed ? "" : undefined)).attr("role", "separator").attr("aria-label", viewAria(rule) as Html.Attributes["aria-label"]).children(viewChild(crossed && h.span.attr("data-stack-arrow", "").attr("aria-hidden", "true")), h.span.attr("data-stack-dash", ""), h.span.attr("data-stack-rule", "").children(viewChild(codeWords(h, rule))))
          ))].flat()
      );
    });
  return (
    h.div.attr("data-stack", "").attr("data-fam", "flow").children(h.el("style").children(viewChild(STACK_STYLE)), viewChild(renderList(nodes)))
  );
}
