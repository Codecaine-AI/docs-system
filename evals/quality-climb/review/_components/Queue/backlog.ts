import type { Html } from "@effect/ui/html"
import { implementation, plan, type Decision, type Topic } from "../../audit"
import type { Batch } from "../../catalog"
import { totals } from "../../progress"
import { Message as M, Panel, type State } from "./model"

declare const __WRITER_QUESTIONS__: Record<string, string>

type H = Html.H<typeof M.Type>

function entry(h: H, row: Decision, examples: Map<string, string>) {
  return h.details.key(row.title).class("decision").children(
    h.summary.children(row.title),
    h.p.children(row.guidance),
    h.dl.children(
      h.dt.children("Evidence"), h.dd.children(row.consistency,
        row.examples.length ? h.ul.children(row.examples.map(id =>
          h.li.key(id).children(examples.get(id) ?? id, " · ", h.code.children(id)))) : null),
      h.dt.children("Lint"), h.dd.children(row.lint || "Reader judgment. The best choice depends on the task."),
      h.dt.children("Writer eval"), h.dd.children(row.evaluation
        ? h.div.children(h.code.children(row.evaluation), h.div.children(__WRITER_QUESTIONS__[row.evaluation])) : "No matching full-page case yet."),
    ),
  )
}

function inventory(h: H, batches: Batch[], topics: Topic[], work: boolean) {
  const examples = new Map(batches.flatMap((batch, i) =>
    batch.pairs.map(pair => [pair.id, "Batch " + (i + 1) + " · " + pair.title] as const)))
  return h.section.class("inventory").children(
    h.h2.children(work ? "Implementation work" : "Planned reviews"),
    h.p.class("muted").children(work
      ? "These tasks need no vote. They add zero comparisons to your total."
      : "Each topic has five questions. Expand a topic to see what the next comparisons will test."),
    topics.map((topic, i) => h.details.class("topic").key(topic.id).children(
      h.summary.children(
        h.span.class("topic-number").children(String((work ? 0 : batches.length) + i + 1).padStart(2, "0")),
        h.strong.children(topic.title),
        h.span.class("muted").children(work ? topic.decisions.length + " decisions"
          : "0 of " + topic.decisions.length + " done · " + topic.decisions.length + " left"),
      ),
      topic.decisions.map(row => entry(h, row, examples)),
    )),
    h.p.class("muted").children("Open a decision to see its evidence, writing guidance and checks. A related writer eval can require a reader to judge the result."),
  )
}

export function overview(h: H, state: State, batches: Batch[]) {
  const { progress, panel } = state
  const { planned, pending, completed, available, remaining, total } = totals(progress, plan)
  const submitted = progress.filter(p => p.finished).length
  const work = panel === "Implementation"
  return h.div.class("review-plan").children(
    h.div.class("overview").children(
      h.div.children(
        h.h1.children("Writing review"),
        h.p.children(available ? "Review five comparisons at a time. Drafts count after submission."
          : "All published batches are complete. No votes are due."),
      ),
      h.div.class("total").children(
        h.strong.children(completed + " of " + total + " complete · " + remaining + " left"),
        h.div.class("meter").attrs({ role: "progressbar", "aria-label": "Submitted comparisons",
          "aria-valuenow": String(completed), "aria-valuemax": String(total) }).children(
          progress.map(p => h.div.key(p.draft.batch).children(p.finished ? h.span.class("complete") : null)),
          planned.map(t => h.div.key(t.id).class("planned")),
        ),
        h.p.children(submitted + " of " + (progress.length + planned.length) + " batches done · " +
          available + " available · " + pending + " planned"),
      ),
    ),
    h.nav.class("panels").attr("aria-label", "Writing review sections").children(
      Panel.literals.map(name => h.button.key(name).attr("aria-pressed", panel === name ? "true" : "false")
        .on("click", M.ChosePanel({ panel: name })).children(name)),
    ),
    panel === "Batches" ? null : inventory(h, batches, work ? implementation : planned, work),
  )
}
