import { Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { MonitorPlayIcon, PlayIcon, SquareArrowOutUpRightIcon, SquareIcon } from "../../effect-ui/icons";
import { flatView } from "../../effect-ui/view";
import {
  APP_EMBED_DEFAULT_HEIGHT,
  APP_EMBED_MAX_HEIGHT,
  APP_EMBED_MIN_HEIGHT,
} from "@codecaine-ai/docs-model";
import { AppEmbedRef, claimLiveAppEmbed, type AppEmbedHost } from "./app-embed-host";
import {
  MEDIA_FOCUS_RING,
  MEDIA_GHOST_BUTTON,
  MEDIA_HEAD_CLASSES,
  MEDIA_HEAD_TEXT,
  MEDIA_PANEL_CLASS,
  MEDIA_PANEL_FILL,
  MEDIA_PRIMARY_BUTTON,
  MediaHeadContent,
} from "./media-panel";

export const APP_EMBED_LABEL = "App";

export const APP_EMBED_AGENT_DESCRIPTION =
  "A live view of an app a codebase declares, rendered from typed props: { codebase?: string; app: string; view?: string; params?: string; title?: string; height?: number; poster?: string }. `app` is the app id the codebase declares, `view` a view id inside it, `params` an extra query string without a leading '?'. `codebase` is a Codebase ent_ id; omit it for the codebase whose docs project holds this doc. The doc stores no URL: the host resolves the reference when the page renders. Before the reader presses Start the panel shows `poster` (a bundle image asset such as \"./assets/images/app.png\") or a plain placeholder, with the title, the view, and one Start button stacked near the top of the panel (on a readable card over the poster). Start loads the app in a sandboxed iframe (scripts, pointer lock, and downloads; no same-origin access), `height` px tall (240 to 2000, default 480), with Stop and Open in new window controls. One app runs per window: starting one stops the other. A host that cannot run the app shows a quiet \"App not available here\" note with the title, app, and view.";

/**
 * The app-embed panel reuses the media panel (media-panel.ts): tile, title and
 * a mono app/view note in the head, the poster or the live app in the body.
 * The body keeps the frame height before and after Start, so starting an app
 * does not move the page. Class strings are shared by both surfaces, since the
 * editor's atom node view renders this component.
 */
const APP_EMBED_FIGURE_CLASSES = `not-prose my-6 min-w-0 rounded-[var(--radius,2px)] border border-[color:var(--docs-rule,#e6e5e3)] ${MEDIA_PANEL_CLASS} ${MEDIA_PANEL_FILL}`;
const APP_EMBED_BUTTON_CLASSES = `${MEDIA_GHOST_BUTTON} ${MEDIA_FOCUS_RING} no-underline`;
const APP_EMBED_BODY_CLASSES = "relative w-full overflow-hidden bg-[var(--docs-page,#fdfdfd)]";
const APP_EMBED_POSTER_CLASSES = "block h-full w-full object-cover";
/*
 * Before Start the body keeps the frame's full height (starting moves nothing
 * on the page), but the title, view and Start sit near its top: the layer
 * places the group one large section gap (--ds-space-12) below the head,
 * centred across. A tall embed whose foot is below the fold still shows its
 * Start. Start is the panel's one primary control; the head carries no Start.
 *
 * Over a poster the same group sits at the same place on a page-fill card, so
 * the text stays readable on any image. Without a poster the group keeps the
 * card's padding and a transparent border, so Start lands at the same offset.
 */
const APP_EMBED_START_LAYER_CLASSES =
  "absolute inset-0 flex flex-col items-center justify-start px-[var(--ds-space-3)] pt-[var(--ds-space-12)]";
const APP_EMBED_START_GROUP_CLASSES =
  "flex max-w-full flex-col items-center gap-[var(--ds-space-1)] rounded-[var(--radius,var(--ds-radius-base))] border px-[var(--ds-space-4)] py-[var(--ds-space-3)] text-center text-[length:var(--ds-font-size-ui-md)] text-[color:var(--docs-muted,var(--ds-color-text-muted))]";
const APP_EMBED_START_GROUP_PLAIN_CLASSES = `${APP_EMBED_START_GROUP_CLASSES} border-transparent`;
const APP_EMBED_START_GROUP_CARD_CLASSES = `${APP_EMBED_START_GROUP_CLASSES} border-[color:var(--docs-rule,var(--ds-color-border-default))] bg-[var(--docs-page,var(--ds-color-surface-page))]`;
const APP_EMBED_START_TITLE_CLASSES = "font-semibold text-[color:var(--docs-ink,var(--ds-color-text-ink))] wrap-anywhere";
const APP_EMBED_START_VIEW_CLASSES = "font-mono text-[length:var(--ds-font-size-ui-xs)] wrap-anywhere";
const APP_EMBED_START_BUTTON_ROW_CLASSES = "mt-[var(--ds-space-2)]";
const APP_EMBED_START_CLASSES = `${MEDIA_PRIMARY_BUTTON} ${MEDIA_FOCUS_RING}`;
const APP_EMBED_FRAME_CLASSES = "block h-full w-full border-0 bg-[var(--docs-page,#fdfdfd)]";
const APP_EMBED_UNAVAILABLE_CLASSES =
  "not-prose my-6 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-[var(--radius,2px)] border border-dashed border-[color:var(--docs-rule,#e6e5e3)] p-3 text-[length:var(--ds-font-size-ui-md)] text-[color:var(--docs-muted,#666562)]";
const APP_EMBED_UNAVAILABLE_TITLE_CLASSES = "font-semibold text-[color:var(--docs-text,#2a2a2a)] wrap-anywhere";
const APP_EMBED_UNAVAILABLE_REF_CLASSES = "font-mono text-[length:var(--ds-font-size-ui-xs)] wrap-anywhere";

/** The sandbox an app runs in: its own scripts and input, never the page's origin. */
export const APP_EMBED_SANDBOX = "allow-scripts allow-pointer-lock allow-downloads";
export const APP_EMBED_ALLOW = "fullscreen; autoplay";

export function clampAppEmbedHeight(height: number | undefined): number {
  if (typeof height !== "number" || !Number.isFinite(height)) return APP_EMBED_DEFAULT_HEIGHT;
  return Math.min(APP_EMBED_MAX_HEIGHT, Math.max(APP_EMBED_MIN_HEIGHT, Math.round(height)));
}

/** `app · view`, the mono reference note in the head and the unavailable state. */
function appEmbedRefLabel(app: string, view: string | undefined): string {
  return [app, view].filter(Boolean).join(" · ");
}

/** The host, as a prop: it holds functions, so it has no data encoding and compares by identity. */
const AppEmbedHostProp = Schema.declare((value: unknown): value is AppEmbedHost =>
  typeof value === "object" && value !== null && typeof (value as AppEmbedHost).resolve === "function"
);

export type AppEmbedBlockProps = {
  id: string;
  codebase?: string | undefined;
  app: string;
  view?: string | undefined;
  params?: string | undefined;
  title?: string | undefined;
  height?: number | undefined;
  /** The poster as the host resolved it (a fetchable URL). */
  poster?: string | undefined;
  host?: AppEmbedHost | undefined;
};

/** The reference without its empty parts, as the host's `resolve` gets it. */
const referenceOf = ({ codebase, app, view, params }: AppEmbedBlockProps): AppEmbedRef => ({
  app,
  ...(codebase ? { codebase } : {}),
  ...(view ? { view } : {}),
  ...(params ? { params } : {}),
});

/**
 * App embed block: the host resolves the reference; the reader presses Start
 * to run the app in a sandboxed iframe. Only one embed is live per window
 * (claimLiveAppEmbed). While live, the host's `subscribe` change reloads the
 * frame by setting its src again. A new reference starts a fresh panel, so a
 * running app stops when the doc points the block at another app.
 */
export const AppEmbedBlock = <M>(h: Html.H<M>, props: AppEmbedBlockProps) => {
  const reference = referenceOf(props);
  return AppEmbedPanel(h, {
    key: `${props.id}:${JSON.stringify(reference)}`,
    props: {
      id: props.id,
      reference,
      title: props.title,
      height: props.height,
      poster: props.poster,
      host: props.host,
    },
  });
};

const AppEmbedPanelProps = Schema.Struct({
  id: Schema.String,
  reference: AppEmbedRef,
  title: Schema.optional(Schema.String),
  height: Schema.optional(Schema.Number),
  poster: Schema.optional(Schema.String),
  host: Schema.optional(AppEmbedHostProp),
});

/** A live session: the src the iframe loaded at Start, the current src after reloads (the Open link follows it), and how many reloads the host asked for. */
const Session = Schema.Struct({ initialSrc: Schema.String, src: Schema.String, reloads: Schema.Number });

const AppEmbedPanelMessage = UiSchema.TaggedEnum({
  ClickedStart: {},
  ClickedStop: {},
  /** Another embed in this window started: this one stops. */
  StartedOtherEmbed: {},
  /** The host reported that the app behind the reference changed. */
  ChangedApp: {},
});
type AppEmbedPanelMessage = typeof AppEmbedPanelMessage.Type;

/**
 * Sets the live frame's src again on each reload the host asks for, which
 * reloads it even when the URL is the same. The first src is the attribute
 * the view rendered.
 */
const ReloadAppFrame = Mount.makeStream(
  "ReloadAppFrame",
  { args: { src: Schema.String, reloads: Schema.Number } },
  (frame: HTMLIFrameElement, _args, changes) =>
    Stream.callback<never>(Effect.fnUntraced(function*() {
      yield* Stream.runForEach(Stream.drop(changes, 1), ({ src }) => Effect.sync(() => {
        frame.src = src;
      })).pipe(Effect.forkScoped);
    })),
);

/** While live, this embed holds the window's one claim: another embed's Start stops it. */
const liveClaim = Subscription.make(
  "liveAppEmbed",
  Stream.callback<AppEmbedPanelMessage>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => claimLiveAppEmbed(() => Queue.offerUnsafe(queue, AppEmbedPanelMessage.StartedOtherEmbed()))),
      (release) => Effect.sync(release),
    )
  ),
);

/** While live, the host's change notices for the reference. */
const appChanges = (host: AppEmbedHost, reference: AppEmbedRef) =>
  Subscription.make("appEmbedChanges", JSON.stringify(reference), () =>
    Stream.callback<AppEmbedPanelMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => host.subscribe!(reference, () => Queue.offerUnsafe(queue, AppEmbedPanelMessage.ChangedApp()))),
        (unsubscribe) => Effect.sync(unsubscribe),
      )
    ));

const AppEmbedPanel = Html.component({
  name: "AppEmbedPanel",
  props: AppEmbedPanelProps,
  model: Schema.Struct({ session: Schema.NullOr(Session) }),
  message: AppEmbedPanelMessage,
}).make({
  init: () => ({ session: null }),
  update: {
    // Resolve again: the app may have moved since this panel rendered.
    ClickedStart: ($) => {
      const start = $.props.host?.resolve($.props.reference);
      return start ? $.evolve({ session: { initialSrc: start.src, src: start.src, reloads: 0 } }) : $.model;
    },
    ClickedStop: ($) => $.evolve({ session: null }),
    StartedOtherEmbed: ($) => $.evolve({ session: null }),
    // A change re-resolves and sets the frame's src again, which reloads it.
    ChangedApp: ($) => {
      const next = $.props.host?.resolve($.props.reference);
      return next
        ? $.evolve({ session: (session) => session && { ...session, src: next.src, reloads: session.reloads + 1 } })
        : $.evolve({ session: null });
    },
  },
  // Only a live embed claims the window and listens for changes.
  subscriptions: ({ model, props }) =>
    model.session === null ? [] : [
      liveClaim,
      props.host?.subscribe ? appChanges(props.host, props.reference) : null,
    ],
  view: (h, { session }) => {
    const { id, title, height, poster, host, reference } = h.props;
    const { app, view } = reference;
    // `resolve` is cheap and synchronous by contract (app-embed-host.ts).
    const resolved = app && host ? host.resolve(reference) : null;
    const live = session !== null;
    const frameHeight = clampAppEmbedHeight(height);
    const label = title ?? APP_EMBED_LABEL;
    const refLabel = appEmbedRefLabel(app, view);

    // A stopped embed with nothing to run shows the quiet unavailable note.
    if (!resolved && !live) {
      return h.div
        .attrs({
          class: APP_EMBED_UNAVAILABLE_CLASSES,
          "data-docs-block-type": "app-embed",
          "data-source-id": id,
          "data-app-embed-state": "unavailable",
        })
        .children(
          h.span.class(APP_EMBED_UNAVAILABLE_TITLE_CLASSES).children("App not available here"),
          title ? h.span.class("wrap-anywhere").children(title) : null,
          refLabel ? h.span.class(APP_EMBED_UNAVAILABLE_REF_CLASSES).children(refLabel) : null,
        );
    }

    const startButton = h.button
      .attrs({ type: "button", class: APP_EMBED_START_CLASSES, "aria-label": `Start ${label}` })
      .on("click", AppEmbedPanelMessage.ClickedStart())
      .children(PlayIcon(h, { size: 14, "stroke-width": 2, "aria-hidden": "true" }), "Start");

    return h.figure
      .attrs({
        class: APP_EMBED_FIGURE_CLASSES,
        "data-docs-block-type": "app-embed",
        "data-source-id": id,
        "data-app-embed-state": live ? "live" : "idle",
      })
      .children(
        h.div.class(`${MEDIA_HEAD_CLASSES} ${MEDIA_HEAD_TEXT}`).children(
          MediaHeadContent(h, {
            icon: MonitorPlayIcon,
            title: label,
            meta: refLabel || undefined,
            children: session
              ? flatView(
                h.a
                  .attrs({ href: session.src, target: "_blank", rel: "noopener noreferrer", class: APP_EMBED_BUTTON_CLASSES })
                  .children(SquareArrowOutUpRightIcon(h, { size: 12, "stroke-width": 2, "aria-hidden": "true" }), "Open in new window"),
                h.button
                  .attrs({ type: "button", class: APP_EMBED_BUTTON_CLASSES })
                  .on("click", AppEmbedPanelMessage.ClickedStop())
                  .children(SquareIcon(h, { size: 12, "stroke-width": 2, "aria-hidden": "true" }), "Stop"),
              )
              : null,
          }),
        ),
        h.div.class(APP_EMBED_BODY_CLASSES).style({ height: `${frameHeight}px` }).children(
          session
            ? h.iframe
              .attrs({
                src: session.initialSrc,
                title: label,
                sandbox: APP_EMBED_SANDBOX,
                allow: APP_EMBED_ALLOW,
                loading: "lazy",
                class: APP_EMBED_FRAME_CLASSES,
                "data-app-embed-frame": "",
              })
              .onMount(ReloadAppFrame({ src: session.src, reloads: session.reloads }))
            : flatView(
              poster
                ? h.img.attrs({ src: poster, alt: "", class: APP_EMBED_POSTER_CLASSES, loading: "lazy", decoding: "async" })
                : null,
              h.div.class(APP_EMBED_START_LAYER_CLASSES).children(
                h.div.class(poster ? APP_EMBED_START_GROUP_CARD_CLASSES : APP_EMBED_START_GROUP_PLAIN_CLASSES).children(
                  h.span.class(APP_EMBED_START_TITLE_CLASSES).children(label),
                  view ? h.span.class(APP_EMBED_START_VIEW_CLASSES).children(view) : null,
                  h.div.class(APP_EMBED_START_BUTTON_ROW_CLASSES).children(startButton),
                ),
              ),
            ),
        ),
      );
  },
});
