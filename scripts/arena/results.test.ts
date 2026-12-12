import { afterEach, beforeEach, expect, test } from "bun:test";
import { openBallot } from "./ballot";
import type { loadCorpus } from "./corpus";
import { results, type Results } from "./results";

const astra = "GPT 6.3 Astra";
const neon = "Gemini 4 Neon";
const corpus: ReturnType<typeof loadCorpus> = {
  manifestHash: "synthetic",
  sources: Array.from({ length: 20 }, (_, i) => ({ id: String(i), project: "test" })),
  page(source, writer) {
    return {
      doc: { schemaVersion: 1, id: source, root: "root", blocks: {}, title: `${writer} ${source}` },
      assets: {},
    };
  },
  history(source, writer) {
    return [
      { round: 0, findings: [{ check: "style", block: source, problem: writer, severity: "warning" }] },
      { round: 1, findings: [] },
    ];
  },
};

let ballot: ReturnType<typeof openBallot>;
beforeEach(() => {
  ballot = openBallot(":memory:", corpus.manifestHash, corpus.sources);
});
afterEach(() => ballot.close());

function fill(choose: (index: number, id: string) => Results["pairs"][number]["vote"]) {
  for (const [revision, { id }] of ballot.state().pairs.entries()) {
    ballot.vote({ id, vote: choose(revision, id), revision, requestId: id, confirmed: revision === 19 });
  }
}

test("requires a lock and 20 distinct votes before resolving any identities", () => {
  expect(() => results(ballot, corpus)).toThrow(/locked/);
  fill(() => "A");
  const state = ballot.state();
  const { pairs } = state;
  for (const snapshot of [
    { ...state, locked: false },
    { ...state, pairs: pairs.slice(1) },
    { ...state, pairs: [...pairs.slice(1), pairs[1]] },
    { ...state, pairs: [...pairs.slice(1), { ...pairs[0], vote: null }] },
  ]) {
    const invalid = {
      ...ballot,
      state: () => snapshot,
      resolve(): never { throw new Error("Premature reveal"); },
    };
    expect(() => results(invalid, corpus)).toThrow(/locked/);
  }
});

test("a vote for A on every pair splits 10:10 and reveals both assignments in ballot order", () => {
  fill(() => "A");
  const pairs = ballot.state().pairs.map(({ id }) => {
    const { source, writer } = ballot.resolve(id, "A");
    const gpt = { name: astra, rounds: corpus.history(source, "astra") } as const;
    const gemini = { name: neon, rounds: corpus.history(source, "neon") } as const;
    return {
      id, title: "original " + source, vote: "A" as const,
      A: writer === "astra" ? gpt : gemini,
      B: writer === "astra" ? gemini : gpt,
    };
  });
  expect(results(ballot, corpus)).toEqual({
    scored: 20, ties: 0, rejected: 0,
    writers: [
      { name: astra, wins: 10, points: 10, percent: 50 },
      { name: neon, wins: 10, points: 10, percent: 50 },
    ],
    pairs,
  });
});

test("12 wins, 4 losses, 2 ties and 2 rejections score 13 and 5 out of 18", () => {
  fill((index, id) => {
    if (index >= 18) return "Both poor";
    if (index >= 16) return "Tie";
    const winner = index < 12 ? "astra" : "neon";
    return ballot.resolve(id, "A").writer === winner ? "A" : "B";
  });
  const { pairs, ...summary } = results(ballot, corpus);
  expect(ballot.state().pairs).toEqual(pairs.map(({ id, vote }) => ({ id, vote })));
  expect(summary).toEqual({
    scored: 18, ties: 2, rejected: 2,
    writers: [
      { name: astra, wins: 12, points: 13, percent: 13 / 18 * 100 },
      { name: neon, wins: 4, points: 5, percent: 5 / 18 * 100 },
    ],
  });
});

test("all ties split the points without wins", () => {
  fill(() => "Tie");
  expect(results(ballot, corpus)).toMatchObject({
    scored: 20, ties: 20, rejected: 0,
    writers: [astra, neon].map(name => ({ name, wins: 0, points: 10, percent: 50 })),
  });
});

test("all rejected pairs give both writers null percentages", () => {
  fill(() => "Both poor");
  expect(results(ballot, corpus)).toMatchObject({
    scored: 0, ties: 0, rejected: 20,
    writers: [astra, neon].map(name => ({ name, wins: 0, points: 0, percent: null })),
  });
});

test("a single scored pair awards 100 percent to the writer on B", () => {
  const pair = ballot.state().pairs.find(({ id }) => ballot.resolve(id, "B").writer === "neon");
  fill((_, id) => id === pair?.id ? "B" : "Both poor");
  const result = results(ballot, corpus);
  expect(result.scored).toBe(1);
  expect(result.rejected).toBe(19);
  expect(result.writers).toEqual([
    { name: astra, wins: 0, points: 0, percent: 0 },
    { name: neon, wins: 1, points: 1, percent: 100 },
  ]);
});
