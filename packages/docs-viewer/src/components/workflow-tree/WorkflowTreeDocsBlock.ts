import type { Html } from "@effect/ui/html";
import type { DocNode } from "../../effect-ui/view";
import { SyncDisclosureExpanded } from "../disclosure";
import {
  layoutWorkflowTree,
  type WorkflowTreeCurve,
  type WorkflowTreeLine,
  type WorkflowTreeProps,
  type WorkflowTreeRow,
} from "./layout";

export const WORKFLOW_TREE_LABEL = "Workflow tree";
export const WORKFLOW_TREE_AGENT_DESCRIPTION =
  "A workflow tree: work that forks into parallel lanes and merges back, read top-down. A lane graph at the left draws the trunk and its branch lanes with curved forks and merges; one row per node sits to its right, indented one step per branch depth. A closed row shows its title alone; a row with points opens to an indented bullet list. A planned node is hollow on a dashed line, a dropped lane is grey and ends in a stub, and the active row is highlighted.";

/**
 * Rail geometry in px (the prototype's tokens: rail pad and lane pitch
 * --ds-space-5, dot radius --ds-space-1-5, indent --ds-space-4). The rail is
 * drawn per row, so its numbers live here and the stylesheet only paints.
 */
export const WT = {
  pad: 20,
  pitch: 20,
  /** The fixed top zone of every row: dots and curves stay inside it. */
  zone: 32,
  dotY: 16,
  r: 6,
  indent: 16,
  /** Stub: the dead-end cap sits this far below the dot's edge. */
  cap: 8,
  leaderGap: 4,
  endR: 4,
  endGap: 8,
} as const;

/** One hue per lane, trunk first: green, blue, violet, orange, teal, pink. */
const PALETTE_SIZE = 6;

export const laneX = (lane: number) => WT.pad + lane * WT.pitch;
export const railWidth = (laneCount: number) => WT.pad * 2 + WT.pitch * (Math.max(laneCount, 1) - 1);

/**
 * The approved prototype look ("titles only"), mapped onto the docs
 * role tokens: lane hues read --docs-c-<hue>-solid/-soft, neutrals read
 * --docs-ink/-muted/-faint/-panel/-rule/-border-strong/-hover. Every value
 * has the light literal as its fallback, and the dark scope restates the
 * fallbacks, so the block paints without the workbench stylesheet.
 *
 * A row is a grid of [rail cell | content]. In the rail cell, straight lane
 * lines are spans that stretch to the row's full height; dots, curves, the
 * stub and the barbell leader sit in a small svg pinned to the row's 32px top
 * zone. So the graph stays joined with no script while rows open and grow.
 * A row with points is a native <details>; it opens over 200ms where
 * ::details-content and interpolate-size exist, and instantly elsewhere.
 */
const WORKFLOW_TREE_STYLE = `
[data-workflow-tree]{--wt-panel:var(--docs-panel,#f8f8f7);--wt-rule:var(--docs-rule,#e6e5e3);--wt-strong:var(--docs-border-strong,color-mix(in srgb,#e6e5e3 70%,#9b9a97 30%));--wt-ink:var(--docs-ink,#1f1f1f);--wt-text:var(--docs-text,#2a2a2a);--wt-muted:var(--docs-muted,#666562);--wt-faint:var(--docs-faint,#9b9a97);--wt-secondary:var(--docs-text-secondary,color-mix(in srgb,#2a2a2a 84%,transparent));--wt-hover:var(--docs-hover,color-mix(in srgb,#1f1f1f 6%,#f8f8f7));--wt-focus:var(--docs-focus-ring,#0078df);--wt-line:var(--ds-border-width-focus,2px);--wt-indent:var(--ds-space-4,16px);--wt-bullet:var(--ds-space-1,4px);--wt-title-line:20px;--wt-point-size:var(--ds-font-size-ui-sm,13px);--wt-point-line:calc(var(--wt-point-size) * var(--ds-line-height-ui,1.5));--wt-fold:calc(var(--ds-motion-duration-base,150ms) * 4 / 3);--wt-fold-easing:var(--ds-motion-easing-swap,cubic-bezier(.2,0,0,1));--wt-lit:var(--ds-motion-duration-base,150ms);--wt-lit-easing:var(--ds-motion-easing-out,cubic-bezier(0,0,.2,1));box-sizing:border-box;width:100%;min-width:0;margin:0;overflow:hidden;font-family:var(--docs-font-body,var(--ds-font-family-sans,ui-sans-serif,system-ui,sans-serif));font-size:var(--ds-font-size-ui-md,13.5px);line-height:var(--ds-line-height-ui,1.5);color:var(--wt-text);background:var(--wt-panel);border:var(--ds-border-width-hairline,1px) solid var(--wt-rule);border-radius:var(--ds-radius-base,2px)}
:is(.dark,[data-theme="dark"]) [data-workflow-tree]{--wt-panel:var(--docs-panel,#151b23);--wt-rule:var(--docs-rule,#3d444d);--wt-strong:var(--docs-border-strong,color-mix(in srgb,#3d444d 70%,#656c76 30%));--wt-ink:var(--docs-ink,#f0f6fc);--wt-text:var(--docs-text,#d1d9e0);--wt-muted:var(--docs-muted,#9198a1);--wt-faint:var(--docs-faint,#656c76);--wt-secondary:var(--docs-text-secondary,color-mix(in srgb,#d1d9e0 84%,transparent));--wt-hover:var(--docs-hover,color-mix(in srgb,#f0f6fc 6%,#151b23))}
[data-workflow-tree] [data-wt-c="0"]{--lane:var(--docs-c-green-solid,#287c55);--lane-soft:var(--docs-c-green-soft,#e2efe6)}
[data-workflow-tree] [data-wt-c="1"]{--lane:var(--docs-c-blue-solid,#0b6e99);--lane-soft:var(--docs-c-blue-soft,#ddebf1)}
[data-workflow-tree] [data-wt-c="2"]{--lane:var(--docs-c-violet-solid,#6940a5);--lane-soft:var(--docs-c-violet-soft,#eae4f2)}
[data-workflow-tree] [data-wt-c="3"]{--lane:var(--docs-c-orange-solid,#d9730d);--lane-soft:var(--docs-c-orange-soft,#faebdd)}
[data-workflow-tree] [data-wt-c="4"]{--lane:var(--docs-c-teal-solid,#0f7b6c);--lane-soft:var(--docs-c-teal-soft,#ddedea)}
[data-workflow-tree] [data-wt-c="5"]{--lane:var(--docs-c-pink-solid,#ad1a72);--lane-soft:var(--docs-c-pink-soft,#f4dfeb)}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="0"]{--lane:var(--docs-c-green-solid,#3fb950);--lane-soft:var(--docs-c-green-soft,color-mix(in srgb,#3fb950 13%,#151b23))}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="1"]{--lane:var(--docs-c-blue-solid,#4493f8);--lane-soft:var(--docs-c-blue-soft,color-mix(in srgb,#4493f8 13%,#151b23))}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="2"]{--lane:var(--docs-c-violet-solid,#ab7df8);--lane-soft:var(--docs-c-violet-soft,color-mix(in srgb,#ab7df8 13%,#151b23))}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="3"]{--lane:var(--docs-c-orange-solid,#db6d28);--lane-soft:var(--docs-c-orange-soft,color-mix(in srgb,#db6d28 13%,#151b23))}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="4"]{--lane:var(--docs-c-teal-solid,#39c5cf);--lane-soft:var(--docs-c-teal-soft,color-mix(in srgb,#39c5cf 13%,#151b23))}
:is(.dark,[data-theme="dark"]) [data-workflow-tree] [data-wt-c="5"]{--lane:var(--docs-c-pink-solid,#db61a2);--lane-soft:var(--docs-c-pink-soft,color-mix(in srgb,#db61a2 13%,#151b23))}
[data-wt-rows]{margin:0;padding:var(--ds-space-2,8px) 0;list-style:none}
[data-workflow-tree] [data-wt-row]{display:grid;grid-template-columns:var(--wt-gutter) minmax(0,1fr);margin:0;padding:0;font-size:var(--ds-font-size-ui-md,13.5px);line-height:var(--ds-line-height-ui,1.5);color:var(--wt-text)}
[data-wt-row][data-expandable]:hover{background:var(--wt-hover)}
[data-wt-row][data-status="active"],[data-wt-row][data-status="active"]:hover{background:var(--lane-soft)}
[data-wt-rail]{position:relative;min-height:${WT.zone}px}
[data-wt-rail]>svg{position:absolute;top:0;left:0;overflow:visible}
[data-wt-seg]{position:absolute;width:var(--wt-line);transform:translateX(-50%);background:var(--lane)}
[data-wt-seg][data-state="planned"]{background:repeating-linear-gradient(to bottom,var(--lane) 0 4px,transparent 4px 8px)}
[data-wt-seg][data-state="dropped"]{background:var(--wt-strong)}
[data-wt-edge]{fill:none;stroke:var(--lane);stroke-width:var(--wt-line);stroke-linecap:round}
[data-wt-edge][data-state="planned"]{stroke-dasharray:4 4;stroke-linecap:butt}
[data-wt-edge][data-state="dropped"],[data-wt-stub]{stroke:var(--wt-strong)}
[data-wt-stub]{fill:none;stroke-width:var(--wt-line);stroke-linecap:round}
[data-wt-halo]{fill:var(--lane-soft);stroke:var(--lane);stroke-width:var(--ds-border-width-hairline,1px)}
[data-wt-ring]{fill:var(--wt-panel);stroke:var(--lane);stroke-width:var(--wt-line)}
[data-wt-core]{fill:var(--lane)}
[data-wt-core][data-solo]{stroke:var(--wt-panel);stroke-width:var(--wt-line)}
[data-wt-row][data-status="planned"] [data-wt-core]{fill:var(--wt-panel);stroke:var(--lane);stroke-width:var(--wt-line)}
[data-wt-row][data-status="dropped"] [data-wt-core]{fill:var(--wt-strong)}
[data-wt-row][data-status="active"] [data-wt-ring]{fill:var(--lane-soft)}
[data-wt-leader]{fill:none;stroke:color-mix(in srgb,var(--lane),var(--wt-panel));stroke-width:var(--ds-border-width-hairline,1px);stroke-linecap:round;transition:stroke var(--wt-lit) var(--wt-lit-easing),stroke-width var(--wt-lit) var(--wt-lit-easing)}
[data-wt-row][data-status="planned"] [data-wt-leader]{stroke-dasharray:4 4;stroke-linecap:butt}
[data-wt-row][data-status="dropped"] [data-wt-leader]{stroke:var(--wt-strong)}
[data-wt-end]{fill:var(--lane);opacity:0;transform:scale(.5);transform-box:fill-box;transform-origin:center;transition:opacity var(--wt-lit) var(--wt-lit-easing),transform var(--wt-lit) var(--wt-lit-easing)}
[data-wt-row][data-status="planned"] [data-wt-end]{fill:var(--wt-panel);stroke:var(--lane);stroke-width:var(--ds-border-width-ring,1.5px)}
[data-wt-row][data-status="dropped"] [data-wt-end]{fill:var(--wt-strong)}
[data-wt-lit-ring]{fill:none;stroke:var(--lane);stroke-width:var(--ds-border-width-hairline,1px);opacity:0;transition:opacity var(--wt-lit) var(--wt-lit-easing)}
[data-wt-row][data-status="dropped"] [data-wt-lit-ring]{stroke:var(--wt-strong)}
:is([data-wt-row]:hover,[data-wt-row]:has(>[data-wt-node]>summary:focus-visible),[data-wt-row]:has(>[data-wt-node][open])) [data-wt-leader]{stroke:var(--lane);stroke-width:var(--ds-border-width-ring,1.5px)}
:is([data-wt-row]:hover,[data-wt-row]:has(>[data-wt-node]>summary:focus-visible),[data-wt-row]:has(>[data-wt-node][open]))[data-status="dropped"] [data-wt-leader]{stroke:var(--wt-faint)}
:is([data-wt-row]:hover,[data-wt-row]:has(>[data-wt-node]>summary:focus-visible),[data-wt-row]:has(>[data-wt-node][open])) [data-wt-end]{opacity:1;transform:none}
:is([data-wt-row]:hover,[data-wt-row]:has(>[data-wt-node]>summary:focus-visible),[data-wt-row]:has(>[data-wt-node][open])) [data-wt-lit-ring]{opacity:1}
[data-wt-node]{min-width:0;padding:6px var(--ds-space-5,20px) 6px 0;interpolate-size:allow-keywords}
[data-wt-node]>summary{display:block;list-style:none;cursor:pointer}
[data-wt-node]>summary::-webkit-details-marker{display:none}
[data-wt-node]>summary:focus{outline:none}
[data-wt-head]{display:flex;align-items:center;gap:var(--ds-space-1,4px);box-sizing:border-box;width:fit-content;max-width:calc(100% + var(--ds-space-2,8px));min-width:0;margin-left:calc(-1 * var(--ds-space-2,8px));padding:0 var(--ds-space-1,4px) 0 var(--ds-space-2,8px);border-radius:var(--ds-radius-base,2px)}
[data-wt-node]>summary:focus-visible>[data-wt-head]{outline:var(--ds-border-width-focus,2px) solid var(--wt-focus);outline-offset:0}
[data-wt-title]{display:block;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--ds-font-size-ui-md,13.5px);font-weight:var(--ds-font-weight-medium,500);line-height:var(--wt-title-line);color:var(--wt-ink)}
[data-wt-row][data-status="active"] [data-wt-title]{font-weight:var(--ds-font-weight-semibold,600)}
[data-wt-row][data-status="planned"] [data-wt-title]{color:var(--wt-secondary);font-weight:var(--ds-font-weight-regular,400)}
[data-wt-row][data-status="dropped"] [data-wt-title]{color:var(--wt-muted);font-weight:var(--ds-font-weight-regular,400)}
[data-wt-chevron]{flex:none;width:var(--ds-space-4,16px);height:var(--ds-space-4,16px);fill:none;stroke:var(--wt-faint);stroke-width:var(--ds-border-width-ring,1.5px);stroke-linecap:round;stroke-linejoin:round;transition:stroke var(--ds-motion-duration-fast,100ms) var(--ds-motion-easing-standard,ease),rotate var(--wt-fold) var(--wt-fold-easing)}
:is([data-wt-row]:hover,[data-wt-row]:has(>[data-wt-node]>summary:focus-visible),[data-wt-row]:has(>[data-wt-node][open])) [data-wt-chevron]{stroke:var(--wt-secondary)}
[data-wt-node][open] [data-wt-chevron]{rotate:90deg}
[data-wt-node]::details-content{height:0;opacity:0;overflow:clip;transition:height var(--wt-fold) var(--wt-fold-easing),opacity var(--wt-fold) var(--wt-fold-easing),content-visibility var(--wt-fold) allow-discrete}
[data-wt-node][open]::details-content{height:auto;opacity:1}
[data-wt-points]{margin:0;padding:var(--ds-space-0-5,2px) 0 0 var(--wt-indent);list-style:none;font-size:var(--wt-point-size);line-height:var(--ds-line-height-ui,1.5);color:var(--wt-muted)}
[data-workflow-tree] [data-wt-point]{position:relative;margin:0;padding:0;font-size:var(--wt-point-size);line-height:var(--ds-line-height-ui,1.5);color:inherit}
[data-workflow-tree] [data-wt-point]+[data-wt-point]{margin-top:var(--ds-space-0-5,2px)}
[data-wt-point]::before{position:absolute;top:calc((var(--wt-point-line) - var(--wt-bullet)) / 2);left:calc(-1 * (var(--wt-indent) + var(--wt-bullet)) / 2);width:var(--wt-bullet);height:var(--wt-bullet);border-radius:var(--ds-radius-pill,9999px);background:var(--wt-faint);content:""}
[data-wt-row][data-status="dropped"] [data-wt-points]{color:var(--wt-faint)}
@media (prefers-reduced-motion:reduce){[data-wt-node]::details-content,[data-wt-chevron],[data-wt-leader],[data-wt-end],[data-wt-lit-ring]{transition:none}}
@media print{[data-wt-node]::details-content{content-visibility:visible;height:auto;opacity:1}}
`;

const colorOf = (lane: number) => String(lane % PALETTE_SIZE);
const num = (value: number) => String(Math.round(value * 100) / 100);

const SEG_TOP = { top: 0, dot: WT.dotY, zone: WT.zone } as const;

/** A straight lane segment: a span that stretches to the row's bottom edge (1px past it, so rows join with no seam). */
const Segment = <M>(h: Html.H<M>, line: WorkflowTreeLine, index: number) =>
  h.span.key(`seg:${index}`).attrs({ "data-wt-seg": "", "data-state": line.state, "data-wt-c": colorOf(line.lane) }).style({
    left: `${laneX(line.lane)}px`,
    top: `${SEG_TOP[line.from]}px`,
    ...(line.to === "dot" ? { height: `${WT.dotY - SEG_TOP[line.from]}px` } : { bottom: "-1px" }),
  });

/** A fork curve: leave the dot at the lane's fan angle, land vertical on the child lane at the zone's end. */
const forkPath = (from: number, curve: WorkflowTreeCurve) => {
  const px = laneX(from), cx = laneX(curve.lane), y = WT.dotY, h = WT.zone - WT.dotY;
  const reach = h * 0.55, sx = Math.sin(curve.angle) * reach * Math.sign(cx - px), sy = Math.cos(curve.angle) * reach;
  return `M${num(px)} ${y} C${num(px + sx)} ${num(y + sy)} ${num(cx)} ${num(y + h * 0.5)} ${num(cx)} ${WT.zone}`;
};

/** A merge curve: come down the parent lane from the row top, arrive at the dot at the lane's fan angle. */
const mergePath = (into: number, curve: WorkflowTreeCurve) => {
  const px = laneX(curve.lane), cx = laneX(into), y = WT.dotY, h = WT.dotY;
  const reach = h * 0.55, sx = Math.sin(curve.angle) * reach * Math.sign(cx - px), sy = Math.cos(curve.angle) * reach;
  return `M${num(px)} 0 C${num(px)} ${num(y - h * 0.5)} ${num(cx - sx)} ${num(y - sy)} ${num(cx)} ${y}`;
};

const Rail = <M>(h: Html.H<M>, row: WorkflowTreeRow, gutter: number) => {
  const x = laneX(row.lane), y = WT.dotY, r = WT.r;
  const active = row.node.status === "active";
  const endX = gutter - WT.endGap - WT.endR;
  const leaderX = x + (active ? r * 2 : r * 1.25) + WT.leaderGap;
  const size = { width: String(gutter), height: String(WT.zone), viewBox: `0 0 ${gutter} ${WT.zone}` };
  // Grey curves draw first, so live lanes cross over them.
  const curves = [
    ...row.merges.map((curve) => ({ curve, d: mergePath(row.lane, curve) })),
    ...row.forks.map((curve) => ({ curve, d: forkPath(row.lane, curve) })),
  ].sort((a, b) => (a.curve.state === "dropped" ? 0 : 1) - (b.curve.state === "dropped" ? 0 : 1));
  return h.div.attrs({ "data-wt-rail": "", "aria-hidden": "true" }).children(
    // Under the lane lines: the leader from the dot to the row.
    h.svg.key("under").attrs({ ...size, "data-wt-under": "" }).children(
      endX > leaderX && h.path.attrs({ "data-wt-leader": "", d: `M${num(leaderX)} ${y} H${num(endX)}` }),
    ),
    ...row.lines.map((line, index) => Segment(h, line, index)),
    h.svg.key("over").attrs({ ...size, "data-wt-over": "" }).children(
      ...curves.map(({ curve, d }, index) =>
        h.path.key(`curve:${index}`).attrs({ "data-wt-edge": "", "data-state": curve.state, "data-wt-c": colorOf(curve.lane), d })
      ),
      row.stub && h.path.attrs({
        "data-wt-stub": "",
        d: `M${x} ${y} V${y + r + WT.cap} M${x - r} ${y + r + WT.cap} H${x + r}`,
      }),
      h.g.attrs({ "data-wt-dot": "", transform: `translate(${x} ${y})` }).children(
        active
          ? h.circle.attrs({ "data-wt-halo": "", r: String(r * 2) })
          : h.circle.attrs({ "data-wt-lit-ring": "", r: String(r * 2) }),
        ...(row.ring
          ? [h.circle.key("ring").attrs({ "data-wt-ring": "", r: num(r * 1.25) }), h.circle.key("core").attrs({ "data-wt-core": "", r: num(r * 0.6) })]
          : [h.circle.key("core").attrs({ "data-wt-core": "", "data-solo": "", r: String(r) })]),
      ),
      endX > leaderX && h.circle.attrs({ "data-wt-end": "", cx: num(endX), cy: String(y), r: String(WT.endR) }),
    ),
  );
};

/** The row's chevron: quiet at rest, stronger on hover, focus and open; it turns down while open. */
const Chevron = <M>(h: Html.H<M>) =>
  h.svg.attrs({ "data-wt-chevron": "", viewBox: "0 0 16 16", "aria-hidden": "true" }).children(h.path.attr("d", "M6 4 L10 8 L6 12"));

const Head = <M>(h: Html.H<M>, title: string, expandable: boolean) =>
  h.span.attr("data-wt-head", "").children(
    h.span.attrs({ "data-wt-title": "", title }).children(title),
    expandable && Chevron(h),
  );

const Row = <M>(h: Html.H<M>, row: WorkflowTreeRow, rail: number): DocNode<M> => {
  const { node } = row;
  const points = node.points.filter((point) => point.trim() !== "");
  const expandable = points.length > 0;
  const gutter = rail + row.depth * WT.indent;
  return h.li
    .key(node.id)
    .attrs({
      "data-wt-row": node.id,
      "data-status": node.status,
      "data-depth": String(row.depth),
      "data-lane": String(row.lane),
      "data-wt-c": colorOf(row.lane),
      "data-expandable": expandable ? "" : undefined,
      "aria-current": node.status === "active" ? "step" : undefined,
    })
    .style({ "--wt-gutter": `${gutter}px` })
    .children(
      Rail(h, row, gutter),
      expandable
        // Native disclosure: opens with no script (static publish). No `open` is rendered, so a re-render keeps what the reader toggled.
        ? h.details.attr("data-wt-node", "").onMount(SyncDisclosureExpanded()).children(
          h.summary.children(Head(h, node.title, true)),
          h.ul.attr("data-wt-points", "").children(...points.map((point, index) => h.li.key(String(index)).attr("data-wt-point", "").children(point))),
        )
        : h.div.attr("data-wt-node", "").children(Head(h, node.title, false)),
    );
};

/** Read-only workflow tree: the lane rail at the left, one row per node, top-down. */
export const WorkflowTreeBlock = <M>(h: Html.H<M>, props: WorkflowTreeProps) => {
  const layout = layoutWorkflowTree(props);
  const rail = railWidth(layout.laneCount);
  return h.div.attrs({ "data-workflow-tree": "", "data-visual-surface": layout.rows.length ? "" : undefined, "data-fam": "flow" }).children(
    h.el("style").children(WORKFLOW_TREE_STYLE),
    h.ol.attrs({ "data-wt-rows": "", "aria-label": WORKFLOW_TREE_LABEL }).children(...layout.rows.map((row) => Row(h, row, rail))),
  );
};
