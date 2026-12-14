import type { Html } from "@effect/ui/html"
import {
  CheckIcon, ChevronRightIcon, CircleCheckIcon, CodeIcon, FileTextIcon, GitBranchIcon,
  ImageIcon, ListChecksIcon, ListOrderedIcon, PanelsTopLeftIcon, PencilIcon, TypeIcon,
} from "../../../../../packages/docs-viewer/src/effect-ui/icons"
import type { Batch } from "../../catalog"
import { count, nextBatch, Preference } from "../../progress"
import Reader from "../Reader"
import { detail, focus, Message as M, type State } from "./model"

type H = Html.H<typeof M.Type>
const icons = [GitBranchIcon, CodeIcon, ListOrderedIcon, PanelsTopLeftIcon, TypeIcon, ImageIcon, ListChecksIcon, PencilIcon]
const format = (preference: typeof Preference.Type | null) =>
  preference === "A" || preference === "B" ? "Prefer " + preference : preference ?? "Unanswered"

function dashboard(h: H, state: State, batches: Batch[]) {
  const { progress, active } = state
  const current = batches[active]
  const { draft, finished } = progress[active]
  const ready = count(draft)
  const started = ready > 0 || draft.pairs.some(p => p.comment)
  const submitted = progress.filter(p => p.finished).length
  const done = progress.reduce((sum, p) => sum + count(p.draft), 0)
  const total = batches.reduce((sum, b) => sum + b.pairs.length, 0)
  const left = total - done
  const next = nextBatch(progress)
  return h.main.class("dashboard screen").children(
    h.div.class("overview").children(
      h.div.children(
        h.h1.children("Writing review"),
        h.p.children(next < 0 ? "All batches complete." : "Choose the version that helps you answer each question. Review five at a time."),
      ),
      h.div.class("total").children(
        h.strong.children(left === 1 ? "1 comparison left" : left + " comparisons left"),
        h.div.class("meter").attrs({ role: "progressbar", "aria-label": "Choices made",
          "aria-valuenow": String(done), "aria-valuemax": String(total) }).children(
          progress.map((p,i) => h.div.key(batches[i].id).children(
            h.span.class(p.finished ? "complete" : "").attr("style", "width:" + count(p.draft) * 100 / p.draft.pairs.length + "%"),
          )),
        ),
        h.p.children(done + " of " + total + " answered · " + submitted + " of " + batches.length + " batches finished"),
      ),
    ),
    h.div.class("worklist").children(
      h.nav.class("groups").attr("aria-label", "Review batches").children(
        h.h2.children("All batches"),
        batches.map((b, i) => {
          const row = progress[i]
          const n = count(row.draft)
          const Icon = icons[i] ?? FileTextIcon
          return h.button.key(b.id).class("group").attr("aria-pressed", i === active ? "true" : "false")
            .on("click", M.Select({ active: i })).children(
              Icon(h), h.span.children(b.title),
              row.finished ? CircleCheckIcon(h, { class: "success", "aria-label": "Finished" })
                : h.span.class("counter").children(n === b.pairs.length ? "Review" : b.pairs.length - n + " left"),
              ChevronRightIcon(h, { class: "chevron" }),
            )
        }),
      ),
      h.section.ref(detail).key(current.id).class("detail screen").attr("aria-label", "Selected batch").children(
        h.div.class("eyebrow").children("Batch " + (active + 1) + " of " + batches.length, h.span.children(
          finished ? "Finished" : ready === 5 ? "Ready to submit" : started ? "In progress" : "5 comparisons")),
        h.h2.children(current.title),
        h.div.class("cases").children(current.pairs.map((pair, index) => {
          const vote = draft.pairs[index].preference
          return h.button.key(pair.id).class("task").on("click", M.Read({ index })).children(
            vote ? CheckIcon(h, { class: "success" }) : h.span.class("ordinal").children(String(index + 1)),
            h.span.children(pair.title),
            vote ? h.span.class("answer").children(format(vote)) : null,
            ChevronRightIcon(h, { class: "chevron" }),
          )
        })),
        h.button.class("primary start").on("click", M.Open()).children(
          finished ? "View results" : ready === 5 ? "Review choices" : started ? "Resume batch" : "Start batch",
          ChevronRightIcon(h),
        ),
        h.p.class("muted").children(finished ? "You can revisit all five comparisons." :
          started && state.saved ? "Draft saved in this browser. You can edit your choices before submitting." :
          "Each choice opens the next question. You can edit all five before submitting."),
      ),
    ),
  )
}

function compare(h: H, state: State, batch: Batch) {
  const { active, progress, index, view } = state
  const { draft, finished } = progress[active]
  const pair = batch.pairs[index]
  const row = draft.pairs[index]
  const pane = (side: "A" | "B") => h.section.key(side).class("pane" + (view !== "Both" && view !== side ? " hide" : ""))
    .attrs({ "aria-label": "Version " + side, tabindex: "0" }).children(
      h.div.class("label").children(h.strong.children(side)),
      Reader(h, { key: pair.id + side, props: { page: pair[side] } }),
    )
  return h.main.class("compare").children(
    h.div.class("question").children(
      h.div.class("prompt").attr("aria-live", "polite").children(
        h.p.children((index + 1) + " of 5 · " + pair.title),
        h.h1.children(pair.question),
      ),
      h.div.class("views").attrs({ role: "group", "aria-label": "Show versions" }).children(
        (["Both", "A", "B"] as const).map(v => h.button.key(v).attr("aria-pressed", view === v ? "true" : "false")
          .on("click", M.Switch({ view: v })).children(v === "Both" ? "Both" : v + " only")),
      ),
    ),
    h.div.key(pair.id).class(view === "Both" ? "panes screen" : "panes screen single").children(pane("A"), pane("B")),
    h.footer.class("controls").children(
      h.div.class("feedback").children(
        h.strong.children(finished ? "Your choice · " + format(row.preference) : "Which version helps more?"),
        finished ? h.p.class("comment").children(row.comment || "No note") :
          h.textarea.key(pair.id).attrs({ rows: "1", maxlength: "2000", "aria-label": "Optional note",
            placeholder: "Optional note before you choose" })
            .value(row.comment).on("input", ({ value }) => M.Comment({ comment: value })),
      ),
      finished ? h.button.class("primary").on("click", M.Recap()).children("Back to results") :
        h.div.key("votes-" + pair.id).class("votes").attrs({ role: "group", "aria-label": "Preference" }).children(
          Preference.literals.map(preference => h.button.key(preference).attr("aria-pressed", row.preference === preference ? "true" : "false")
            .on("click", M.Vote({ preference })).children(format(preference))),
        ),
    ),
  )
}

function summary(h: H, state: State, batch: Batch, total: number) {
  const { progress, active, busy, hosted, error } = state
  const { draft, finished } = progress[active]
  const answered = count(draft)
  const remaining = total - progress.filter(p => p.finished).length
  return h.main.class("summary screen").children(
    finished ? CircleCheckIcon(h, { class: "success" }) : null,
    h.p.class("eyebrow").children("Batch " + (active + 1) + " · " + batch.title),
    h.h1.children(finished ? (remaining ? "Batch complete" : "All batches complete") : "Review your choices"),
    h.p.class("muted").children(finished ? (hosted ? "Saved on the Review Hub." : "Saved in this browser.") +
        (remaining ? " " + remaining + (remaining === 1 ? " batch left." : " batches left.") : "") :
      answered === 5 ? "Select a comparison to change it. Submitting locks these five choices." : "Answer all five questions before submitting."),
    h.div.class("cases").children(batch.pairs.map(({ title, id }, index) =>
      h.button.key(id).class("task").disabled(busy).on("click", M.Read({ index })).children(
        h.span.class("ordinal").children(String(index + 1)),
        h.span.children(title, draft.pairs[index].comment ? h.p.class("comment").children(draft.pairs[index].comment) : null),
        h.span.class("answer").children(format(draft.pairs[index].preference)), ChevronRightIcon(h, { class: "chevron" }),
      ),
    )),
    error ? h.div.class("warning").attr("role", "alert").children(error,
      h.button.on("click", M.Reload()).children("Reload"),
      hosted ? h.textarea.attrs({ readonly: "", rows: "5", "aria-label": "Copy of unsent choices" })
        .value(JSON.stringify(draft, null, 2)) : null) : null,
    h.div.class("actions").children(
      finished ? h.button.class("primary").on("click", M.Home()).children("Back to queue") :
        h.button.class("primary").disabled(busy || answered !== 5).on("click", M.Submit())
          .children(busy ? "Submitting…" : error ? "Retry" : hosted ? "Submit 5 choices" : "Finish batch"),
      hosted ? null : h.button.on("click", M.Export()).children("Download choices"),
    ),
  )
}

export function render(h: H, state: State, batches: Batch[]) {
  const { screen, active, progress, saved } = state
  const batch = batches[active]
  const item = progress[active]
  return h.div.ref(focus).class("writing-review").attr("tabindex", "-1").children(
    h.header.class("reviewbar").children(
      screen === "queue" ? h.div.class("brand").children(ListChecksIcon(h), "Docs System") :
        h.button.class("back").disabled(state.busy).on("click", M.Home()).children(ChevronRightIcon(h), "Queue"),
      screen === "read" ? h.nav.class("steps").attr("aria-label", "Comparisons").children(
        batch.pairs.map((pair, index) => h.button.key(pair.id).attrs({
          "aria-label": String(index + 1) + " · " + pair.title + (item.draft.pairs[index].preference ? " · Answered" : ""),
          "aria-current": index === state.index ? "step" : "false",
        }).class(item.draft.pairs[index].preference ? "answered" : "").on("click", M.Read({ index })).children(String(index + 1))),
      ) : null,
      screen === "read" ? h.button.class("count").on("click", M.Recap()).children(item.finished ? "Results" : "Review " + count(item.draft) + "/5") :
        h.div.class("top-actions").children(
          h.span.children(state.hosted ? "Private review" : "On this device"),
          screen === "queue" && !state.hosted ? h.button.on("click", M.Export()).children("Download choices") : null,
        ),
    ),
    !saved && !item.finished ? h.div.class("warning").attr("role", "alert").children("Draft storage is unavailable. Keep this tab open.") : null,
    screen === "queue" ? dashboard(h, state, batches) :
      screen === "read" ? compare(h, state, batch) : summary(h, state, batch, batches.length),
  )
}
