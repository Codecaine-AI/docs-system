import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { PencilIcon, SparklesIcon } from "../../effect-ui/icons";

export const LabPanelTab = Schema.Literals(["edit", "ai"]);
export type LabPanelTab = typeof LabPanelTab.Type;

export const PANEL_GEOMETRY = {
	edit: { width: 300 },
	ai: { width: "var(--docs-action-pane-width, 520px)", heightFraction: 0.8 },
} as const;

export const PANEL_TOP_INSET = 12;
const PANEL_BOTTOM_GAP = 12;

export const DOCK_DEFAULT_WIDTH: number = PANEL_GEOMETRY.edit.width;

/** The panel motion tokens: motion.duration.slow (260ms) and motion.easing.emphasized. */
const TRANSITION = "var(--ds-motion-duration-slow)";
const EASE = "var(--ds-motion-easing-emphasized)";
const WIDE_TAB_FRACTION = 0.75;

const FADE_IN = `animation:labFloatContentIn ${TRANSITION} ${EASE}`;

const ANNOTATION_ACCENT = "var(--annotation-accent, #8b5cf6)";
const ANNOTATION_ACCENT_LIT = "var(--annotation-accent-lit, var(--annotation-accent, #8b5cf6))";
const ANNOTATION_BORDER = "var(--annotation-border, var(--border))";
const PANEL_BORDER = "var(--docs-lab-panel-border, var(--border))";

const PANEL_STYLE = `@keyframes labFloatContentIn { from { opacity: 0 } to { opacity: 1 } } [data-lab-panel-scroller]::-webkit-scrollbar { display: none; }`;

export const GlassPanelProps = Schema.Struct({
	hidden: Schema.optionalKey(Schema.Boolean),
	tab: LabPanelTab,
	busy: Schema.optionalKey(Schema.Boolean),
	topInset: Schema.optionalKey(Schema.Number),
	/** True when the host fills the `header` slot; otherwise the panel draws its Edit / AI tabs (was a `header` node). */
	customHeader: Schema.optionalKey(Schema.Boolean),
});
export type GlassPanelProps = typeof GlassPanelProps.Type;

export const GlassPanelEvents = UiSchema.TaggedEnum({
	/** A click on a tab (was `onTabSelect`). The host owns `tab`. */
	RequestedTab: { tab: LabPanelTab },
	/** The panel's width in px, on mount and on each tab change (was `onWidthChange`). */
	ChangedWidth: { width: Schema.Number },
});
export type GlassPanelEvents = typeof GlassPanelEvents.Type;

const GlassPanelModel = Schema.Struct({
	entered: Schema.Boolean,
	regionHeight: Schema.NullOr(Schema.Number),
	contentHeight: Schema.NullOr(Schema.Number),
});

const GlassPanelMessage = UiSchema.TaggedEnum({
	ClickedEditTab: {},
	ClickedAiTab: {},
	Entered: {},
	MeasuredRegion: { height: Schema.Number },
	MeasuredWidth: { width: Schema.Number },
	MeasuredContent: { height: Schema.Number },
});

/** What `TrackGlassPanel` reports: the first frame, the region's height, and the panel's width. */
type PanelReport =
	| { readonly _tag: "Entered" }
	| { readonly _tag: "Region"; readonly height: number }
	| { readonly _tag: "Width"; readonly width: number };

const panelWidth = (panel: HTMLElement, ai: boolean): number => {
	if (!ai) return PANEL_GEOMETRY.edit.width;
	const view = panel.ownerDocument.defaultView;
	return Number.parseFloat(view?.getComputedStyle(panel).getPropertyValue("--docs-action-pane-width") ?? "") || 520;
};

/**
 * The panel root's mount: enters on the next frame (the scale and fade-in),
 * measures the positioned region (the panel's parent) with a ResizeObserver,
 * and reports the panel width on mount and on each tab change.
 */
export const TrackGlassPanel = Mount.makeStream(
	"TrackGlassPanel",
	{ args: { ai: Schema.Boolean } },
	(panel: HTMLDivElement, _args, changes) =>
		Stream.callback<PanelReport>(
			Effect.fnUntraced(function* (queue) {
				const view = panel.ownerDocument.defaultView;
				yield* Effect.acquireRelease(
					Effect.sync(() => view?.requestAnimationFrame(() => Queue.offerUnsafe(queue, { _tag: "Entered" }))),
					(frame) => Effect.sync(() => frame !== undefined && view?.cancelAnimationFrame(frame)),
				);
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const region = panel.parentElement;
						if (typeof ResizeObserver === "undefined" || !region) return undefined;
						const measure = () => Queue.offerUnsafe(queue, { _tag: "Region", height: region.getBoundingClientRect().height });
						measure();
						const observer = new ResizeObserver(measure);
						observer.observe(region);
						return observer;
					}),
					(observer) => Effect.sync(() => observer?.disconnect()),
				);
				// `changes` starts with the current args, and gives each change of tab.
				yield* Stream.runForEach(changes, ({ ai }) =>
					Effect.sync(() => Queue.offerUnsafe(queue, { _tag: "Width", width: panelWidth(panel, ai) })),
				).pipe(Effect.forkScoped);
			}),
		),
);

/**
 * The edit tab's content mount: measures the content box with a
 * ResizeObserver, so the panel grows to its content up to the region's cap.
 * The height is the content, the scroller's vertical padding, the header and
 * the 2px border.
 */
export const MeasureGlassContent = Mount.makeStream("MeasureGlassContent", { args: {} }, (inner: HTMLDivElement) =>
	Stream.callback<number>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (typeof ResizeObserver === "undefined") return undefined;
				const measure = () => {
					const scroll = inner.parentElement;
					const header = scroll?.parentElement?.querySelector<HTMLElement>(":scope > header");
					if (!scroll || !header) return;
					const scrollStyle = scroll.ownerDocument.defaultView?.getComputedStyle(scroll);
					const padding =
						(Number.parseFloat(scrollStyle?.paddingTop ?? "") || 0) + (Number.parseFloat(scrollStyle?.paddingBottom ?? "") || 0);
					Queue.offerUnsafe(queue, inner.offsetHeight + padding + header.offsetHeight + 2);
				};
				measure();
				const observer = new ResizeObserver(measure);
				observer.observe(inner);
				return observer;
			}),
			(observer) => Effect.sync(() => observer?.disconnect()),
		)
	),
);

const reportMessage = (report: PanelReport) =>
	report._tag === "Entered"
		? GlassPanelMessage.Entered()
		: report._tag === "Region"
			? GlassPanelMessage.MeasuredRegion({ height: report.height })
			: GlassPanelMessage.MeasuredWidth({ width: report.width });

const GlassPanelDef = Html.component({
	name: "GlassPanel",
	props: GlassPanelProps,
	model: GlassPanelModel,
	message: GlassPanelMessage,
	events: GlassPanelEvents,
	slots: ["header", "children"],
});

const px = (value: number) => `${value}px`;

/** A style attribute from camelCase properties, as React writes it: `WebkitBackdropFilter` is `-webkit-backdrop-filter`. Html.Style has no vendor-prefixed names. */
const styleText = (style: Readonly<Record<string, string | undefined>>): string =>
	Object.entries(style)
		.filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== "")
		.map(([name, value]) => `${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}:${value}`)
		.join(";");

/**
 * The floating lab panel: glass chrome over the document, Edit / AI tabs (or
 * the host's `header` slot), and a scrolling body (the `children` slot). The
 * AI tab is 80% of the region; the edit tab grows to its content. Both cap
 * at the region less the insets.
 */
export const GlassPanel = GlassPanelDef.make({
	init: () => ({ entered: false, regionHeight: null, contentHeight: null }),
	update: {
		ClickedEditTab: ($) => $.emit(GlassPanelEvents.RequestedTab({ tab: "edit" })),
		ClickedAiTab: ($) => $.emit(GlassPanelEvents.RequestedTab({ tab: "ai" })),
		Entered: ($) => $.evolve({ entered: true }),
		MeasuredRegion: ($, { height }) => $.evolve({ regionHeight: height }),
		MeasuredWidth: ($, { width }) => $.emit(GlassPanelEvents.ChangedWidth({ width })),
		MeasuredContent: ($, { height }) => $.evolve({ contentHeight: height }),
	},
	view: (h, model) => {
		const { tab, busy = false, topInset = PANEL_TOP_INSET } = h.props;
		const hidden = h.props.hidden === true;
		const ai = tab === "ai";
		const { entered, regionHeight, contentHeight } = model;
		const cap = regionHeight === null ? null : regionHeight - topInset - PANEL_BOTTOM_GAP;
		const height = ai
			? regionHeight === null || cap === null
				? `${PANEL_GEOMETRY.ai.heightFraction * 100}%`
				: px(Math.round(Math.min(PANEL_GEOMETRY.ai.heightFraction * regionHeight, cap)))
			: contentHeight === null || cap === null
				? "auto"
				: px(Math.min(contentHeight, cap));
		const tabColor = (active: boolean) =>
			active
				? ai
					? ANNOTATION_ACCENT_LIT
					: "var(--docs-lab-foreground, var(--foreground))"
				: "var(--docs-lab-muted-foreground, var(--muted-foreground))";
		const narrow = `${(1 - WIDE_TAB_FRACTION) * 100}%`;
		const wide = `${WIDE_TAB_FRACTION * 100}%`;
		const tabTransition = `width ${TRANSITION} ${EASE}, color var(--ds-motion-duration-base) var(--ds-motion-easing-standard)`;
		const tabText = "text-[length:var(--ds-font-size-micro)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] transition-all hover:text-foreground";

		const tabs = [
			h.span
				.attr("aria-hidden", "true")
				.attr("data-lab-panel-tab-indicator", "")
				.class("absolute bottom-0 h-px")
				.style({
					left: ai ? narrow : "0px",
					width: wide,
					background: ai ? ANNOTATION_ACCENT : "var(--docs-lab-selection-accent, var(--annotation-accent, #8b5cf6))",
					transition: `left ${TRANSITION} ${EASE}, background ${TRANSITION} ${EASE}`,
				}),
			h.button
				.attr("type", "button")
				.attr("data-lab-panel-tab", "edit")
				.attr("data-docs-mode", "edit")
				.attr("aria-label", "Edit")
				.attr("aria-pressed", ai ? "false" : "true")
				.attr("title", "Edit")
				.on("click", GlassPanelMessage.ClickedEditTab())
				.class(`flex items-center justify-center gap-1.5 py-2 ${tabText}`)
				.style({ width: ai ? narrow : wide, transition: tabTransition, color: tabColor(!ai) })
				.children(ai ? PencilIcon(h, { size: 12, "aria-hidden": "true", style: FADE_IN }) : h.span.style({ animation: `labFloatContentIn ${TRANSITION} ${EASE}` }).children("Edit")),
			h.button
				.attr("type", "button")
				.attr("data-lab-panel-tab", "ai")
				.attr("data-docs-mode", "ai")
				.attr("aria-label", "AI")
				.attr("aria-pressed", ai ? "true" : "false")
				.attr("title", ai ? "AI workspace — esc to finish" : "AI workspace")
				.on("click", GlassPanelMessage.ClickedAiTab())
				.class(`flex items-center justify-center gap-1.5 border-l py-2 ${tabText}`)
				.style({ width: ai ? wide : narrow, transition: tabTransition, borderColor: ai ? ANNOTATION_BORDER : PANEL_BORDER, color: tabColor(ai) })
				.children(
					ai
						? h.span
							.attr("data-lab-annotate-dot", busy ? "fast" : "slow")
							.attr("aria-hidden", "true")
							.class("h-[5px] w-[5px] rounded-full")
							.style({ background: ANNOTATION_ACCENT, animation: `docs-annotation-breathe ${busy ? "0.72s" : "2.6s"} var(--ds-motion-easing-standard) infinite` })
						: undefined,
					ai
						? h.span.style({ animation: `labFloatContentIn ${TRANSITION} ${EASE}` }).children("Annotations")
						: SparklesIcon(h, { size: 12, "aria-hidden": "true", style: FADE_IN }),
				),
		];

		return h.div
			.onMount(TrackGlassPanel({ ai }).pipe(Mount.map(reportMessage)))
			.attr("hidden", hidden ? "" : undefined)
			.attr("data-lab-dock", "")
			.attr("data-lab-float-mode", ai ? "annotate" : "dock")
			.attr("data-lab-annotate-panel", ai ? "" : undefined)
			.attr("role", "complementary")
			.attr("aria-label", ai ? "AI workspace" : "Lab panel")
			.class("absolute z-[var(--ds-z-panel)] flex flex-col overflow-hidden rounded-[var(--radius)] border")
			.attr("style", styleText({
				display: hidden ? "none" : undefined,
				top: px(topInset),
				right: "var(--docs-lab-panel-right, 24px)",
				width: ai ? PANEL_GEOMETRY.ai.width : px(PANEL_GEOMETRY.edit.width),
				height,
				maxWidth: "92%",
				transformOrigin: "top right",
				transform: entered ? "scale(1)" : "scale(0.985)",
				opacity: entered ? "1" : "0",
				transition: `opacity ${TRANSITION} ${EASE}, transform ${TRANSITION} ${EASE}, width ${TRANSITION} ${EASE}, height ${TRANSITION} ${EASE}`,
				background: "var(--docs-lab-glass-bg, var(--background))",
				backdropFilter: "blur(var(--docs-lab-glass-blur, 13px))",
				WebkitBackdropFilter: "blur(var(--docs-lab-glass-blur, 13px))",
				borderColor: ai ? ANNOTATION_BORDER : PANEL_BORDER,
				boxShadow: "var(--docs-lab-panel-shadow, none)",
			}))
			.children(
				h.header
					.attr("data-lab-annotate-panel-header", "")
					.class("relative flex shrink-0 select-none border-b")
					.style({ borderColor: ai ? ANNOTATION_BORDER : PANEL_BORDER })
					.children(h.props.customHeader === true ? h.slots.header : tabs),
				// Keyed by tab: a tab change mounts a fresh scroller, so the fade-in replays and the scroll resets.
				h.div
					.key(tab)
					.attr("data-lab-panel-scroller", "")
					.class("min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2")
					.style({ animation: `labFloatContentIn ${TRANSITION} ${EASE}`, scrollbarWidth: "none" })
					.children(
						ai
							? h.div.class("h-full").children(h.slots.children)
							: h.div.onMount(MeasureGlassContent().pipe(Mount.map((height) => GlassPanelMessage.MeasuredContent({ height })))).children(h.slots.children),
					),
				h.el("style").children(PANEL_STYLE),
			);
	},
});
