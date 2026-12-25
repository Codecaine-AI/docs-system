import { type Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema, Stream } from "effect";
import { cn } from "../../ui/cn";
import { LINK_TARGET_CLASSES, LINK_TARGET_LIT_CLASSES } from "./classes";
import { pinClears } from "./pin-clears";

/**
 * The linking engine — ONE group per block instance scoping a set of
 * string keys across that block's panels (R3, painted extents):
 *
 *  - hover OR focus on any target lights EVERY target with the same key
 *    in the group (`data-lit="true"` + the lit wash/rail classes);
 *  - click (or Enter/Space) toggles a pin for the key — the pin survives
 *    hover-out; a second click, or pinning another key, unpins;
 *  - Escape, or a press outside every linked target, clears the pin;
 *  - a pinned key paints the same wash and rail as a lit one, so a pinned
 *    span reads as one highlighted section, not a ring around each line;
 *  - linkable targets get tabindex=0, so the whole scheme is keyboard
 *    reachable.
 *
 * Targets emit data attributes for tests and styling: `data-link-key`,
 * `data-lit="true"`, `data-pinned="true"`. Keys are meaningful only within
 * their group — two LinkGroups never light each other.
 *
 * LinkGroup is headless and renders no DOM of its own. The consumer draws its
 * panels in the `view` closure and passes the closure's `linkGroup` to every
 * view that holds a target (`CodeLines`, `LinkTarget`, `linkTarget`):
 *
 *   LinkGroup(h, { view: (linkGroup) => CodeLines(h, { lines, linkGroup }) })
 *
 * Give each group of one parent its own `key`.
 */

const LinkGroupModel = Schema.Struct({
  hoverKey: Schema.NullOr(Schema.String),
  focusKey: Schema.NullOr(Schema.String),
  pinnedKey: Schema.NullOr(Schema.String),
});

const LinkGroupMessage = UiSchema.TaggedEnum({
  EnteredTarget: { key: Schema.String },
  LeftTarget: {},
  FocusedTarget: { key: Schema.String },
  BlurredTarget: {},
  ClickedTarget: { key: Schema.String },
  PressedTargetKey: { key: Schema.String },
  PressedEscape: {},
  PressedOutsideTargets: {},
});

/** The tags a link target can be. */
const TARGET_TAGS = ["div", "button", "span", "li"] as const;

const togglePin = (pinnedKey: string | null, key: string) => ({ pinnedKey: pinnedKey === key ? null : key });

const LinkGroupDef = Html.component({
  name: "LinkGroup",
  model: LinkGroupModel,
  message: LinkGroupMessage,
});

export const LinkGroup = LinkGroupDef.make({
  init: () => ({ hoverKey: null, focusKey: null, pinnedKey: null }),
  update: {
    EnteredTarget: ($, { key }) => $.evolve({ hoverKey: key }),
    LeftTarget: ($) => $.evolve({ hoverKey: null }),
    FocusedTarget: ($, { key }) => $.evolve({ focusKey: key }),
    BlurredTarget: ($) => $.evolve({ focusKey: null }),
    // A press also focuses the target. The pin takes over from that focus, so an unpinned target goes dark on hover-out.
    ClickedTarget: ($, { key }) => $.evolve({ ...togglePin($.model.pinnedKey, key), focusKey: null }),
    PressedTargetKey: ($, { key }) => $.evolve(togglePin($.model.pinnedKey, key)),
    PressedEscape: ($) => ($.model.pinnedKey === null ? $.model : $.evolve({ pinnedKey: null })),
    PressedOutsideTargets: ($) => ($.model.pinnedKey === null ? $.model : $.evolve({ pinnedKey: null })),
  },
  // Escape clears pins globally: every mounted group clears its own pin,
  // which together clears all pins in all groups. The group listens from
  // its mount, so a press right after a pin still clears it.
  subscriptions: () => [
    Subscription.make(
      "ClearPin",
      pinClears.pipe(
        Stream.map((clear) =>
          clear === "escape" ? LinkGroupMessage.PressedEscape() : LinkGroupMessage.PressedOutsideTargets()
        ),
      ),
    ),
  ],
  parts: (p, model) => {
    const pinnedIn = (keys: ReadonlyArray<string>) => model.pinnedKey !== null && keys.includes(model.pinnedKey);
    const litIn = (keys: ReadonlyArray<string>) =>
      [model.hoverKey, model.focusKey, model.pinnedKey].some((key) => key !== null && keys.includes(key));
    return {
      /** True while one of `keys` is hovered, focused or pinned. */
      lit: litIn,
      /** True while one of `keys` is the pinned key. */
      pinned: pinnedIn,
      /**
       * Wires one element into the group. `keys` is the key chain, primary
       * first: the element lights when any of its keys is active, and hover,
       * focus and click activate the primary key only.
       */
      target: p.part(TARGET_TAGS, (b, keys: ReadonlyArray<string>, focusable: boolean) => {
        const primary = keys[0] ?? "";
        return b
          .attrs({
            "data-link-key": keys.join(" "),
            "data-lit": litIn(keys) ? "true" : undefined,
            "data-pinned": pinnedIn(keys) ? "true" : undefined,
            tabindex: focusable ? "0" : undefined,
          })
          .on("pointerenter", LinkGroupMessage.EnteredTarget({ key: primary }))
          .on("pointerleave", LinkGroupMessage.LeftTarget())
          .on("focus", LinkGroupMessage.FocusedTarget({ key: primary }))
          .on("blur", LinkGroupMessage.BlurredTarget())
          .on("click", LinkGroupMessage.ClickedTarget({ key: primary }))
          .on(
            "keydown",
            ({ key }) => (key === "Enter" || key === " " ? LinkGroupMessage.PressedTargetKey({ key: primary }) : undefined),
            { preventDefault: true },
          );
      }),
    };
  },
});

/** What a LinkGroup's `view` closure gets. Pass it to every view that holds a target. */
export type LinkGroupParts = Component.Headless.Parts<typeof LinkGroup>;

/** A target's key, or key chain with the primary key first. Empty or missing keys leave the target inert. */
export type LinkKey = string | ReadonlyArray<string> | null | undefined;

/** One target's state in its group, and what wires it in. */
export type LinkTargetState = {
  /** True while this key is hovered, focused, or pinned in the group. */
  lit: boolean;
  /** True while this key is the group's pinned key. */
  pinned: boolean;
  /** cn() of base + lit link classes for the current state (empty when inert). */
  className: string;
  /** Applies the group's handlers and data attributes to a builder. Returns it as it is when inert. */
  target: <B extends { readonly "~Tag"?: (typeof TARGET_TAGS)[number] | undefined; readonly attr: (...args: any) => any }>(
    builder: B,
  ) => B;
};

const inert: LinkTargetState = { lit: false, pinned: false, className: "", target: (builder) => builder };

const keysOf = (linkKey: LinkKey): ReadonlyArray<string> =>
  typeof linkKey === "string" ? (linkKey === "" ? [] : [linkKey]) : (linkKey ?? []).filter(Boolean);

/**
 * Wires one element into the enclosing LinkGroup. Inert (no classes, no
 * handlers, no data attributes) when `linkKey` is empty or there is no
 * group (`linkGroup` is null) — so shared views can render standalone.
 *
 * `focusable: false` opts an element out of the tab order (handlers and
 * data attributes stay); default is tabindex=0 per the system contract.
 */
export const linkTarget = (
  linkGroup: LinkGroupParts | null | undefined,
  linkKey: LinkKey,
  options?: { readonly focusable?: boolean | undefined },
): LinkTargetState => {
  const keys = keysOf(linkKey);
  if (!linkGroup || keys.length === 0) return inert;
  const lit = linkGroup.lit(keys);
  const focusable = options?.focusable ?? true;
  return {
    lit,
    pinned: linkGroup.pinned(keys),
    className: cn(LINK_TARGET_CLASSES, lit && LINK_TARGET_LIT_CLASSES),
    target: (builder) => linkGroup.target(builder, keys, focusable) as typeof builder,
  };
};

/**
 * Convenience linkable `<div>` for prose rows (notes, property rows): the
 * engine's handlers, data attributes, and state classes. It returns the
 * builder: chain attributes and children on it.
 */
export const LinkTarget = <M>(
  h: Html.H<M>,
  options: {
    readonly linkGroup: LinkGroupParts | null | undefined;
    readonly linkKey: LinkKey;
    readonly focusable?: boolean | undefined;
    readonly class?: string | undefined;
  },
) => {
  const link = linkTarget(options.linkGroup, options.linkKey, { focusable: options.focusable });
  return link.target(h.div.class(cn(link.className, options.class)));
};
