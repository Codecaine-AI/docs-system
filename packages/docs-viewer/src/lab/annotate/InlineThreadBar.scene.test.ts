import { describe, expect, it } from "bun:test";

import { mountComponent } from "../../effect-ui/testing/mount";
import { one, pressKey, typeInto } from "../__tests__/events";
import { InlineThreadBar, InlineThreadBarEvents, type InlineThreadBarProps } from "./InlineThreadBar";

describe("InlineThreadBar", () => {
	it("shows the agent's question under an amber alias chip and sends trimmed replies", async () => {
		const mounted = await mountComponent<InlineThreadBarProps, InlineThreadBarEvents>(InlineThreadBar, {
			alias: "A1",
			author: "agent",
			message: "Which audience?",
		});
		const root = mounted.container;
		expect(one(root, '[data-docs-lab-thread-bar="A1"]').textContent).toContain("Which audience?");
		expect(one(root, '[data-docs-lab-alias="A1"]').getAttribute("style")).toContain("--annotation-thread-accent");

		const input = one<HTMLInputElement>(root, 'input[aria-label="Reply to A1"]');
		expect(input.placeholder).toBe("Reply to A1…");
		// An empty reply sends nothing.
		pressKey(input, "Enter");
		await mounted.settle();
		expect(mounted.emitted).toEqual([]);

		typeInto(input, "  Developers  ");
		await mounted.settle();
		expect(pressKey(input, "Enter")).toBe(false);
		await mounted.settle();
		expect(input.value).toBe("");

		typeInto(input, "Ops too");
		await mounted.settle();
		one<HTMLButtonElement>(root, 'button[aria-label="Send reply to A1"]').click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([
			InlineThreadBarEvents.RequestedReply({ body: "Developers" }),
			InlineThreadBarEvents.RequestedReply({ body: "Ops too" }),
		]);
		await mounted.unmount();
	});
});
