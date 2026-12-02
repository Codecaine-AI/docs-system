import { describe, expect, it } from "bun:test";

import { mountComponent } from "../../effect-ui/testing/mount";
import { one, pressKey, typeInto } from "../__tests__/events";
import { ProposalActionBar, ProposalActionBarEvents, type ProposalActionBarProps } from "./ProposalActionBar";

const mountBar = (overrides: Partial<ProposalActionBarProps> = {}) =>
	mountComponent<ProposalActionBarProps, ProposalActionBarEvents>(ProposalActionBar, {
		alias: "R2",
		summary: "Clarify the setup instructions",
		acceptDisabledReason: null,
		rejectDisabledReason: null,
		...overrides,
	});

const strip = (root: ParentNode) => root.querySelector('[data-docs-lab-reject-strip="R2"]');

describe("ProposalActionBar reject modes", () => {
	it("rejects directly when feedback is unavailable", async () => {
		const mounted = await mountBar();
		one<HTMLButtonElement>(mounted.container, 'button[aria-label="Reject R2"]').click();
		await mounted.settle();

		expect(mounted.emitted).toEqual([ProposalActionBarEvents.RequestedReject()]);
		expect(strip(mounted.container)).toBeNull();
		await mounted.unmount();
	});

	it("expands feedback choices without rejecting immediately", async () => {
		const mounted = await mountBar({ withFeedback: true });
		one<HTMLButtonElement>(mounted.container, 'button[aria-label="Reject R2"]').click();
		await mounted.settle();

		expect(mounted.emitted).toEqual([]);
		expect(strip(mounted.container)).toBeTruthy();
		await mounted.unmount();
	});

	it("requires a note and sends trimmed revision feedback", async () => {
		const mounted = await mountBar({ withFeedback: true });
		const root = mounted.container;
		one<HTMLButtonElement>(root, 'button[aria-label="Reject R2"]').click();
		await mounted.settle();
		const requestChanges = one<HTMLButtonElement>(root, "[data-docs-lab-reject-feedback]");

		expect(requestChanges.textContent).toBe("Request changes");
		expect(requestChanges.disabled).toBe(true);
		typeInto(one<HTMLInputElement>(root, 'input[aria-label="Feedback for R2"]'), "  Add a concrete example  ");
		await mounted.settle();
		expect(requestChanges.disabled).toBe(false);
		requestChanges.click();
		await mounted.settle();

		expect(mounted.emitted).toEqual([ProposalActionBarEvents.RequestedRejectWithFeedback({ note: "Add a concrete example" })]);
		expect(strip(root)).toBeNull();
		await mounted.unmount();
	});

	it("sends feedback on Enter, and Discard rejects", async () => {
		const mounted = await mountBar({ withFeedback: true });
		const root = mounted.container;
		const reject = one<HTMLButtonElement>(root, 'button[aria-label="Reject R2"]');
		reject.click();
		await mounted.settle();
		const input = one<HTMLInputElement>(root, 'input[aria-label="Feedback for R2"]');
		// Enter with no note does nothing and keeps its default.
		expect(pressKey(input, "Enter")).toBe(true);
		typeInto(input, "Shorter");
		await mounted.settle();
		expect(pressKey(input, "Enter")).toBe(false);
		await mounted.settle();
		reject.click();
		await mounted.settle();
		one<HTMLButtonElement>(root, '[data-docs-lab-reject-discard="R2"]').click();
		await mounted.settle();

		expect(mounted.emitted).toEqual([
			ProposalActionBarEvents.RequestedRejectWithFeedback({ note: "Shorter" }),
			ProposalActionBarEvents.RequestedReject(),
		]);
		expect(strip(root)).toBeNull();
		await mounted.unmount();
	});

	it("collapses feedback on Escape", async () => {
		const mounted = await mountBar({ withFeedback: true });
		one<HTMLButtonElement>(mounted.container, 'button[aria-label="Reject R2"]').click();
		await mounted.settle();

		expect(pressKey(one(mounted.container, 'input[aria-label="Feedback for R2"]'), "Escape")).toBe(false);
		await mounted.settle();

		expect(strip(mounted.container)).toBeNull();
		await mounted.unmount();
	});

	it("disables Accept and Reject with their reasons as tooltips, and accepts", async () => {
		const mounted = await mountBar({ acceptDisabledReason: "Accept R1 first", rejectDisabledReason: "Only R3" });
		const accept = one<HTMLButtonElement>(mounted.container, 'button[aria-label="Accept R2"]');
		const reject = one<HTMLButtonElement>(mounted.container, 'button[aria-label="Reject R2"]');
		expect([accept.disabled, accept.title, reject.disabled, reject.title]).toEqual([true, "Accept R1 first", true, "Only R3"]);
		expect(one(mounted.container, '[data-docs-lab-alias="R2"]').textContent).toBe("R2");

		await mounted.setProps({ alias: "R2", summary: "s", acceptDisabledReason: null, rejectDisabledReason: null });
		expect([accept.disabled, accept.title]).toEqual([false, "Accept R2"]);
		accept.click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([ProposalActionBarEvents.RequestedAccept()]);
		await mounted.unmount();
	});
});
