import { describe, expect, it } from "bun:test";
import { checkPlaceIds } from "@codecaine-ai/design-system/place";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { mountComponent } from "../../effect-ui/testing/mount";
import { hover, one, pressKey, typeInto } from "../__tests__/events";
import type { DocEditRequest } from "../session/doc-edit-session";
import { buildRequestQueue } from "../session/request-queue";
import { PanelQueue, PanelQueueEvents, PanelQueueProps } from "./PanelQueue";

// A root cannot place slots, so the queue mounts under a host that fills the
// transcript tail and passes the queue's events on.
const HostMessage = UiSchema.TaggedEnum({ ForwardedQueue: { event: PanelQueueEvents } });
const Host = Html.component({ name: "Host", props: PanelQueueProps, model: Schema.Null, message: HostMessage, events: PanelQueueEvents }).make({
	init: () => null,
	update: { ForwardedQueue: ($, { event }) => $.emit(event) },
	view: (h) =>
		PanelQueue(h, {
			props: h.props,
			slots: { children: [h.p.attr("data-testid", "tail").children("host tail")] },
			onEmit: (event) => HostMessage.ForwardedQueue({ event }),
		}),
});

const request: DocEditRequest = {
	id: "request-1",
	alias: "R1",
	annotationId: "annotation-1",
	target: { kind: "block", blockId: "block-1" },
	body: "Clarify this paragraph",
	status: "open",
	disposition: "batch",
	thread: [],
};

const labelForTarget = () => "Paragraph";

const props = (requests: ReadonlyArray<DocEditRequest>, extra: Partial<PanelQueueProps> = {}): PanelQueueProps => ({
	queue: buildRequestQueue({ requests, proposals: [] }),
	labelForTarget,
	...extra,
});

const mount = (requests: ReadonlyArray<DocEditRequest>, extra: Partial<PanelQueueProps> = {}) =>
	mountComponent<PanelQueueProps, PanelQueueEvents>(Host, props(requests, extra));

const texts = (root: ParentNode) => root.textContent ?? "";

describe("PanelQueue", () => {
	it("names each open card and done record by its annotation, and a request with none by nothing", async () => {
		const open = { ...request, annotationId: "ann_0042" };
		const done = { ...request, id: "request-2", alias: "R2", annotationId: "ann_0043", status: "resolved" as const };
		const bare = { ...request, id: "request-3", alias: "R3", annotationId: undefined };
		const mounted = await mount([open, done, bare]);
		const root = mounted.container;
		const idOf = (selector: string) => root.querySelector(selector)?.id;
		expect([idOf('[data-docs-lab-session-card="R1"]'), idOf('[data-docs-lab-session-card="R3"]')]).toEqual(["annotation:ann_0042", ""]);
		expect(checkPlaceIds(root)).toEqual([]);

		one<HTMLButtonElement>(root, '[data-docs-lab-filter="done"]').click();
		await mounted.settle();
		expect(idOf('[data-docs-lab-session-record="R2"]')).toBe("annotation:ann_0043");
		expect(checkPlaceIds(root)).toEqual([]);
		await mounted.unmount();
	});

	it("filters open requests and completed records with accurate counts", async () => {
		const completed = { ...request, id: "request-2", alias: "R2", status: "resolved" as const };
		const mounted = await mount([request, completed]);
		const root = mounted.container;

		const open = one<HTMLButtonElement>(root, '[data-docs-lab-filter="open"]');
		const done = one<HTMLButtonElement>(root, '[data-docs-lab-filter="done"]');
		expect(open.textContent).toBe("Open (1)");
		expect(done.textContent).toBe("Done (1)");
		expect(open.getAttribute("aria-pressed")).toBe("true");
		expect(done.getAttribute("aria-pressed")).toBe("false");
		expect(root.querySelector('[data-docs-lab-session-card="R1"]')).toBeTruthy();
		expect(root.querySelector('[data-docs-lab-session-card="R1"] [data-docs-lab-msg="user"]')?.textContent).toContain("Clarify this paragraph");
		expect(root.querySelector('[data-docs-lab-session-record="R2"]')).toBeNull();
		// The host's tail scrolls with the transcript, above the dock.
		expect(root.querySelector('[data-testid="tail"]')?.nextElementSibling).toBeNull();
		expect(root.querySelector('[data-testid="tail"]')?.parentElement?.nextElementSibling?.hasAttribute("data-docs-lab-queue-dock")).toBe(true);

		done.click();
		await mounted.settle();
		expect(open.getAttribute("aria-pressed")).toBe("false");
		expect(done.getAttribute("aria-pressed")).toBe("true");
		expect(root.querySelector('[data-docs-lab-session-card="R1"]')).toBeNull();
		expect(root.querySelector('[data-docs-lab-session-record="R2"]')).toBeTruthy();
		expect(texts(root)).toContain("Clarify this paragraph");
		await mounted.unmount();
	});

	it("switches from done to open when the dock files a document note", async () => {
		const mounted = await mount([{ ...request, status: "resolved" }], { canFileGlobal: true });
		const root = mounted.container;

		one<HTMLButtonElement>(root, '[data-docs-lab-filter="done"]').click();
		await mounted.settle();
		expect(root.querySelector('[data-docs-lab-session-record="R1"]')).toBeTruthy();
		const input = one<HTMLInputElement>(root, 'input[aria-label="Message the whole document"]');
		typeInto(input, "Tighten the introduction");
		await mounted.settle();
		expect(pressKey(input, "Enter")).toBe(false);
		await mounted.settle();

		expect(mounted.emitted).toEqual([PanelQueueEvents.RequestedFileGlobal({ body: "Tighten the introduction" })]);
		expect(root.querySelector('[data-docs-lab-filter="open"]')?.getAttribute("aria-pressed")).toBe("true");
		expect(texts(root)).toContain("Targets");
		expect(texts(root)).toContain("Document");
		expect([...root.querySelectorAll("div")].filter((div) => div.textContent === "empty")).toHaveLength(2);
		expect(root.querySelector('[data-docs-lab-session-record="R1"]')).toBeNull();
		expect(input.value).toBe("");
		await mounted.unmount();
	});

	it("hides the dock input when the host cannot file a document note", async () => {
		const mounted = await mount([request]);
		expect(mounted.container.querySelector('input[aria-label="Message the whole document"]')).toBeNull();
		expect(mounted.container.querySelector("[data-docs-lab-queue-dock-input]")).toBeTruthy();
		await mounted.unmount();
	});

	it("groups done records, shows bodies and collapsed replies, focuses targets, and undoes applied work", async () => {
		const mounted = await mount(
			[
				{ ...request, status: "applied", thread: [{ id: "reply-1", author: "agent", body: "Applied reply", at: "t1" }] },
				{ ...request, id: "request-2", alias: "R2", target: { kind: "doc" }, body: "Fix the whole document", status: "resolved", disposition: "global" },
			],
			{ undoableAlias: "R1", canUndo: true },
		);
		const root = mounted.container;

		one<HTMLButtonElement>(root, '[data-docs-lab-filter="done"]').click();
		await mounted.settle();
		expect(texts(root)).toContain("Targets");
		expect(texts(root)).toContain("Document");
		expect(texts(root)).toContain("Clarify this paragraph");
		expect(texts(root)).toContain("Fix the whole document");
		const record = one(root, '[data-docs-lab-session-record="R1"]');
		expect(record.getAttribute("data-docs-lab-record-state")).toBe("resolved");
		const toggle = one<HTMLButtonElement>(record, '[data-docs-lab-thread-toggle="R1"]');
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(texts(root)).not.toContain("Applied reply");
		toggle.click();
		await mounted.settle();
		expect(texts(root)).toContain("Applied reply");
		expect(record.querySelector('[data-docs-lab-msg="user"]')?.textContent).toContain("Clarify this paragraph");
		expect(record.querySelector('[data-docs-lab-msg="agent"]')?.textContent).toContain("agentApplied reply");
		// The toggle took its own click: the record's target was not focused.
		expect(mounted.emitted).toEqual([]);
		record.click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([PanelQueueEvents.RequestedFocusTarget({ target: request.target })]);
		one<HTMLButtonElement>(record, '[data-docs-lab-record-undo="request-1"]').click();
		await mounted.settle();
		expect(mounted.emitted.slice(1)).toEqual([PanelQueueEvents.RequestedUndo({ alias: "R1" })]);
		await mounted.unmount();
	});

	it("collapses non-waiting threads and toggles their readable replies", async () => {
		const mounted = await mount([{ ...request, thread: [{ id: "reply-1", author: "user", body: "Human reply", at: "t1" }] }]);
		const root = mounted.container;

		expect(texts(root)).toContain("Targets");
		const toggle = one<HTMLButtonElement>(root, '[data-docs-lab-thread-toggle="R1"]');
		expect(toggle.textContent).toBe("▸ 1 reply");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(texts(root)).not.toContain("Human reply");

		toggle.click();
		await mounted.settle();
		expect(toggle.textContent).toBe("▾ 1 reply");
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(root.querySelectorAll('[data-docs-lab-msg="user"]')).toHaveLength(2);
		expect(texts(root)).toContain("Human reply");

		toggle.click();
		await mounted.settle();
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(texts(root)).not.toContain("Human reply");
		await mounted.unmount();
	});

	it("starts waiting threads expanded without status copy and keeps the reply affordance", async () => {
		const mounted = await mount(
			[{
				...request,
				status: "waiting",
				thread: [
					{ id: "reply-1", author: "agent", body: "Which audience?", at: "t1" },
					{ id: "reply-2", author: "user", body: "Developers", at: "t2" },
				],
			}],
			{ canReply: true },
		);
		const root = mounted.container;

		const toggle = one<HTMLButtonElement>(root, '[data-docs-lab-thread-toggle="R1"]');
		expect(toggle.textContent).toBe("▾ 2 replies");
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(texts(root)).toContain("Which audience?");
		expect(root.querySelector('[data-docs-lab-msg="agent"]')?.textContent).toContain("agentWhich audience?");
		expect(root.querySelectorAll('[data-docs-lab-msg="user"]')).toHaveLength(2);
		expect(texts(root)).not.toContain("waiting on you");
		expect(root.querySelector('[data-docs-lab-card-state="R1"]')?.textContent).toBe("");
		expect(root.querySelector('input[aria-label="Reply to unblock R1"]')).toBeTruthy();
		expect(root.querySelector('button[aria-label="Rail reply to R1"]')).toBeTruthy();

		toggle.click();
		await mounted.settle();
		expect(toggle.textContent).toBe("▸ 2 replies");
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(texts(root)).not.toContain("Which audience?");
		await mounted.unmount();
	});

	it("expands a collapsed thread when its request transitions to waiting", async () => {
		const open = { ...request, thread: [{ id: "reply-1", author: "user" as const, body: "Initial context", at: "t1" }] };
		const mounted = await mount([open]);
		const root = mounted.container;

		const toggle = one<HTMLButtonElement>(root, '[data-docs-lab-thread-toggle="R1"]');
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		await mounted.setProps(props([{
			...open,
			status: "waiting",
			thread: [...open.thread, { id: "reply-2", author: "agent", body: "Which audience?", at: "t2" }],
		}]));
		await mounted.settle();

		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(texts(root)).toContain("Which audience?");
		await mounted.unmount();
	});

	it("sends a trimmed rail reply, and a click in the reply input does not focus the target", async () => {
		const mounted = await mount([{ ...request, status: "waiting" }], { canReply: true });
		const root = mounted.container;
		const input = one<HTMLInputElement>(root, 'input[aria-label="Reply to unblock R1"]');

		input.click();
		typeInto(input, "  For developers  ");
		await mounted.settle();
		expect(pressKey(input, "Enter")).toBe(false);
		await mounted.settle();
		expect(mounted.emitted).toEqual([PanelQueueEvents.RequestedReply({ alias: "R1", body: "For developers" })]);
		expect(input.value).toBe("");

		typeInto(input, "Second");
		await mounted.settle();
		one<HTMLButtonElement>(root, 'button[aria-label="Rail reply to R1"]').click();
		await mounted.settle();
		expect(mounted.emitted.slice(1)).toEqual([PanelQueueEvents.RequestedReply({ alias: "R1", body: "Second" })]);
		await mounted.unmount();
	});

	it("lights a card's target on hover, clears it on leave, and dismisses an unstaged note", async () => {
		const mounted = await mount([request], { canDismiss: true });
		const card = one(mounted.container, '[data-docs-lab-session-card="R1"]');

		hover(card, "pointerenter");
		hover(card, "pointerleave");
		await mounted.settle();
		one<HTMLButtonElement>(card, 'button[aria-label="Dismiss R1"]').click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([
			PanelQueueEvents.RequestedHoverTarget({ target: request.target }),
			PanelQueueEvents.RequestedHoverTarget({ target: null }),
			PanelQueueEvents.RequestedDismiss({ requestId: "request-1" }),
		]);
		await mounted.unmount();
	});
});
