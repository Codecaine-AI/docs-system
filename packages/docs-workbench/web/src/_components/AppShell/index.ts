import { Mount, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";

/**
 * The design-system app shell (templates/react-app-shell), as view functions:
 * a collapsible sidebar, a topbar, the main column and an optional inspector.
 * The host owns every state: the sidebar's collapsed flag, the inspector's
 * open flag, and what each slot holds. docs-workbench passes no nav sections
 * (its sidebar body is the docs tree), so the shell draws none.
 */

/** Content measure of `.ds-main`. Omit it for the default (`wide`). */
type Lane = "text" | "code" | "wide" | "full";

/**
 * Focus moves into the inspector on open and back to the opener on close. A
 * panel that mounts open (a deep link) leaves focus where it is.
 */
const MoveInspectorFocus = Mount.makeStream(
  "MoveInspectorFocus",
  { args: { open: Schema.Boolean } },
  (panel: HTMLElement, args, changes) =>
    Stream.callback<never>(Effect.fnUntraced(function*() {
      let wasOpen = args.open;
      let opener: HTMLElement | null = null;
      yield* Stream.runForEach(changes, ({ open }) =>
        Effect.sync(() => {
          if (open === wasOpen) return;
          wasOpen = open;
          const document = panel.ownerDocument;
          if (open) {
            const active = document.activeElement;
            opener = active instanceof HTMLElement ? active : null;
            panel.querySelector<HTMLButtonElement>(".ds-inspector-header button")?.focus({ preventScroll: true });
            return;
          }
          const focused = document.activeElement;
          if (!focused || focused === document.body || panel.contains(focused)) {
            opener?.focus({ preventScroll: true });
          }
          opener = null;
        })).pipe(Effect.forkScoped);
    })),
);

// The shell's own glyphs. `focusable` is not in the typed SVG attribute list,
// so the bag is a plain record, as docs-viewer's LucideIcon passes its own.
const GLYPH_ATTRS: Readonly<Record<string, string>> = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
  focusable: "false",
};

const CloseGlyph = <M>(h: Html.H<M>) => h.svg.attrs(GLYPH_ATTRS).children(h.path.attr("d", "M6 6l12 12M18 6 6 18"));

const SidebarToggleGlyph = <M>(h: Html.H<M>) =>
  h.svg
    .attrs(GLYPH_ATTRS)
    .children(
      h.rect.attrs({ x: "3", y: "3", width: "18", height: "18", rx: "2" }),
      h.path.attr("d", "M9 3v18"),
      h.path.attrs({ class: "ds-sidebar-toggle-arrow", d: "m16 9-3 3 3 3" }),
    );

type AppShellInspector<M> = {
  readonly title: string;
  /** Mirrors `data-inspector` on the shell. Drives focus in and out. */
  readonly open: boolean;
  /** Sent by the close button and by Escape inside the panel. */
  readonly onClose: M;
  readonly content: View.Input<M>;
};

export type AppShellOptions<M> = {
  /** Sidebar title. */
  readonly appName: View.Input<M>;
  /** Page title: the topbar `h1`. */
  readonly title: View.Input<M>;
  /** Topbar buttons, right-aligned. */
  readonly actions: View.Input<M>;
  readonly lane?: Lane | undefined;
  readonly collapsed: boolean;
  readonly onToggleSidebar: M;
  /** Sent by the skip link. The host focuses `MainContent`: the hash is the route, so the link must not change it. */
  readonly onSkipToContent: M;
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  readonly shortcut: string;
  /** Content of `.ds-sidebar-body`. */
  readonly sidebarBody: View.Input<M>;
  /** Optional right-hand panel. Stays mounted while closed so it can slide out. */
  readonly inspector: AppShellInspector<M> | null;
  readonly children: View.Input<M>;
};

/** The main column: the skip link moves focus to it. */
export const MainContent = Html.ref("MainContent", "main");

const SIDEBAR_ID = "ds-sidebar";
const INSPECTOR_ID = "ds-inspector";

export const AppShell = <M>(h: Html.H<M>, options: AppShellOptions<M>) => {
  const { collapsed, inspector } = options;
  return h.div
    .attrs({
      class: "ds-shell",
      "data-sidebar": collapsed ? "collapsed" : "expanded",
      "data-inspector": inspector?.open ? "open" : "closed",
    })
    .children(
      h.a
        .attrs({ class: "ds-skip-link", href: "#ds-main" })
        .on("click", options.onSkipToContent, { preventDefault: true })
        .children("Skip to content"),
      h.aside.attrs({ class: "ds-sidebar", id: SIDEBAR_ID, "aria-label": "Sidebar" }).children(
        h.div.class("ds-sidebar-header").children(
          h.span.class("ds-sidebar-title").children(options.appName),
          h.button
            .attrs({
              type: "button",
              class: "ds-shell-icon-button ds-sidebar-toggle",
              "aria-label": "Toggle sidebar",
              "aria-expanded": collapsed ? "false" : "true",
              "aria-controls": SIDEBAR_ID,
              "aria-keyshortcuts": "Meta+\\ Control+\\",
              title: `${collapsed ? "Expand" : "Collapse"} sidebar (${options.shortcut})`,
            })
            .on("click", options.onToggleSidebar)
            .children(SidebarToggleGlyph(h)),
        ),
        h.div.class("ds-sidebar-body").children(options.sidebarBody),
      ),
      h.div.class("ds-workspace").children(
        h.header.class("ds-topbar").children(
          h.h1.class("ds-topbar-title").children(options.title),
          h.div.class("ds-topbar-actions").children(options.actions),
        ),
        h.main
          .ref(MainContent)
          .attrs({ class: "ds-main", id: "ds-main", tabindex: "-1", "data-lane": options.lane })
          .children(options.children),
      ),
      inspector &&
        h.aside
          .attrs({ class: "ds-inspector", id: INSPECTOR_ID, "aria-label": inspector.title })
          // IME composition owns Escape: the inspector stays open. The handled
          // Escape is cancelled, so document listeners (the side peek, a
          // page's own Escape) can tell it was taken.
          .on("keydown", ({ key, composing }) => (key === "Escape" && !composing ? inspector.onClose : undefined), {
            preventDefault: true,
          })
          .onMount(MoveInspectorFocus({ open: inspector.open }))
          .children(
            h.div.class("ds-inspector-header").children(
              h.h2.class("ds-inspector-title").children(inspector.title),
              h.button
                .attrs({ type: "button", class: "ds-shell-icon-button", "aria-label": `Close ${inspector.title}` })
                .on("click", inspector.onClose)
                .children(CloseGlyph(h)),
            ),
            h.div.class("ds-inspector-body").children(inspector.content),
          ),
    );
};
