import { Database } from "bun:sqlite";
import { randomInt, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Array as Arr, Data, Option, Schema } from "effect";

const pairCount = 20;
const identifier = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isPattern(/^[^\0]+$/));
const source = Schema.Struct({ id: identifier, project: identifier });
type Source = typeof source.Type;
const manifest = Schema.Struct({
  manifestHash: identifier,
  sources: Schema.Array(source).check(Schema.isBetweenLength(pairCount, pairCount)),
});
const assignment = Schema.Struct({
  id: Schema.String.check(Schema.isUUID(4)),
  source: identifier,
  project: identifier,
  writerA: Schema.Literals(["astra", "neon"]),
});
const edit = Schema.Struct({
  id: assignment.fields.id,
  vote: Schema.Literals(["A", "B", "Tie", "Both poor"]),
  revision: Schema.Natural,
});
const voteRequest = Schema.Struct({ ...edit.fields, requestId: identifier, confirmed: Schema.optionalKey(Schema.Boolean) });
const decodeVote = Schema.decodeUnknownOption(voteRequest, { onExcessProperty: "error" });
const readLatest = Schema.decodeUnknownSync(Schema.Array(edit));
const readPrevious = Schema.decodeUnknownSync(Schema.NullOr(edit));

class BallotError extends Data.TaggedError("BallotError")<{ readonly message: string }> {}

function shuffled<T>(items: readonly T[]) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function assign(sources: readonly Source[]) {
  const groups = Arr.groupBy(sources, item => item.project);
  // Alternate across group boundaries so odd projects take turns getting the extra A.
  const grouped = shuffled(Object.values(groups)).flatMap(group => shuffled(group));
  const pairs = grouped.map(({ id, project }, index) => ({
    id: randomUUID(), source: id, project, writerA: index % 2 === 0 ? "astra" : "neon",
  }));
  return shuffled(pairs);
}

function initialize(db: Database, manifestHash: string, sources: readonly Source[]) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ballot (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      manifestHash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pairs (
      position INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL UNIQUE,
      project TEXT NOT NULL,
      writerA TEXT NOT NULL CHECK (writerA IN ('astra', 'neon'))
    );
    CREATE TABLE IF NOT EXISTS history (
      revision INTEGER PRIMARY KEY,
      requestId TEXT NOT NULL UNIQUE,
      id TEXT NOT NULL REFERENCES pairs(id),
      vote TEXT NOT NULL CHECK (vote IN ('A', 'B', 'Tie', 'Both poor')),
      recordedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const saved = Schema.decodeUnknownSync(Schema.NullOr(Schema.Struct({ manifestHash: identifier })))(
    db.query("SELECT manifestHash FROM ballot").get(),
  );
  if (!saved) {
    db.run("INSERT INTO ballot (singleton, manifestHash) VALUES (1, ?)", [manifestHash]);
    const insert = db.query("INSERT INTO pairs (position, id, source, project, writerA) VALUES (?, ?, ?, ?, ?)");
    for (const [position, pair] of assign(sources).entries()) {
      insert.run(position, pair.id, pair.source, pair.project, pair.writerA);
    }
  } else if (saved.manifestHash !== manifestHash) {
    throw new BallotError({ message: "Ballot manifest changed" });
  }
  const pairs = Schema.decodeUnknownSync(Schema.Array(assignment))(
    db.query("SELECT id, source, project, writerA FROM pairs ORDER BY position").all(),
  );
  const projects = new Map(sources.map(item => [item.id, item.project]));
  if (pairs.length !== pairCount || pairs.some(pair => projects.get(pair.source) !== pair.project)) {
    throw new BallotError({ message: "Ballot sources changed" });
  }
  return new Map(pairs.map(pair => [pair.id, pair]));
}

function ballot(db: Database, assignments: Map<string, typeof assignment.Type>) {
  // A single snapshot of the latest edits gives both the public state and its revision.
  const latest = db.query(`
    SELECT id, vote, revision FROM history
    WHERE revision IN (SELECT MAX(revision) FROM history GROUP BY id)
  `);
  function state() {
    const rows = readLatest(latest.all());
    const votes = new Map(rows.map(row => [row.id, row.vote]));
    return {
      revision: Math.max(0, ...rows.map(row => row.revision)),
      locked: votes.size === assignments.size,
      pairs: Array.from(assignments.keys(), id => ({ id, vote: votes.get(id) ?? null })),
    };
  }

  function resolve(id: string, side: "A" | "B" | "Original"): {
    source: string;
    writer: "astra" | "neon" | "original";
  } {
    const pair = assignments.get(id);
    if (!pair) throw new BallotError({ message: "Invalid pair" });
    const { source, writerA } = pair;
    switch (side) {
      case "Original": return { source, writer: "original" };
      case "A": return { source, writer: writerA };
      case "B": return { source, writer: writerA === "astra" ? "neon" : "astra" };
      default: throw new BallotError({ message: "Invalid side" });
    }
  }

  const previous = db.query("SELECT id, vote, revision FROM history WHERE requestId = ?");
  const insert = db.query("INSERT INTO history (revision, requestId, id, vote) VALUES (?, ?, ?, ?)");
  const record = db.transaction(({ id, vote, revision, requestId, confirmed }: typeof voteRequest.Type) => {
    const current = state();
    const saved = readPrevious(previous.get(requestId));
    // A reply can be lost even for the last vote. Never apply the request twice.
    if (saved) {
      if (saved.id !== id || saved.vote !== vote || saved.revision !== revision + 1) {
        throw new BallotError({ message: "Conflicting requestId" });
      }
      return current;
    }
    if (current.locked) throw new BallotError({ message: "Ballot locked" });
    if (current.revision !== revision) throw new BallotError({ message: "Stale revision" });
    if (!assignments.has(id)) throw new BallotError({ message: "Invalid pair" });
    const willLock = current.pairs.every(pair => pair.vote !== null || pair.id === id);
    if (willLock && !confirmed) throw new BallotError({ message: "Confirm the final vote" });
    insert.run(revision + 1, requestId, id, vote);
    return state();
  });

  function vote(input: unknown) {
    const request = decodeVote(input);
    if (Option.isNone(request)) throw new BallotError({ message: "Invalid vote" });
    return record.immediate(request.value);
  }

  return { state, resolve, vote, close: () => db.close() };
}

export function openBallot(dbPath: string, manifestHash: string, sources: readonly Source[]) {
  if (!Schema.is(manifest)({ manifestHash, sources }) || new Set(sources.map(item => item.id)).size !== pairCount) {
    throw new BallotError({ message: "Invalid ballot manifest" });
  }
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath, { strict: true, create: true });
  try {
    if (dbPath !== ":memory:") chmodSync(dbPath, 0o600);
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA synchronous = EXTRA;");
    const assignments = db.transaction(() => initialize(db, manifestHash, sources)).immediate();
    return ballot(db, assignments);
  } catch (error) {
    db.close();
    throw error;
  }
}
