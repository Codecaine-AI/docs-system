import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { ChevronRightIcon, CircleCheckIcon } from "../../../../../packages/docs-viewer/src/effect-ui/icons";
import "./styles.css";

const Rewrite = Schema.Struct({
  name: Schema.String,
  rounds: Schema.Array(Schema.Struct({
    round: Schema.Number,
    findings: Schema.Array(Schema.Struct({
      check: Schema.String,
      block: Schema.String,
      problem: Schema.String,
      severity: Schema.String,
    })),
  })),
});

const Pair = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  vote: Schema.String,
  A: Rewrite,
  B: Rewrite,
});

export const Results = Schema.Struct({
  scored: Schema.Number,
  ties: Schema.Number,
  rejected: Schema.Number,
  writers: Schema.Array(Schema.Struct({
    name: Schema.String,
    wins: Schema.Number,
    points: Schema.Number,
    percent: Schema.NullOr(Schema.Number),
  })),
  pairs: Schema.Array(Pair),
});

export const resultRow = Html.ref("result", "button");

export function ExportLink<M>(h: Html.H<M>) {
  return h.a.class("arena-export").attr("href", "/api/export").children("Export results");
}

function choice(pair: typeof Pair.Type) {
  const { vote } = pair;
  return vote === "A" || vote === "B" ? `${vote} · ${pair[vote].name}` : vote;
}

const percentFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export function Scoreboard<M>(h: Html.H<M>, results: typeof Results.Type, pick: (id: string) => M) {
  const { writers, pairs, scored, ties, rejected } = results;
  return h.main.key("results").class("arena-results arena-enter").children(
    h.header.children(
      h.div.children(
        h.p.class("arena-locked").children(CircleCheckIcon(h), "Ballot locked"),
        h.h1.children("Review results"),
      ),
      ExportLink(h),
    ),
    h.table.attr("aria-label", "Writer scores").children(
      h.thead.children(h.tr.children(
        h.th.children("Writer"), h.th.children("Wins"), h.th.children("Points"), h.th.children("Score"),
      )),
      h.tbody.children(writers.map(writer => h.tr.key(writer.name).children(
        h.th.attr("scope", "row").children(writer.name),
        h.td.children(String(writer.wins)),
        h.td.children(h.strong.children(String(writer.points)), h.span.children(` / ${scored}`)),
        h.td.children(writer.percent === null ? null : h.div.class("arena-score").children(
          h.progress.attrs({ max: "100", value: String(writer.percent), "aria-hidden": "true" }),
          h.strong.children(`${percentFormat.format(writer.percent)}%`),
        )),
      ))),
    ),
    h.p.class("arena-totals").children(
      h.span.children(`${scored} scored`),
      h.span.children(`${ties} ${ties === 1 ? "tie" : "ties"}`),
      h.span.children(`${rejected} rejected`),
    ),
    h.h2.children("Pair breakdown"),
    h.ol.children(pairs.map((pair, index) => h.li.key(pair.id).attrs(placeAttrs("pair", pair.id)).children(
      h.button.ref(resultRow.at(pair.id)).on("click", pick(pair.id)).children(
        h.span.children(String(index + 1)),
        h.span.children(
          h.strong.children(pair.title || "Untitled"),
          h.span.class("arena-authors").children(h.span.children(`A · ${pair.A.name}`), h.span.children(`B · ${pair.B.name}`)),
        ),
        h.span.class("arena-choice").children("Your vote", h.strong.children(choice(pair))),
        ChevronRightIcon(h),
      ),
    ))),
  );
}

function LintHistory<M>(h: Html.H<M>, side: "A" | "B", rewrite: typeof Rewrite.Type) {
  return h.section.children(
    h.h3.children(`${side} · ${rewrite.name}`),
    rewrite.rounds.length === 0 ? h.p.children("No rounds recorded.") : null,
    rewrite.rounds.map(({ round, findings }) => h.div.key(String(round)).children(
      h.h4.children(`Round ${round}`),
      findings.length === 0 ? h.p.children("No findings.") : h.ul.children(
        findings.map((finding, index) => h.li.key(String(index)).children(
          h.code.children([finding.severity, finding.check, finding.block].filter(Boolean).join(" · ")),
          h.p.children(finding.problem),
        )),
      ),
    )),
  );
}

export function PairReview<M>(h: Html.H<M>, pair: typeof Pair.Type) {
  return h.section.class("arena-review arena-enter").attrs(placeAttrs("pair", pair.id)).children(
    h.div.children(
      h.h2.children(pair.title || "Untitled"),
      h.p.children("Your vote: ", h.strong.children(choice(pair))),
    ),
    h.details.children(
      h.summary.children(`Lint by round · A: ${pair.A.name} · B: ${pair.B.name}`),
      h.div.children(LintHistory(h, "A", pair.A), LintHistory(h, "B", pair.B)),
    ),
  );
}
