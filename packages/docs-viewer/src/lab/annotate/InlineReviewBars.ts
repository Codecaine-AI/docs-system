import type { Html } from "@effect/ui/html";

/** A compact request alias. Agent-authored aliases use the amber thread tone. */
export const AliasChip = <M>(h: Html.H<M>, { alias, author }: { readonly alias: string; readonly author?: "user" | "agent" | undefined }) => {
	const agent = author === "agent";
	return h.span
		.attr("data-docs-lab-alias", alias)
		.class("rounded-[var(--radius,2px)] border px-1 text-[length:var(--ds-font-size-micro)] font-bold")
		.style({
			color: agent ? "var(--annotation-thread-accent,#d29922)" : "var(--annotation-accent,#58a6ff)",
			borderColor: agent
				? "color-mix(in srgb, var(--annotation-thread-accent,#d29922) 45%, transparent)"
				: "color-mix(in srgb, var(--annotation-accent,#58a6ff) 40%, transparent)",
		})
		.children(alias);
};

