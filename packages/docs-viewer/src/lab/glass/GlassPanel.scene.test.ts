import { describe, expect, it } from "bun:test";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { mountComponent } from "../../effect-ui/testing/mount";
import { one } from "../__tests__/events";
import { DOCK_DEFAULT_WIDTH, GlassPanel, GlassPanelEvents, GlassPanelProps } from "./GlassPanel";

// A root cannot place slots, so the panel mounts under a host that fills them and passes its events on.
const HostMessage = UiSchema.TaggedEnum({ ForwardedPanel: { event: GlassPanelEvents } });
const Host = Html.component({ name: "Host", props: GlassPanelProps, model: Schema.Null, message: HostMessage, events: GlassPanelEvents }).make({
	init: () => null,
	update: { ForwardedPanel: ($, { event }) => $.emit(event) },
	view: (h) =>
		GlassPanel(h, {
			props: h.props,
			slots: {
				header: [h.div.attr("data-testid", "custom-header").children("AI")],
				children: [h.p.attr("data-testid", "body").children("panel body")],
			},
			onEmit: (event) => HostMessage.ForwardedPanel({ event }),
		}),
});

const mount = (props: GlassPanelProps) => mountComponent<GlassPanelProps, GlassPanelEvents>(Host, props);

describe("GlassPanel", () => {
	it("draws the dock with its Edit and AI tabs, and asks the host for a tab", async () => {
		const mounted = await mount({ tab: "edit" });
		const panel = one(mounted.container, "[data-lab-dock]");
		expect(panel.getAttribute("role")).toBe("complementary");
		expect(panel.getAttribute("aria-label")).toBe("Lab panel");
		expect(panel.getAttribute("data-lab-float-mode")).toBe("dock");
		expect(panel.hasAttribute("data-lab-annotate-panel")).toBe(false);
		expect(panel.hasAttribute("hidden")).toBe(false);
		// The entrance, the region cap and the content height are the mounts' work: see GlassPanel.browser.test.ts.
		expect(panel.style.width).toBe(`${DOCK_DEFAULT_WIDTH}px`);
		expect(panel.style.top).toBe("12px");
		expect(panel.getAttribute("style")).toContain("right:var(--docs-lab-panel-right, 24px);");
		expect(panel.getAttribute("style")).toContain("-webkit-backdrop-filter:blur(var(--docs-lab-glass-blur, 13px))");

		const edit = one<HTMLButtonElement>(panel, '[data-lab-panel-tab="edit"]');
		const ai = one<HTMLButtonElement>(panel, '[data-lab-panel-tab="ai"]');
		expect([edit.getAttribute("aria-pressed"), ai.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
		expect(edit.textContent).toBe("Edit");
		expect(ai.querySelector("svg.lucide-sparkles")?.getAttribute("width")).toBe("12");
		expect(ai.title).toBe("AI workspace");
		expect(panel.querySelector("[data-lab-annotate-dot]")).toBeNull();
		expect(one(panel, "[data-lab-panel-scroller] > div").textContent).toBe("panel body");
		expect(one(panel, "[data-lab-panel-scroller] > div").hasAttribute("class")).toBe(false);

		ai.click();
		edit.click();
		await mounted.settle();
		expect(mounted.emitted.filter((event) => event._tag === "RequestedTab")).toEqual([
			GlassPanelEvents.RequestedTab({ tab: "ai" }),
			GlassPanelEvents.RequestedTab({ tab: "edit" }),
		]);
		await mounted.unmount();
	});

	it("switches to the annotate panel on the AI tab, with a fresh scroller", async () => {
		const mounted = await mount({ tab: "edit" });
		const scroller = one(mounted.container, "[data-lab-panel-scroller]");
		await mounted.setProps({ tab: "ai", busy: true, topInset: 20 });
		const panel = one(mounted.container, "[data-lab-dock]");

		expect(panel.getAttribute("aria-label")).toBe("AI workspace");
		expect(panel.getAttribute("data-lab-float-mode")).toBe("annotate");
		expect(panel.getAttribute("data-lab-annotate-panel")).toBe("");
		expect(panel.getAttribute("style")).toContain("width:var(--docs-action-pane-width, 520px);");
		expect(panel.style.top).toBe("20px");
		expect(one(panel, '[data-lab-panel-tab="ai"]').title).toBe("AI workspace — esc to finish");
		expect(one(panel, '[data-lab-panel-tab="ai"]').getAttribute("aria-pressed")).toBe("true");
		expect(one(panel, "[data-lab-annotate-dot]").getAttribute("data-lab-annotate-dot")).toBe("fast");
		expect(one(panel, '[data-lab-panel-tab="ai"]').textContent).toBe("Annotations");
		expect(one(panel, '[data-lab-panel-tab="edit"] svg.lucide-pencil')).toBeTruthy();
		expect(one(panel, "[data-lab-panel-scroller]")).not.toBe(scroller);
		expect(one(panel, "[data-lab-panel-scroller] > div").className).toBe("h-full");
		expect(one(panel, "[data-lab-panel-scroller]").textContent).toBe("panel body");
		await mounted.unmount();
	});

	it("shows the host's header in place of the tabs, and hides", async () => {
		const mounted = await mount({ tab: "ai", customHeader: true, hidden: true });
		const panel = one(mounted.container, "[data-lab-dock]");
		expect(one(panel, "header[data-lab-annotate-panel-header]").textContent).toBe("AI");
		expect(panel.querySelector("[data-lab-panel-tab]")).toBeNull();
		expect(panel.hasAttribute("hidden")).toBe(true);
		expect(panel.style.display).toBe("none");
		await mounted.unmount();
	});
});
