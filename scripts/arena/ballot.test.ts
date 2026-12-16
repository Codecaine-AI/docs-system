import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBallot } from "./ballot";

const sources = [1, 3, 4, 5, 7].flatMap((count, project) =>
  Array.from({ length: count }, (_, i) => ({ id: `source-${project}-${i}`, project: `project-${project}` })),
);
const hash = "sealed-manifest";
let root: string;
let path: string;
let ballot: ReturnType<typeof openBallot>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "arena-ballot-"));
  path = join(root, "votes.sqlite");
  ballot = openBallot(path, hash, sources);
});

afterEach(() => {
  ballot.close();
  rmSync(root, { recursive: true, force: true });
});

function restart() {
  ballot.close();
  ballot = openBallot(path, hash, [...sources].reverse());
}

test("keeps the balanced, blind order and both writers private across a restart", () => {
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const state = ballot.state();
  const ids = state.pairs.map(pair => pair.id);
  expect(new Set(ids).size).toBe(20);
  expect(state).toEqual({ revision: 0, locked: false, pairs: ids.map(id => ({ id, vote: null })) });
  const assignments = ids.map(id => ballot.resolve(id, "A"));
  expect(assignments.map(pair => pair.source).sort()).toEqual(sources.map(item => item.id).sort());
  expect(assignments.filter(pair => pair.writer === "astra")).toHaveLength(10);
  for (const project of new Set(sources.map(item => item.project))) {
    const members = sources.filter(item => item.project === project);
    const astra = assignments.filter(pair => pair.writer === "astra" && members.some(item => item.id === pair.source));
    expect(Math.abs(members.length - 2 * astra.length)).toBeLessThanOrEqual(1);
  }
  restart();
  expect(ballot.state()).toEqual(state);
  for (const [index, id] of ids.entries()) {
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const { source, writer } = assignments[index];
    expect(ballot.resolve(id, "A")).toEqual({ source, writer });
    expect(ballot.resolve(id, "B")).toEqual({ source, writer: writer === "astra" ? "neon" : "astra" });
    expect(ballot.resolve(id, "Original")).toEqual({ source, writer: "original" });
  }
  expect(() => ballot.resolve(sources[0].id, "Original")).toThrow(/pair/);
});

test("two tabs can edit with the latest revision, and lost replies never replay an old vote", () => {
  const other = openBallot(path, hash, sources);
  const { pairs, revision } = other.state();
  const first = { id: pairs[0].id, vote: "A", requestId: "first", revision };
  const edit = { ...first, vote: "B", requestId: "edit" };
  try {
    const accepted = ballot.vote(first);
    expect(accepted.revision).toBe(1);
    expect(accepted.pairs[0].vote).toBe("A");
    expect(other.vote(first)).toEqual(accepted);
    expect(() => other.vote(edit)).toThrow(/stale/i);
    expect(other.state()).toEqual(accepted);
    const edited = other.vote({ ...edit, revision: accepted.revision });
    expect(edited.revision).toBe(2);
    expect(edited.pairs[0].vote).toBe("B");
    expect(ballot.vote(first)).toEqual(edited);
    for (const change of [{ id: pairs[1].id }, { vote: "Tie" }, { revision: 2 }]) {
      expect(() => ballot.vote({ ...first, ...change })).toThrow(/requestId/);
    }
    expect(ballot.state()).toEqual(edited);
  } finally {
    other.close();
  }
  restart();
  expect(ballot.vote(first).pairs[0].vote).toBe("B");
  using db = new Database(path, { readonly: true });
  expect(db.query("SELECT revision, requestId, id, vote FROM history ORDER BY revision").all()).toEqual([
    { ...first, revision: 1 }, { ...edit, revision: 2 },
  ]);
});

test("locks on 20 distinct votes, persists the lock and accepts an exact retry of the last vote", () => {
  const { pairs } = ballot.state();
  const first = { id: pairs[0].id, vote: "A", requestId: "first", revision: 0 };
  let current = ballot.vote(first);
  const choices = ["Tie", "Both poor", "A", "B"] as const;
  for (const [index, { id }] of pairs.entries()) {
    expect(current.locked).toBe(false);
    const request = { id, vote: choices[index % choices.length], revision: current.revision, requestId: String(index) };
    if (index === 19) expect(() => ballot.vote(request)).toThrow(/confirm/i);
    current = ballot.vote({ ...request, confirmed: index === 19 });
  }
  expect(current).toEqual({
    revision: 21,
    locked: true,
    pairs: pairs.map(({ id }, index) => ({ id, vote: choices[index % choices.length] })),
  });
  restart();
  const last = { id: pairs[19].id, vote: "B", revision: 20, requestId: "19" };
  expect(ballot.vote(last)).toEqual(current);
  expect(ballot.vote(first)).toEqual(current);
  expect(() => ballot.vote({ ...last, vote: "A" })).toThrow(/requestId/);
  expect(() => ballot.vote({ ...first, revision: 21, requestId: "extra" })).toThrow(/locked/);
  expect(ballot.state()).toEqual(current);
});

test("rejects malformed votes and unknown pairs without consuming a revision or request ID", () => {
  const state = ballot.state();
  const valid = { id: state.pairs[0].id, vote: "Tie", requestId: "vote", revision: 0 };
  for (const invalid of [
    null, [], {}, { ...valid, vote: null }, { ...valid, vote: "Original" }, { ...valid, vote: "tie" },
    { ...valid, id: sources[0].id }, { ...valid, id: crypto.randomUUID() }, { ...valid, revision: "0" },
    { ...valid, revision: -1 }, { ...valid, revision: 0.5 }, { ...valid, requestId: "" },
    { ...valid, requestId: " " }, { ...valid, requestId: null }, { ...valid, writer: "astra" },
  ]) {
    expect(() => ballot.vote(invalid)).toThrow();
  }
  expect(ballot.state()).toEqual(state);
  expect(ballot.vote(valid).revision).toBe(1);
});

test("a failed history write rolls back before a retry", () => {
  const state = ballot.state();
  const input = { id: state.pairs[0].id, vote: "Both poor", requestId: "retry", revision: 0 };
  using db = new Database(path);
  db.exec(`CREATE TRIGGER interrupt AFTER INSERT ON history BEGIN SELECT RAISE(FAIL, 'interrupted'); END`);
  expect(() => ballot.vote(input)).toThrow(/interrupted/);
  db.exec("DROP TRIGGER interrupt");
  expect(ballot.state()).toEqual(state);
  expect(ballot.vote(input).revision).toBe(1);
});

test("a changed manifest or source list cannot replace the saved ballot", () => {
  const id = ballot.state().pairs[0].id;
  const state = ballot.vote({ id, vote: "A", requestId: "vote", revision: 0 });
  const rest = sources.slice(1);
  expect(() => openBallot(path, "different", sources)).toThrow(/manifest/);
  expect(() => openBallot(path, hash, rest)).toThrow(/manifest/);
  expect(() => openBallot(path, hash, [sources[1], ...rest])).toThrow(/manifest/);
  expect(() => openBallot(path, hash, [{ ...sources[0], project: "other" }, ...rest])).toThrow(/sources/);
  restart();
  expect(ballot.state()).toEqual(state);
});
