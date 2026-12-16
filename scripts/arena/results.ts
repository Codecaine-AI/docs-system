import { Data } from "effect";
import type { openBallot } from "./ballot";
import type { loadCorpus } from "./corpus";

type Ballot = ReturnType<typeof openBallot>;
type Corpus = ReturnType<typeof loadCorpus>;
export type History = ReturnType<Corpus["history"]>;
export type Results = ReturnType<typeof results>;

const names = { astra: "GPT 6.3 Astra", neon: "Gemini 4 Neon" } as const;

class ResultsError extends Data.TaggedError("ResultsError")<{ readonly message: string }> {}

export function results(ballot: Ballot, corpus: Corpus) {
  const state = ballot.state();
  const votes = state.pairs.flatMap(({ id, vote }) => vote === null ? [] : [{ id, vote }]);
  if (!state.locked || state.pairs.length !== 20 || new Set(votes.map(pair => pair.id)).size !== 20) {
    throw new ResultsError({ message: "Results require a locked ballot with all 20 votes" });
  }

  const wins = { astra: 0, neon: 0 };
  let ties = 0;
  let rejected = 0;
  const pairs = votes.map(({ id, vote }) => {
    const a = ballot.resolve(id, "A");
    const b = ballot.resolve(id, "B");
    if (a.writer === "original" || b.writer === "original") {
      throw new ResultsError({ message: "Invalid writer assignment" });
    }
    if (vote === "Tie") ties++;
    else if (vote === "Both poor") rejected++;
    else wins[vote === "A" ? a.writer : b.writer]++;

    return {
      id,
      title: corpus.page(a.source, "original").doc.title ?? "",
      vote,
      A: { name: names[a.writer], rounds: corpus.history(a.source, a.writer) },
      B: { name: names[b.writer], rounds: corpus.history(b.source, b.writer) },
    };
  });

  const scored = pairs.length - rejected;
  const writers = (["astra", "neon"] as const).map(writer => {
    const points = wins[writer] + ties / 2;
    return {
      name: names[writer],
      wins: wins[writer],
      points,
      percent: scored === 0 ? null : points / scored * 100,
    };
  });
  return { scored, ties, rejected, writers, pairs };
}
