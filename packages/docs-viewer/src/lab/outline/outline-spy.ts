import { Command, Component, Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { DocOutlineSection } from "./outline-model";

/**
 * The docs prose grid is 14px at a 1.7 line-height (23.8px). Keep this
 * explicit, like prompt-kit does, so the spy and click landing use the same
 * stable geometry rather than a rounded layout measurement.
 */
const DOC_LINE_HEIGHT_PX = 24;

/** Maps a section to its anchor selector inside the scroller. */
export type OutlineAnchorForSection = (section: DocOutlineSection) => string;

const OutlineAnchorForSection = Schema.declare(
	(value: unknown): value is OutlineAnchorForSection => typeof value === "function",
);

const defaultAnchorForSection: OutlineAnchorForSection = (section) => `[data-block-id="${section.blockId}"]`;

/** What both the spy and the scroll take: the sections, the scroller and how a section finds its anchor. */
const OutlineTarget = {
	sections: Schema.Array(DocOutlineSection),
	/** Selector for the currently rendered document scroller. */
	scrollerSelector: Schema.String,
	/** Maps a section to its anchor inside the scroller. A stable function, declared at module level. Default: `[data-block-id="<id>"]`. */
	anchorForSection: Schema.optionalKey(OutlineAnchorForSection),
};

type OutlineTargetArgs = {
	readonly sections: ReadonlyArray<DocOutlineSection>;
	readonly scrollerSelector: string;
	readonly anchorForSection?: OutlineAnchorForSection;
};

const sameSections = (a: ReadonlyArray<DocOutlineSection>, b: ReadonlyArray<DocOutlineSection>) =>
	a.length === b.length &&
	a.every((section, index) => {
		const other = b[index];
		return other !== undefined && other.blockId === section.blockId && other.label === section.label && other.depth === section.depth;
	});

const sameTarget = (a: OutlineTargetArgs, b: OutlineTargetArgs) =>
	a.scrollerSelector === b.scrollerSelector && a.anchorForSection === b.anchorForSection && sameSections(a.sections, b.sections);

/**
 * Listens to the scroller's scroll surface and reports each new active
 * section to `report`. Rects are intentional here: block anchors can be nested
 * in positioned renderers, so their offset values are not comparable with the
 * scroller's offset space. Returns the detach function.
 */
const attachSpy = (doc: Document, target: OutlineTargetArgs, report: (blockId: string | null) => void): (() => void) => {
	const { sections, scrollerSelector } = target;
	const anchorForSection = target.anchorForSection ?? defaultAnchorForSection;
	const scroller = doc.querySelector<HTMLElement>(scrollerSelector);
	if (!scroller || sections.length === 0) {
		report(null);
		return () => {};
	}

	const update = () => {
		// Two-line grace matches the prompt lab: a heading remains active until
		// its successor has meaningfully entered the document viewport.
		const threshold = scroller.getBoundingClientRect().top + DOC_LINE_HEIGHT_PX * 2;
		let active = sections[0]!.blockId;

		for (const section of sections) {
			const anchor = scroller.querySelector<HTMLElement>(anchorForSection(section));
			if (anchor && anchor.getBoundingClientRect().top <= threshold) {
				active = section.blockId;
			}
		}

		// Fractional scrolling can leave the browser a hair short of the end.
		// In that state the final outline entry must win, even when its anchor
		// has not crossed the two-line threshold.
		if (
			scroller.scrollHeight > scroller.clientHeight &&
			scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
		) {
			active = sections[sections.length - 1]!.blockId;
		}

		report(active);
	};

	update();
	scroller.addEventListener("scroll", update, true);
	return () => scroller.removeEventListener("scroll", update, true);
};

/**
 * The outline scroll spy (was the `useOutlineSpy` hook). Issue it on any
 * element the host renders, such as the `OutlineList` nav, and keep the
 * active block id in the host's Model:
 *
 *   OutlineList(h, { sections, activeBlockId: model.activeBlockId, onSelectSection })
 *     .onMount(TrackOutlineSpy({ sections, scrollerSelector, activeBlockId: model.activeBlockId }).pipe(
 *       Mount.map((blockId) => Message.ChangedActiveSection({ blockId }))))
 *
 * It reports the section nearest the top of the document viewport each time
 * it changes from `activeBlockId`, and `null` when the scroller or the
 * sections are missing. A change of `sections`, `scrollerSelector` or
 * `anchorForSection` re-attaches it to the scroller.
 */
export const TrackOutlineSpy = Mount.makeStream(
	"TrackOutlineSpy",
	{ args: { ...OutlineTarget, activeBlockId: Schema.NullOr(Schema.String) } },
	(node: HTMLElement, args, changes) =>
		Stream.callback<string | null>(
			Effect.fnUntraced(function* (queue) {
				const state = { target: args as OutlineTargetArgs, active: args.activeBlockId, detach: () => {} };
				// Only a change from the host's current value is news, as React's setState bail-out was.
				const report = (blockId: string | null) => {
					if (blockId === state.active) return;
					state.active = blockId;
					Queue.offerUnsafe(queue, blockId);
				};
				const attach = () => {
					state.detach();
					state.detach = attachSpy(node.ownerDocument, state.target, report);
				};
				yield* Effect.acquireRelease(Effect.sync(attach), () => Effect.sync(() => state.detach()));
				yield* Stream.runForEach(changes, (next) =>
					Effect.sync(() => {
						state.active = next.activeBlockId;
						const target = next as OutlineTargetArgs;
						if (sameTarget(state.target, target)) return;
						state.target = target;
						attach();
					}),
				).pipe(Effect.forkScoped);
			}),
		),
);

/**
 * Smoothly scrolls an outlined block to one document line below the top of
 * the scroller (was `scrollToSection` of `useOutlineSpy`). Selection is the
 * host's: set the active block id in the same `update`, so it does not wait
 * for the smooth scroll to settle.
 *
 *   ClickedSection: ($, { blockId }) =>
 *     $.evolve({ activeBlockId: blockId }).run(ScrollToOutlineSection.make({ blockId, sections, scrollerSelector }))
 */
export const ScrollToOutlineSection = Command.make(
	"ScrollToOutlineSection",
	{ args: { ...OutlineTarget, blockId: Schema.String } },
	({ blockId, sections, scrollerSelector, anchorForSection = defaultAnchorForSection }) =>
		Effect.sync(() => {
			const section = sections.find((candidate) => candidate.blockId === blockId);
			if (!section || typeof document === "undefined") return Component.noop;
			const scroller = document.querySelector<HTMLElement>(scrollerSelector);
			const anchor = scroller?.querySelector<HTMLElement>(anchorForSection(section));
			if (!scroller || !anchor) return Component.noop;

			const top =
				anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - DOC_LINE_HEIGHT_PX;
			if (typeof scroller.scrollTo === "function") {
				scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
			} else {
				anchor.scrollIntoView?.({ block: "start", behavior: "smooth" });
			}
			return Component.noop;
		}),
);
