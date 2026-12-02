import { describe, expect, it } from "bun:test";

import { mountComponent } from "../../effect-ui/testing/mount";
import { hover, one, pressKey, typeInto } from "../__tests__/events";
import { InlineComposer, InlineComposerEvents, type InlineComposerProps } from "./InlineComposer";

const mount = (props: InlineComposerProps) => mountComponent<InlineComposerProps, InlineComposerEvents>(InlineComposer, props);

describe("InlineComposer", () => {
	it("queues a trimmed batch note on every Enter, modifiers included, and ignores an empty one", async () => {
		const mounted = await mount({});
		const root = mounted.container;
		const textarea = one<HTMLTextAreaElement>(root, "[data-docs-lab-composer] textarea");
		expect(textarea.placeholder).toBe("What should change here?");
		expect(textarea.getAttribute("rows")).toBe("2");
		expect(one(root, 'button[aria-label="Queue"]').getAttribute("data-docs-lab-composer-action")).toBe("batch");

		expect(pressKey(textarea, "Enter")).toBe(false);
		await mounted.settle();
		expect(mounted.emitted).toEqual([]);

		typeInto(textarea, "  Make it shorter  ");
		await mounted.settle();
		textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
		await mounted.settle();
		one<HTMLButtonElement>(root, 'button[aria-label="Queue"]').click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([
			InlineComposerEvents.RequestedSubmit({ body: "Make it shorter", disposition: "batch" }),
			InlineComposerEvents.RequestedSubmit({ body: "Make it shorter", disposition: "batch" }),
		]);
		await mounted.unmount();
	});

	it("files a document target as global, starts from the prefilled note, and lets Escape bubble", async () => {
		const mounted = await mount({ documentTarget: true, initialValue: "Existing note" });
		const root = mounted.container;
		const textarea = one<HTMLTextAreaElement>(root, "textarea");
		expect(textarea.value).toBe("Existing note");
		expect(textarea.placeholder).toBe("Note about the whole document");
		expect(pressKey(textarea, "Escape")).toBe(true);
		pressKey(textarea, "Enter");
		await mounted.settle();
		expect(mounted.emitted).toEqual([InlineComposerEvents.RequestedSubmit({ body: "Existing note", disposition: "global" })]);
		await mounted.unmount();
	});

	it("cancels from ×, and shows each control's tooltip while hovered", async () => {
		const mounted = await mount({ documentTarget: true });
		const root = mounted.container;
		const cancel = one<HTMLButtonElement>(root, 'button[aria-label="Cancel"]');
		expect(cancel.getAttribute("style")).toContain("--annotation-muted");

		hover(cancel.parentElement!, "pointerenter");
		hover(cancel, "pointerenter");
		await mounted.settle();
		expect(one(root, "[data-docs-lab-composer-tip]").textContent).toBe("Closeesc");
		expect(cancel.getAttribute("style")).toContain("--annotation-danger");
		hover(cancel, "pointerleave");
		hover(cancel.parentElement!, "pointerleave");
		await mounted.settle();
		expect(root.querySelector("[data-docs-lab-composer-tip]")).toBeNull();

		hover(one(root, 'button[aria-label="Queue"]').parentElement!, "pointerenter");
		await mounted.settle();
		expect(one(root, "[data-docs-lab-composer-tip]").textContent).toBe("Queue · document⏎");

		cancel.click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([InlineComposerEvents.RequestedCancel()]);
		await mounted.unmount();
	});
});
