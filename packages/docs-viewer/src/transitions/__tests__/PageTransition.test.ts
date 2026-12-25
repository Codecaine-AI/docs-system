import { afterEach, beforeEach, expect, it, mock } from "bun:test";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { mountComponent, type Mounted } from "../../effect-ui/testing/mount";
import { PageTransition } from "../PageTransition";

// A root cannot place slots, so the transition mounts under a host that fills its content.
const HostProps = Schema.Struct({ pageKey: Schema.String, ready: Schema.optionalKey(Schema.Boolean), text: Schema.String });
type HostProps = typeof HostProps.Type;
const Host = Html.component({ name: "Host", props: HostProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    PageTransition(h, {
      props: h.props.ready === undefined ? { pageKey: h.props.pageKey } : { pageKey: h.props.pageKey, ready: h.props.ready },
      slots: { children: [h.span.children(h.props.text)] },
    }),
});

const originalAnimate = HTMLElement.prototype.animate;
const originalMatchMedia = window.matchMedia;
let animations: Array<{ finish: () => void; cancel: ReturnType<typeof mock>; duration: number }>;
let mounted: Mounted<HostProps, never> | undefined;
beforeEach(() => {
  animations = [];
  HTMLElement.prototype.animate = function (_frames, options) {
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    const cancel = mock(() => {});
    animations.push({ finish, cancel, duration: (options as KeyframeAnimationOptions).duration as number });
    return { finished, cancel } as unknown as Animation;
  };
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  HTMLElement.prototype.animate = originalAnimate;
  window.matchMedia = originalMatchMedia;
});

const render = async (props: HostProps) => {
  mounted = await mountComponent<HostProps>(Host, props);
  return mounted;
};
const root = () => mounted!.container.firstElementChild as HTMLElement;
const text = () => root().textContent;
const finish = async (index: number) => {
  animations[index]!.finish();
  await mounted!.settle();
  await mounted!.settle();
};

it("fades out the old page, waits for data, then fades in the new page", async () => {
  const view = await render({ pageKey: "a", text: "Page A" });
  await view.setProps({ pageKey: "b", ready: false, text: "Loading B" });
  expect(text()).toBe("Page A");
  expect(animations[0]!.duration).toBe(80);
  expect(root().hasAttribute("inert")).toBe(true);
  expect(root().getAttribute("aria-busy")).toBe("true");
  await finish(0);
  expect(text()).not.toContain("Loading B");
  expect(root().style.opacity).toBe("0");
  expect(root().getAttribute("data-docs-page-transition")).toBe("wait");
  await view.setProps({ pageKey: "b", text: "Page B" });
  await view.settle();
  expect(text()).toBe("Page B");
  expect(animations[1]!.duration).toBe(120);
  await finish(1);
  expect(root().getAttribute("data-docs-page-transition")).toBe("idle");
  expect(root().hasAttribute("inert")).toBe(false);
  expect(root().getAttribute("aria-busy")).toBe("false");
});

it("updates edits on the same page without animating", async () => {
  const view = await render({ pageKey: "a", text: "Before" });
  await view.setProps({ pageKey: "a", text: "After" });
  expect(text()).toBe("After");
  expect(animations).toHaveLength(0);
});

it("cancels stale navigation and recovers when returning to the outgoing page", async () => {
  const view = await render({ pageKey: "a", text: "Page A" });
  await view.setProps({ pageKey: "b", text: "Page B" });
  await view.setProps({ pageKey: "c", text: "Page C" });
  expect(animations[0]!.cancel).toHaveBeenCalled();
  await finish(0);
  expect(text()).toBe("Page A");
  await view.setProps({ pageKey: "a", text: "Page A" });
  await view.settle();
  expect(root().getAttribute("data-docs-page-transition")).toBe("idle");
  expect(root().hasAttribute("inert")).toBe(false);
  expect(text()).toBe("Page A");
});

it("recovers when the page changes and changes back before the fade starts", async () => {
  const view = await render({ pageKey: "a", text: "Page A" });
  void view.setProps({ pageKey: "b", text: "Page B" });
  await Promise.resolve();
  await view.setProps({ pageKey: "a", text: "Page A" });
  await view.settle();
  await view.settle();
  expect(root().getAttribute("data-docs-page-transition")).toBe("idle");
  expect(root().hasAttribute("inert")).toBe(false);
  expect(text()).toBe("Page A");
});

it.each([
  ["skips animations for reduced motion", async () => {
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    const view = await render({ pageKey: "a", text: "Page A" });
    await view.setProps({ pageKey: "b", text: "Page B" });
    await view.settle();
    expect(text()).toBe("Page B");
    expect(animations).toHaveLength(0);
  }],
  ["supports disabling transitions and zero durations", async () => {
    const view = await render({ pageKey: "a", text: "Page A" });
    root().style.setProperty("--docs-page-transition-type", "none");
    await view.setProps({ pageKey: "b", text: "Page B" });
    await view.settle();
    expect(text()).toBe("Page B");
    expect(animations).toHaveLength(0);
  }],
])("%s", (_title: string, run: () => Promise<void>) => run());

it("reads the host's custom timing and cancels animations on unmount", async () => {
  const view = await render({ pageKey: "a", text: "Page A" });
  root().style.setProperty("--docs-page-fade-out", "240ms");
  await view.setProps({ pageKey: "b", text: "Page B" });
  expect(animations[0]!.duration).toBe(240);
  await view.unmount();
  mounted = undefined;
  expect(animations[0]!.cancel).toHaveBeenCalled();
});
