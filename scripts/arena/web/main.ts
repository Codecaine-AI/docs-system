/// <reference types="vite/client" />
import { Command, Component, Query, UiSchema } from "@effect/ui";
import { BrowserHost, Html, HtmlCommand } from "@effect/ui/html";
import { Duration, Effect, Layer, Schema } from "effect";
import { validateDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { CheckIcon, ChevronRightIcon } from "../../../packages/docs-viewer/src/effect-ui/icons";
import { ExportLink, PairReview, Results, Scoreboard, resultRow } from "./_components/Results";
import Reader from "./Reader";
import "./shell.css";

const compare = "Side by side";
const sides = ["A", "B", compare, "Original"] as const;
const votes = ["A", "B", "Tie", "Both poor"] as const;
const Side = Schema.Literals(sides);
const Vote = Schema.Literals(votes);
const Ballot = Schema.Struct({
  revision: Schema.Number,
  locked: Schema.Boolean,
  pairs: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String, vote: Schema.NullOr(Vote) })),
});
const Page = Schema.Struct({
  doc: Schema.declare((value): value is DocDocument => validateDocDocument(value).ok),
  assets: Schema.Record(Schema.String, Schema.Unknown),
});
const Submission = Schema.Struct({
  id: Schema.String,
  vote: Vote,
  revision: Schema.Number,
  requestId: Schema.NonEmptyString,
  confirmed: Schema.optionalKey(Schema.Literal(true)),
});

function readJson<A>(path: string, schema: Schema.Decoder<A>) {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(path, { signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      return Schema.decodeUnknownSync(schema)(await response.json());
    },
    catch: () => "Unavailable",
  }).pipe(Effect.timeout("15 seconds"), Effect.mapError(() => "Unavailable"));
}

class GetBallot extends Query.Service<GetBallot>()("Arena/GetBallot", {
  success: Ballot,
  error: Schema.String,
  staleTime: "0 seconds",
}) {
  static readonly layer = this.toLayer(() => readJson("/api/state", Ballot));
}

class GetPage extends Query.Service<GetPage>()("Arena/GetPage", {
  args: { id: Schema.String, side: Schema.Literals(["A", "B", "Original"]) },
  success: Page,
  error: Schema.String,
  staleTime: Duration.infinity,
}) {
  static readonly layer = this.toLayer(({ id, side }) =>
    readJson(`/api/page/${encodeURIComponent(id)}/${side}`, Page));
}

class GetResults extends Query.Service<GetResults>()("Arena/GetResults", {
  success: Results,
  error: Schema.String,
  staleTime: Duration.infinity,
}) {
  static readonly layer = this.toLayer(() => readJson("/api/results", Results));
}

const Message = UiSchema.TaggedEnum({
  PickedPair: { id: Schema.String },
  ReturnedToResults: { id: Schema.String },
  PickedSide: { side: Side },
  ClickedVote: { submission: Submission },
  ConfirmedVote: { submission: Submission },
  CancelledVote: {},
  SavedVote: { ballot: Ballot, id: Schema.String },
  RejectedVote: {},
  FailedVote: { submission: Submission },
  RetriedVote: {},
  RetriedBallot: {},
  RetriedPage: {},
  RetriedResults: {},
});

const ConfirmVote = Command.make("Arena/ConfirmVote", { args: Submission }, submission =>
  Effect.sync(() => window.confirm(
    `Save “${submission.vote}” and lock the ballot? You cannot change any votes after this.`,
  ) ? Message.ConfirmedVote({ submission }) : Message.CancelledVote()));

class SaveVote extends Command.Service<SaveVote>()("Arena/SaveVote", {
  args: Submission,
  success: Message,
  writes: (message) => message._tag === "SavedVote" ? [GetBallot.set({}, message.ballot)] : [],
}) {
  static readonly layer = this.toLayer((submission) => {
    // Both automatic and manual retries replay the exact decision, including its revision and UUID.
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch("/api/vote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(submission),
          signal,
        });
        if (response.status === 409) return Message.RejectedVote();
        if (!response.ok) throw new Error();
        const ballot = Schema.decodeUnknownSync(Ballot)(await response.json());
        return Message.SavedVote({ ballot, id: submission.id });
      },
      catch: () => "Unavailable",
    }).pipe(
      Effect.timeout("15 seconds"),
      Effect.retry({ times: 1 }),
      Effect.orElseSucceed(() => Message.FailedVote({ submission })),
    );
  });
}

const ReloadBallot = Command.make("ReloadBallot", { args: {} }, () => GetBallot.invalidate());
const ReloadPage = Command.make("ReloadPage", { args: {} }, () => GetPage.invalidate());
const ReloadResults = Command.make("ReloadResults", { args: {} }, () => GetResults.invalidate());

const Model = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  side: Side,
  saving: Schema.Boolean,
  retry: Schema.NullOr(Submission),
  notice: Schema.String,
});
const tab = Html.ref("side", "button");
const focusTab = (side: typeof Side.Type) =>
  Command.asNoop(HtmlCommand.focus(tab.at(side), () => null, { preventScroll: true }));

function nextView(side: typeof Side.Type) {
  return side === compare ? compare : "A";
}

function currentPair(ballot: typeof Ballot.Type, id: string | null) {
  return ballot.pairs.find(pair => pair.id === id)
    ?? ballot.pairs.find(pair => pair.vote === null)
    ?? ballot.pairs[0];
}

function voteStatus(model: typeof Model.Type, vote: typeof Vote.Type | null, count: number, total: number) {
  if (model.saving) return "Saving…";
  if (model.notice) return model.notice;
  if (vote) return `Saved vote: ${vote}`;
  if (count === total - 1) return "This vote locks the ballot.";
  return `You can edit votes until all ${total} are saved.`;
}

function tabKey(index: number, event: Html.KeyPayload) {
  if (event.alt || event.meta || event.ctrl) return;
  switch (event.key) {
    case "Home": return Message.PickedSide({ side: sides[0] });
    case "End": return Message.PickedSide({ side: sides[sides.length - 1] });
    case "ArrowLeft": return Message.PickedSide({ side: sides[(index + sides.length - 1) % sides.length] });
    case "ArrowRight": return Message.PickedSide({ side: sides[(index + 1) % sides.length] });
  }
}

export const ReviewNoDeps = Html.component({
  name: "Review",
  model: Model,
  message: Message,
  queries: {
    ballot: { query: GetBallot, args: () => ({}) },
    results: {
      query: GetResults,
      args: ({ queries }) => queries.ballot._tag === "Success" && queries.ballot.value.locked ? {} : undefined,
    },
    page: {
      query: GetPage,
      dropPrevious: true,
      args: ({ model, queries }) => {
        const ballot = queries.ballot;
        if (ballot._tag !== "Success" || (ballot.value.locked && !model.id)) return;
        return { id: currentPair(ballot.value, model.id).id, side: model.side === compare ? "A" : model.side };
      },
    },
    right: {
      query: GetPage,
      dropPrevious: true,
      args: ({ model, queries }) => {
        const ballot = queries.ballot;
        if (model.side !== compare || ballot._tag !== "Success" || (ballot.value.locked && !model.id)) return;
        return { id: currentPair(ballot.value, model.id).id, side: "B" as const };
      },
    },
  },
}).make({
  init: () => ({
    id: null,
    side: window.matchMedia("(min-width: 64rem)").matches ? compare : "A",
    saving: false, retry: null, notice: "",
  }),
  update: {
    PickedPair: ($, { id }) => {
      if ($.model.saving || $.model.retry) return $.model;
      const side = nextView($.model.side);
      const picked = $.evolve({ id, side, notice: "" });
      return $.queries.results._tag === "Success" && !$.model.id ? picked.run(focusTab(side)) : picked;
    },
    ReturnedToResults: ($, { id }) => $.evolve({ id: null })
      .run(Command.asNoop(HtmlCommand.focus(resultRow.at(id), () => null))),
    PickedSide: ($, { side }) => $.evolve({ side }).run(focusTab(side)),
    ClickedVote: ($, { submission }) => {
      const { ballot, page } = $.queries;
      if ($.model.saving || $.model.retry || ballot._tag !== "Success" || ballot.waiting ||
        ballot.value.locked || page._tag !== "Success" || ($.model.side === compare && $.queries.right._tag !== "Success")) return $.model;
      const pair = currentPair(ballot.value, $.model.id);
      if (pair.id !== submission.id || ballot.value.revision !== submission.revision) return $.model;
      const last = pair.vote === null && ballot.value.pairs.every(item => item.id === pair.id || item.vote !== null);
      const pending = $.evolve({ id: submission.id, saving: true, notice: "" });
      return last ? pending.run(ConfirmVote.make(submission)) : pending.run(SaveVote.make(submission));
    },
    ConfirmedVote: ($, { submission }) => $.run(SaveVote.make({ ...submission, confirmed: true })),
    CancelledVote: ($) => $.evolve({ saving: false }),
    RetriedVote: ($) => $.model.retry && !$.model.saving
      ? $.evolve({ saving: true, retry: null }).run(SaveVote.make($.model.retry))
      : $.model,
    FailedVote: ($, { submission }) => $.evolve({ saving: false, retry: submission }),
    RejectedVote: ($) => $.evolve({ saving: false, notice: "Ballot changed in another tab. Check your vote." })
      .run(Command.asNoop(ReloadBallot.make({}))),
    SavedVote: ($, { ballot, id }) => {
      const index = ballot.pairs.findIndex(pair => pair.id === id);
      const next = ballot.pairs.slice(index + 1).find(pair => pair.vote === null)
        ?? ballot.pairs.find(pair => pair.vote === null);
      const side = nextView($.model.side);
      const saved = $.evolve({ id: next?.id ?? null, side, saving: false, notice: "" });
      return ballot.locked ? saved : saved.run(focusTab(side));
    },
    RetriedBallot: ($) => $.run(Command.asNoop(ReloadBallot.make({}))),
    RetriedPage: ($) => $.run(Command.asNoop(ReloadPage.make({}))),
    RetriedResults: ($) => $.run(Command.asNoop(ReloadResults.make({}))),
  },
  view: (h, model) => {
    const { ballot, page, right, results } = h.queries;
    if (ballot._tag !== "Success") {
      return h.main.class("arena-message").children(ballot._tag === "Failure"
        ? [h.p.attr("role", "alert").children("Could not load the ballot."),
          h.button.on("click", Message.RetriedBallot()).children("Retry")]
        : h.p.attr("role", "status").children("Loading ballot…"));
    }
    const { pairs, locked, revision } = ballot.value;
    const total = pairs.length;
    const pair = currentPair(ballot.value, model.id);
    const review = locked && results._tag === "Success"
      ? results.value.pairs.find(item => item.id === model.id)
      : undefined;
    if (locked && !review) {
      if (results._tag === "Success") {
        return Scoreboard(h, results.value, id => Message.PickedPair({ id }));
      }
      return h.main.class("arena-message arena-enter").children(
        h.h1.children("Ballot locked"),
        results._tag === "Failure"
          ? [h.p.attr("role", "alert").children("Could not load results."),
            h.button.on("click", Message.RetriedResults()).children("Retry")]
          : h.p.attr("role", "status").children("Loading results…"),
        ExportLink(h),
      );
    }
    const index = pairs.indexOf(pair);
    const count = pairs.filter(item => item.vote !== null).length;
    const busy = model.saving || !!model.retry || ballot.waiting;
    const panelKey = `${pair.id}/${model.side}`;
    const split = model.side === compare;
    const pane = (side: "A" | "B", value: typeof Page.Type) =>
      h.section.class("arena-pane").attrs({ "aria-label": "Rewrite " + side, tabindex: "0" }).children(
        h.div.class("arena-pane-label").children(side),
        Reader(h, { key: panelKey + side, props: { page: value } }),
      );
    const documents = () => {
      if (page._tag === "Success") {
        if (!split) return h.div.class("arena-enter").children(Reader(h, { key: panelKey, props: { page: page.value } }));
        if (right._tag === "Success") {
          return h.div.class("arena-compare arena-enter").children(pane("A", page.value), pane("B", right.value));
        }
      }
      const failed = page._tag === "Failure" || (split && right._tag === "Failure");
      return h.div.class("arena-message").children(failed
        ? [h.p.attr("role", "alert").children("Could not load this view."),
          h.button.on("click", Message.RetriedPage()).children("Retry")]
        : h.p.attr("role", "status").children("Loading…"));
    };
    const arrow = (step: -1 | 1) => {
      const target = pairs[index + step];
      const label = step === -1 ? "Previous pair" : "Next pair";
      return h.button.attrs({ "aria-label": label, title: label }).disabled(busy || !target)
        .on("click", () => target && Message.PickedPair({ id: target.id }))
        .children(ChevronRightIcon(h, { class: step === -1 ? "arena-back" : "" }));
    };
    return h.div.class("arena").children(
      h.header.class("arena-header").children(
        h.nav.class("arena-pairs").attr("aria-label", "Pairs").children(
          arrow(-1),
          h.select.attr("aria-label", "Go to pair").value(pair.id).disabled(busy)
            .on("change", ({ value }) => Message.PickedPair({ id: value }))
            .children(pairs.map((item, i) => h.option.key(item.id).attr("value", item.id)
              .children(`Pair ${i + 1} of ${total}${item.vote ? " ✓" : ""}`))),
          arrow(1),
        ),
        h.div.class("arena-tabs").attrs({ role: "tablist", "aria-label": "Document version" }).children(
          sides.map((side, i) => h.button.key(side).ref(tab.at(side)).id(h.id("tab", side))
            .attrs({
              role: "tab",
              "aria-controls": h.id("document"),
              "aria-selected": side === model.side ? "true" : "false",
              tabindex: side === model.side ? "0" : "-1",
            })
            .on("click", Message.PickedSide({ side }))
            .on("keydown", event => tabKey(i, event), { preventDefault: true })
            .children(side)),
        ),
        locked
          ? h.button.class("arena-return").on("click", Message.ReturnedToResults({ id: pair.id }))
            .children(ChevronRightIcon(h, { class: "arena-back" }), "Results")
          : h.div.class("arena-progress").children(
            h.div.attr("aria-hidden", "true").children(pairs.map(item => h.span.key(item.id)
              .attr("data-saved", String(item.vote !== null)))),
            h.span.attr("role", "status").children(`${count} of ${total} saved`),
          ),
      ),
      h.main.key(panelKey).class("arena-panel").id(h.id("document")).attrs({
        role: "tabpanel", tabindex: "0", "aria-labelledby": h.id("tab", model.side),
      }).children(
        review ? PairReview(h, review) : null,
        documents(),
      ),
      locked ? null : h.footer.class("arena-footer").children(
        h.div.class("arena-prompt").children(
          h.strong.id(h.id("vote")).children("Which rewrite is better?"),
          h.span.attr("role", "status").children(voteStatus(model, pair.vote, count, total)),
        ),
        model.retry
          ? h.div.class("arena-retry").children(
            h.span.attr("role", "alert").children("Save unconfirmed."),
            h.button.on("click", Message.RetriedVote()).children(`Retry vote: ${model.retry.vote}`),
          )
          : h.div.class("arena-votes").attrs({ role: "group", "aria-labelledby": h.id("vote") }).children(
            votes.map(vote => h.button.key(vote).attr("aria-pressed", vote === pair.vote ? "true" : "false")
              .disabled(busy || page._tag !== "Success" || (split && right._tag !== "Success"))
              .on("click", () => Message.ClickedVote({
                submission: { id: pair.id, vote, revision, requestId: crypto.randomUUID() },
              }))
              .children(pair.vote === vote ? CheckIcon(h) : null, vote)),
          ),
      ),
    );
  },
});

export const Review = ReviewNoDeps.pipe(Component.provide([GetBallot.layer, GetPage.layer, GetResults.layer, SaveVote.layer]));
Effect.runFork(Layer.launch(BrowserHost.mount(Review, {}, document.getElementById("root")!)));
