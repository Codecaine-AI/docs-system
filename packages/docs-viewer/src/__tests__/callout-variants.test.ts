import { afterEach, describe, expect, it } from "bun:test";
import { CalloutDocsBlock, calloutLabel } from "../components/rich-text/CalloutDocsBlock";
import { mountView, type Mounted } from "../effect-ui/testing/mount";

/**
 * Every callout renders ONE note card: the retired `variant` prop is still
 * read and stamped on data-callout-variant (so docs round-trip), but the
 * layout no longer changes with it. The card's type is PRINTED — the kind
 * when set, else the tone name, in sentence case — never tooltip-only; the
 * tone glyph is decorative.
 */

const mounted: Array<Mounted<unknown, never>> = [];
afterEach(async () => {
  for (const mount of mounted.splice(0)) await mount.unmount();
});

const callout = new CalloutDocsBlock();

async function renderCallout({ variant, ...data }: { tone: string; variant?: string | undefined; title?: string; kind?: string }) {
  const mount = await mountView((h) =>
    callout.render(
      h,
      {
        tag: "Callout",
        type: "callout",
        targetKind: "callout",
        sourceId: null,
        data: { ...data, ...(variant === undefined ? {} : { variant }), body: "Body text." },
      },
      { renderMarkdown: (h, body) => h.p.children(body) },
    )
  );
  mounted.push(mount as Mounted<unknown, never>);
  return mount.container.querySelector('[data-docs-block-type="callout"]') as HTMLElement;
}

/** Rendered text, minus the component's inline stylesheet. */
const visibleText = (aside: HTMLElement) =>
  Array.from(aside.children)
    .filter((child) => child.tagName !== "STYLE")
    .map((child) => child.textContent)
    .join("");

describe("callout variants", () => {
  it.each([
    ["eyebrow", "eyebrow"],
    ["hairline", "hairline"],
    ["rail", "rail"],
    ["tab", "tab"],
    [undefined, "eyebrow"],
    ["card", "eyebrow"],
  ])("variant %p renders as %p", async (variant, expected) => {
    const aside = await renderCallout({ tone: "warning", variant, title: "Check this" });
    expect(aside.getAttribute("data-callout-variant")).toBe(expected);
  });

  it("prints the type label: the tone name, or the kind when set", async () => {
    const toned = await renderCallout({ tone: "risk", variant: "tab" });
    expect(visibleText(toned)).toBe("RiskBody text.");
    const icon = toned.querySelector("[data-callout-icon]");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.hasAttribute("data-tip")).toBe(false);
    expect(icon?.hasAttribute("title")).toBe(false);

    const kinded = await renderCallout({ tone: "info", kind: "Requirement", title: "Keep ids" });
    expect(kinded.querySelector("[data-callout-label]")?.textContent).toBe("Requirement");
    expect(kinded.querySelector("[data-callout-title]")?.textContent).toBe("Keep ids");
    expect(visibleText(kinded)).toBe("RequirementKeep idsBody text.");
  });
});

describe("calloutLabel", () => {
  it.each([
    [undefined, "warning", "Warning"],
    ["", "decision", "Decision"],
    ["gotcha", "warning", "Gotcha"],
    ["Boundary under review", "warning", "Boundary under review"],
    ["OPEN QUESTION", "info", "Open question"],
    ["API change", "info", "API change"],
    [undefined, "unknown-tone", "Info"],
  ])("kind %p on tone %p prints %p", (kind, tone, label) => {
    expect(calloutLabel(kind, tone)).toBe(label);
  });
});
