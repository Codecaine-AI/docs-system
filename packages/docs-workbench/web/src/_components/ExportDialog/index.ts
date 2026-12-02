import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Selection } from "./_components/Selection";
import { exportSteps, revokeDownloadUrls, type ExportStep } from "./export-run";
import { exportPages } from "./pdf-selection";
import "./styles.css";

const MAX_EXPORT_PAGES = 100;

const ExportFormat = Schema.Literals(["zip", "combined", "separate"]);
type ExportFormat = typeof ExportFormat.Type;
const isExportFormat = Schema.is(ExportFormat);

const Download = Schema.Struct({ name: Schema.String, url: Schema.String });

const DocsTree = Schema.declare((value: unknown): value is DocsTreeNode[] => Array.isArray(value));

export const ExportDialogProps = Schema.Struct({
  tree: DocsTree,
  currentPath: Schema.NullOr(Schema.String),
});
export type ExportDialogProps = typeof ExportDialogProps.Type;

/** `RequestedClose`: the × button, the Close button, or the dialog's cancel (Escape). The host stops rendering the dialog. */
export const ExportDialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} });
export type ExportDialogEvents = typeof ExportDialogEvents.Type;

const ExportDialogModel = Schema.Struct({
  /** Selected page paths. */
  selected: Schema.Array(Schema.String),
  format: ExportFormat,
  progress: Schema.String,
  busy: Schema.Boolean,
  error: Schema.String,
  /** The last run's object URLs; RevokeDownloadUrls revokes each one the Model drops, and the rest on unmount. */
  downloads: Schema.Array(Download),
});
type ExportDialogModel = typeof ExportDialogModel.Type;

const Paths = { paths: Schema.Array(Schema.String) };

export const ExportDialogMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  CanceledDialog: {},
  ClickedSelectAll: {},
  ClickedClear: {},
  ToggledPageCheckbox: { ...Paths, checked: Schema.Boolean },
  ClickedSection: { ...Paths, on: Schema.Boolean },
  PickedFormat: { format: ExportFormat },
  ClickedExport: {},
  ClickedCancelExport: {},
  ProgressedExportPages: { text: Schema.String },
  SucceededExportPages: { downloads: Schema.Array(Download), status: Schema.String },
  FailedExportPages: { message: Schema.String },
});
type ExportDialogMessage = typeof ExportDialogMessage.Type;
const Message = ExportDialogMessage;

const stepMessage = (step: ExportStep): ExportDialogMessage => {
  switch (step._tag) {
    case "Progress": return Message.ProgressedExportPages({ text: step.text });
    case "Succeeded": return Message.SucceededExportPages({ downloads: step.downloads, status: step.status });
    case "Failed": return Message.FailedExportPages({ message: step.message });
  }
};

/** One export run: progress, then a success or a failure. Cancel and unmount interrupt it. */
export const ExportPages = Command.make(
  "ExportPages",
  {
    args: {
      pages: Schema.Array(Schema.Struct({ path: Schema.String, name: Schema.String })),
      format: ExportFormat,
    },
    stream: true,
    mode: "switch",
  },
  ({ pages, format }) => Stream.map(exportSteps(pages, format), stepMessage),
);

/** Revokes each download URL the dialog stops showing, and the ones it shows when it goes. */
const RevokeDownloadUrls = Mount.make(
  "RevokeDownloadUrls",
  { args: { urls: Schema.Array(Schema.String) } },
  (_node: HTMLDialogElement, _args, changes) => {
    let live: ReadonlyArray<string> = [];
    return Stream.runForEach(changes, ({ urls }) =>
      Effect.sync(() => {
        revokeDownloadUrls(live.filter(url => !urls.includes(url)));
        live = urls;
      })).pipe(
        Effect.ensuring(Effect.sync(() => revokeDownloadUrls(live))),
        Effect.as(Component.noop),
      );
  },
);

const toggle = (selected: ReadonlyArray<string>, paths: ReadonlyArray<string>, on: boolean): ReadonlyArray<string> => {
  const next = new Set(selected);
  paths.forEach(path => (on ? next.add(path) : next.delete(path)));
  return Array.from(next);
};

const FORMAT_NOTES: Record<ExportFormat, string> = {
  zip: "One PDF per docs page, keeping the original folder paths.",
  combined: "Each docs page starts on a new sheet in one PDF.",
  separate: "One download per docs page. Your browser may ask to allow multiple downloads.",
};

export const ExportDialog = Html.component({
  name: "ExportDialog",
  props: ExportDialogProps,
  model: ExportDialogModel,
  message: ExportDialogMessage,
  events: ExportDialogEvents,
}).make({
  init: ($): ExportDialogModel => ({
    selected: $.props.currentPath ? [$.props.currentPath] : [],
    format: "zip",
    progress: "",
    busy: false,
    error: "",
    downloads: [],
  }),
  update: {
    ClickedClose: ($) => $.emit(ExportDialogEvents.RequestedClose()),
    CanceledDialog: ($) => $.emit(ExportDialogEvents.RequestedClose()),
    ClickedSelectAll: ($) =>
      $.model.busy ? $.model : $.evolve({ selected: exportPages($.props.tree).map(page => page.path) }),
    ClickedClear: ($) => ($.model.busy ? $.model : $.evolve({ selected: [] })),
    ToggledPageCheckbox: ($, { paths, checked }) =>
      $.model.busy ? $.model : $.evolve({ selected: toggle($.model.selected, paths, checked) }),
    ClickedSection: ($, { paths, on }) =>
      $.model.busy ? $.model : $.evolve({ selected: toggle($.model.selected, paths, on) }),
    PickedFormat: ($, { format }) => ($.model.busy ? $.model : $.evolve({ format })),
    ClickedExport: ($) => {
      const selected = new Set($.model.selected);
      const pages = exportPages($.props.tree).filter(page => selected.has(page.path));
      if ($.model.busy || pages.length === 0 || pages.length > MAX_EXPORT_PAGES) return $.model;
      return $.evolve({ busy: true, error: "", downloads: [] })
        .run(ExportPages.make({ pages: pages.map(({ path, name }) => ({ path, name })), format: $.model.format }));
    },
    ClickedCancelExport: ($) =>
      $.model.busy ? $.evolve({ busy: false, progress: "Export canceled." }).run(Command.interrupt(ExportPages)) : $.model,
    ProgressedExportPages: ($, { text }) => $.evolve({ progress: text }),
    SucceededExportPages: ($, { downloads, status }) => $.evolve({ busy: false, downloads, progress: status }),
    FailedExportPages: ($, { message }) => $.evolve({ busy: false, error: message }),
  },
  view: (h, model) => {
    const { busy, error, downloads, format, progress } = model;
    const selected = new Set(model.selected);
    const pages = exportPages(h.props.tree);
    const selectedCount = pages.filter(page => selected.has(page.path)).length;
    const overLimit = selectedCount > MAX_EXPORT_PAGES;
    return h.dialog
      .class("pdf-export-dialog")
      .attr("aria-labelledby", "pdf-export-title")
      .modal(true)
      .on("cancel", () => Message.CanceledDialog())
      .onMount(RevokeDownloadUrls({ urls: downloads.map(file => file.url) }))
      .children(
        h.header.children(
          h.h2.attr("id", "pdf-export-title").children("Export pages"),
          h.button.attr("type", "button").attr("aria-label", "Close export").on("click", () => Message.ClickedClose()).children("×"),
        ),
        h.p.children("Export saved pages in sidebar order. Diagrams are static; videos remain viewable in Docs."),
        h.fieldset.attr("disabled", busy ? "" : undefined).children(
          h.div.class("pdf-selection-actions").children(
            h.span.children(`${selectedCount} selected`),
            h.button.attr("type", "button").on("click", () => Message.ClickedSelectAll()).children("Select all"),
            h.button.attr("type", "button").on("click", () => Message.ClickedClear()).children("Clear"),
          ),
          h.div.class("pdf-selection").children(Selection(h, {
            nodes: h.props.tree,
            selected,
            toggled: (paths, checked) => Message.ToggledPageCheckbox({ paths, checked }),
            clickedSection: (paths, on) => Message.ClickedSection({ paths, on }),
          })),
          h.label.class("pdf-format").children(
            "Download as",
            h.select
              .value(format)
              .on("change", ({ value }) => (isExportFormat(value) ? Message.PickedFormat({ format: value }) : undefined))
              .children(
                h.option.attr("value", "zip").children("ZIP of PDFs · preserve folders"),
                h.option.attr("value", "combined").children("One combined PDF"),
                h.option.attr("value", "separate").children("Separate PDF files"),
              ),
          ),
          h.p.class("pdf-format-note").children(FORMAT_NOTES[format]),
        ),
        overLimit ? h.p.attr("role", "alert").children(`Select up to ${MAX_EXPORT_PAGES} pages per export.`) : null,
        error ? h.p.attr("role", "alert").class("pdf-error").children(error) : null,
        h.div.attr("role", "status").attr("aria-live", "polite").children(progress),
        downloads.length > 0
          ? h.div.class("pdf-downloads").children(
            h.p.children("Downloads ready. If a download did not start, use its link:"),
            ...downloads.map(file => h.a.key(file.url).attr("href", file.url).attr("download", file.name).children(file.name)),
          )
          : null,
        h.footer.children(
          busy
            ? h.button.attr("type", "button").on("click", () => Message.ClickedCancelExport()).children("Cancel export")
            : h.button.attr("type", "button").on("click", () => Message.ClickedClose()).children("Close"),
          h.button
            .attr("type", "button")
            .class("pdf-primary")
            .attr("disabled", busy || selectedCount === 0 || overLimit ? "" : undefined)
            .on("click", () => Message.ClickedExport())
            .children(busy ? "Exporting…" : "Export"),
        ),
      );
  },
});
