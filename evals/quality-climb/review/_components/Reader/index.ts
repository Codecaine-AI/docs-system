import { Component, Mount } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { validateSequenceDocument, type SequenceDocument } from "@codecaine-ai/sequence/schema";
import {
  DOC_SURFACE_TYPOGRAPHY_CLASSES,
  DocBlockRenderer,
  DocBlockRendererProps,
  type DocBlockRendererHost,
} from "../../../../../packages/docs-viewer/src/render/DocBlockRenderer";
import { staticRendererHost } from "../../../../../packages/docs-workbench/web/src/_components/DocPage/renderer-hosts";
import { StandaloneCanvasEmbed } from "../../../../../packages/docs-workbench/web/src/shared/_components/CanvasEmbed";
import { StandaloneSequenceEmbed } from "../../../../../packages/docs-workbench/web/src/shared/_components/SequenceEmbed";
import { loadDocsFonts } from "../../../../../packages/docs-workbench/web/src/shared/docs-fonts";
import "./styles.css";

const Chapter = Schema.Struct({
  doc: DocBlockRendererProps.fields.document,
  assets: Schema.Record(Schema.String, Schema.Unknown),
});
const Page = Schema.Struct({
  ...Chapter.fields,
  related: Schema.optional(Schema.Array(Chapter)),
  calloutHeading: Schema.optional(Schema.Literal("title")),
});

// Keep the opaque src as the lookup key. Passing src to either Workbench embed
// would also start its server load, even with initialDocument supplied.
function readerHost(assets: typeof Page.Type.assets): DocBlockRendererHost {
  return {
    ...staticRendererHost(""),
    appEmbeds: {
      resolve({ app }) {
        const src = assets[app];
        return typeof src === "string" && src.startsWith("data:text/html;charset=utf-8,") ? { src } : null;
      },
    },
    resolveAssetSrc(src) {
      const asset = assets[src];
      return typeof asset === "string" && asset.startsWith("data:") ? asset : "data:,";
    },
    renderCanvas(h, { id, src, title, view }) {
      const result = validateInteractiveCanvasDocument(src && assets[src]);
      if (!result.ok) return h.p.attr("role", "alert").children("Canvas unavailable.");
      return StandaloneCanvasEmbed(h, {
        key: `canvas:${id}`,
        props: { id, title, view, initialDocument: result.document },
      });
    },
    renderSequence(h, { id, src, title }) {
      const diagram = src && assets[src];
      if (!validateSequenceDocument(diagram).ok) return h.p.attr("role", "alert").children("Sequence unavailable.");
      return StandaloneSequenceEmbed(h, {
        key: `sequence:${id}`,
        props: { id, title, initialDocument: diagram as SequenceDocument },
      });
    },
  };
}

// Keep guide jumps in this option. Even a modified click must never open
// another tab, change the queue URL or navigate the neighboring reader.
function follow(article: HTMLElement, event: Event, history: HTMLElement[]) {
  const back = event instanceof KeyboardEvent && event.key === "Escape" && history.length;
  if (back) {
    const previous = history.pop()!;
    for (const page of article.querySelectorAll<HTMLElement>("[data-chapter]")) page.hidden = !page.contains(previous);
    previous.focus();
    event.preventDefault();
    return;
  }
  if (event instanceof KeyboardEvent && event.key !== "Enter") return;
  const link = event.target instanceof Element && event.target.closest<HTMLElement>('[data-jump],[data-ref-kind="doc"]');
  if (!link) return;
  const target = link.dataset.refPath
    ? Array.from(article.querySelectorAll<HTMLElement>("[data-chapter]"))
      .find(el => el.dataset.chapter === link.dataset.refPath)?.querySelector<HTMLElement>("[data-block-id]")
    : Array.from(article.querySelectorAll<HTMLElement>("[data-block-id]"))
      .find(el => el.dataset.blockId?.endsWith("-at-" + link.dataset.jump));
  const chapter = target?.closest("[data-chapter]");
  if (!target || !chapter) return;
  event.preventDefault();
  if (link.dataset.refPath) history.push(link);
  for (const page of article.querySelectorAll<HTMLElement>("[data-chapter]")) page.hidden = page !== chapter;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

const PrepareReader = Mount.make("PrepareReader", {}, (article: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      void loadDocsFonts();
      const history: HTMLElement[] = [];
      const disableLinks = () => {
        for (const link of article.querySelectorAll<HTMLElement>('[data-ref-kind="doc"]')) {
          link.setAttribute("role", "link");
          link.tabIndex = 0;
          link.title = "Open page · Esc to return";
        }
        for (const link of article.querySelectorAll("a[href]")) {
          const jump = /^#review-([a-z0-9-]+)$/.exec(link.getAttribute("href") ?? "");
          if (jump) {
            link.setAttribute("data-jump", jump[1]);
            link.setAttribute("role", "link");
            link.setAttribute("tabindex", "0");
          }
          link.removeAttribute("href");
          link.removeAttribute("target");
          if (link.hasAttribute("data-video-link-card")) link.setAttribute("inert", "");
        }
      };
      disableLinks();
      const observer = new MutationObserver(disableLinks);
      observer.observe(article, { subtree: true, childList: true, attributeFilter: ["href"] });
      const activate = (event: Event) => follow(article, event, history);
      article.addEventListener("click", activate);
      article.addEventListener("keydown", activate);
      return () => {
        observer.disconnect();
        article.removeEventListener("click", activate);
        article.removeEventListener("keydown", activate);
      };
    }),
    dispose => Effect.sync(dispose),
  ).pipe(Effect.as(Component.noop)),
);

const Reader = Html.component({
  name: "Reader",
  props: Schema.Struct({ page: Page }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: $ => $.model,
  view: h => {
    const { related, calloutHeading } = h.props.page;
    return h.article.class(calloutHeading === "title" ? "review-reader title-only" : "review-reader").onMount(PrepareReader()).children(
      [h.props.page, ...(related ?? [])].map(({ doc, assets }, i) =>
        h.div.key(doc.id).class(DOC_SURFACE_TYPOGRAPHY_CLASSES).attr("data-chapter", doc.id)
          .attrs(i ? { hidden: "" } : {}).children(
            DocBlockRenderer(h, { key: doc.id, props: { document: doc, host: readerHost(assets) } }),
          ),
      ),
    );
  },
});

export default Reader;
