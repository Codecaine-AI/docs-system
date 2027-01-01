import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { compare } from "./docs-release-schema";
import { canonical, decodeSnapshot, snapshot, type Form, type Snapshot } from "./docs-release-schema-snapshot";

const scratch = mkdtempSync(join(tmpdir(), "docs-schema-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const actual = await Effect.runPromise(snapshot("."));

// Synthetic releases use real forms but do not depend on the developer's
// working tree being clean, or on CI fetching historical Git objects.
function seal({ digest: _, ...body }: Snapshot) {
  return { ...body, digest: createHash("sha256").update(canonical(body)).digest("hex") };
}
const candidate = seal({ ...actual, revision: "c".repeat(40), clean: true });
const baseline = seal({ ...candidate, revision: "a".repeat(40) });
const another = seal({ ...candidate, revision: "b".repeat(40) });

function replaceBlock(base: Snapshot, type: string, fields: Partial<Snapshot["blocks"][string]>) {
  return seal({ ...base, blocks: { ...base.blocks, [type]: { ...base.blocks[type]!, ...fields } } });
}
function withForm(base: Snapshot, type: string, form: Form) {
  return replaceBlock(base, type, { stored: form, writable: form });
}

const legacyHtml = { ...actual.blocks.html!.stored, required: ["html", "title"] };
const legacy = withForm(withForm(baseline, "html", legacyHtml), "video", actual.blocks.video!.stored);
function matrix(old = baseline) {
  const versions = ["old", "new"] as const;
  return {
    baselineRevision: old.revision, candidateRevision: candidate.revision,
    cells: versions.flatMap(editor => versions.map(server => ({ editor, server, passed: true,
      cut: editor === "old" && server === "new" ? "protected" as const : "saved" as const, paste: "preserved" as const }))),
  };
}

function file(name: string, data: unknown) {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify(data));
  return path;
}
function cli(...args: string[]) {
  const run = Bun.spawnSync([process.execPath, "scripts/docs-release-schema.ts", ...args]);
  expect(run.stderr.toString()).toBe("");
  return { status: run.exitCode, output: JSON.parse(run.stdout.toString()) };
}

test("the real registry is reproducible, including recursive properties, custom checks, actions and stored-only fields", () => {
  const first = cli("snapshot");
  expect(first.status).toBe(0);
  expect(first).toEqual(cli("snapshot", "--root", "."));
  const snap = decodeSnapshot(first.output);
  expect(snap.blocks.html!.stored.properties.title).toEqual({ type: "string" });
  expect(snap.blocks.html!.writable.properties).not.toHaveProperty("title");
  expect(snap.blocks.video!.writable.properties).toHaveProperty("caption");
  expect(snap.blocks["structured-table"]!.validators).toMatch(/^[a-f0-9]{64}$/);
  expect(snap.blocks["state-shape"]!.stored.properties.fields).toHaveProperty("items.$id", "Field");
  expect(snap.actions["file-tree.addEntry"]!.params.type).toBe("object");
}, 15_000);

test("visual rollout needs passing behavior, including one matrix per deployed revision", () => {
  const plan = compare(candidate, [baseline, another], []);
  expect(plan.classification).toBe("visual-only");
  expect(plan.writerGate.allowed).toBe(false);
  expect(plan.actions.join(" ")).not.toContain("parallel");
  expect(compare(candidate, [baseline, another], [matrix()]).writerGate.allowed).toBe(false);
  const ready = compare(candidate, [another, baseline], [matrix(), matrix(another)]);
  expect(ready.actions).toEqual(["Roll out the visual change in parallel."]);
  expect(ready.writerGate.allowed).toBe(true);
  expect(ready).toEqual(compare(candidate, [baseline, another], [matrix(another), matrix()]));
});

test("the #185 retirement preserves old data while deferring writers until readers are confirmed", () => {
  const result = compare(candidate, [legacy], [matrix()]);
  expect(result.classification).toBe("compatible-reader-first");
  expect(result.comparisons[0]!.changes).toEqual([
    "html.stored.title: now optional.",
    "html.writable.caption: retired, retained in storage.",
    "html.writable.title: retired, retained in storage.",
    "video.writable.title: retired, retained in storage.",
  ]);
  expect(result.actions[0]).toContain("hub");
  expect(result.actions[1]).toContain("readers");
  expect(result.writerGate.allowed).toBe(false);
  expect(compare(candidate, [legacy], [matrix()], candidate.revision).writerGate.allowed).toBe(true);
  expect(compare(candidate, [legacy], [matrix()], legacy.revision).writerGate.allowed).toBe(false);
  expect(compare({ ...candidate, clean: false }, [legacy], [matrix()], candidate.revision).writerGate.allowed).toBe(false);
});

test("the reviewed single-form to carry transition is directional, and conflicts at one revision stop", () => {
  const before = seal({ ...legacy, writePolicy: "e927bd530adf8b34debdee85368d552ae303802f6dce765a9e4f93c57b936b62" });
  const next = seal({ ...candidate, writePolicy: "3d4e1f29cf940dd800469c87d97d3e407914974ac3ee270c42c4b8e8b4174371" });
  const result = compare(next, [before], []);
  expect(result.classification).toBe("compatible-reader-first");
  expect(result.comparisons[0]!.changes.join(" ")).toContain("Editors can carry stored fields");
  expect(compare(before, [next], []).classification).toBe("blocked");
  expect(compare(next, [seal({ ...before, revision: next.revision })], []).classification).toBe("blocked");
});

test("only reviewed policies can advance to guarded cuts", () => {
  const guarded = seal({ ...candidate, writePolicy: "b39a9f6c5e7746b1b5d30fc466fbaf348473b5d87e03dd57f05cb2f2dc25990f" });
  for (const writePolicy of [
    "e927bd530adf8b34debdee85368d552ae303802f6dce765a9e4f93c57b936b62",
    "73f85062b9a0a39a6aab9bdba0f1f1ab3e626c66c4f65f5fa123833c5d9eaf4a",
    "3d4e1f29cf940dd800469c87d97d3e407914974ac3ee270c42c4b8e8b4174371",
  ]) {
    const source = seal({ ...baseline, writePolicy });
    expect(compare(guarded, [source], []).classification).toBe("compatible-reader-first");
    expect(compare(source, [guarded], []).classification).toBe("blocked");
  }
});

test("an optional property can narrow a previously unrestricted action", () => {
  const action = candidate.actions["canvas.addObject"]!;
  const params = { ...action.params, properties: { ...action.params.properties, note: { type: "string" } } };
  const updated = seal({ ...candidate, actions: { ...candidate.actions, "canvas.addObject": { ...action, params } } });
  const result = compare(decodeSnapshot(updated), [baseline], []);
  expect(result.classification).toBe("blocked");
  expect(result.writerGate.reasons.join(" ")).toContain("previously unrestricted");
});

test("an optional addition is reader-first, but even one incompatible baseline blocks the release", () => {
  const heading = candidate.blocks.heading!.stored;
  const added = withForm(candidate, "heading", {
    ...heading, properties: { ...heading.properties, subtitle: { type: "string" } },
  });
  expect(compare(added, [baseline], []).classification).toBe("compatible-reader-first");
  const incompatible = withForm(another, "heading", {
    ...heading, properties: { ...heading.properties, lost: { type: "string" } },
  });
  const result = compare(added, [baseline, incompatible], [matrix(), matrix(another)], added.revision);
  expect(result.classification).toBe("blocked");
  expect(result.writerGate.allowed).toBe(false);
  expect(result.writerGate.reasons.join(" ")).toContain("heading.stored.lost");
});

test("required fields, type and constraint changes, dropped data and opaque behavior changes all fail closed", () => {
  const form = candidate.blocks.heading!.stored;
  const table = candidate.blocks["structured-table"]!;
  for (const change of [
    withForm(candidate, "heading", { ...form, required: ["level"] }),
    withForm(candidate, "heading", { ...form, properties: { level: { type: "string" } } }),
    withForm(candidate, "heading", { ...form, properties: { level: { ...form.properties.level, maximum: 5 } } }),
    withForm(candidate, "html", candidate.blocks.html!.writable),
    replaceBlock(candidate, "structured-table", { validators: null }),
    replaceBlock(candidate, "structured-table", { validators: "e".repeat(64) }),
    replaceBlock(candidate, "structured-table", { carriesText: !table.carriesText }),
    seal({ ...candidate, validation: "d".repeat(64) }),
    seal({ ...candidate, writePolicy: "e".repeat(64) }),
    seal({ ...candidate, actions: { ...candidate.actions,
      "file-tree.addEntry": { ...candidate.actions["file-tree.addEntry"]!, params: form } } }),
  ]) {
    const result = compare(decodeSnapshot(change), [baseline], [matrix()], candidate.revision);
    expect(result.classification).toBe("blocked");
    expect(result.writerGate.allowed).toBe(false);
  }
});

test("unknown nested keywords, extra fields, broken references and inconsistent or corrupt snapshots are refused", () => {
  const form = candidate.blocks.heading!.stored;
  for (const field of [{ type: "mystery" }, { type: "integer", unknown: true }, { $ref: "missing" },
    { type: "array", items: { type: "string", futureConstraint: true } }]) {
    expect(() => decodeSnapshot(withForm(candidate, "heading", { ...form, properties: { level: field } }))).toThrow();
  }
  expect(() => decodeSnapshot(replaceBlock(candidate, "heading", { writable: { ...form, required: ["level"] } }))).toThrow();
  expect(() => decodeSnapshot({ ...candidate, revision: baseline.revision })).toThrow(/digest/);
  expect(() => decodeSnapshot({ ...candidate, unknown: 1 })).toThrow();
});

test("matrix rows must be unique, successful and tied to the exact two revisions", () => {
  const pass = matrix();
  for (const invalid of [
    [pass, pass],
    [{ ...pass, cells: pass.cells.map(cell => ({ ...cell, cut: "saved" as const })) }],
    [{ ...pass, cells: pass.cells.map(cell => ({ ...cell, cut: "protected" as const })) }],
    [matrix(another)],
    [{ ...pass, candidateRevision: another.revision }],
    [{ ...pass, cells: pass.cells.slice(1) }],
    [{ ...pass, cells: [...pass.cells.slice(1), pass.cells[1]!] }],
    [{ ...pass, cells: pass.cells.map((cell, i) => ({ ...cell, passed: i !== 0 })) }],
  ]) {
    const result = compare(candidate, [baseline], invalid, candidate.revision);
    expect(result.classification).toBe("blocked");
    expect(result.writerGate.allowed).toBe(false);
  }
  expect(compare(candidate, [], []).classification).toBe("blocked");
  expect(compare(candidate, [baseline, baseline], []).classification).toBe("blocked");
});

test("a green save cannot hide lost, rejected or missing cross-page paste evidence", () => {
  const args = ["compare", "--candidate", file("target", candidate), "--baseline", file("source", baseline),
    "--readers-ready", candidate.revision, "--require-writers"];
  for (const paste of ["lost-text", "rejected", "unverified", undefined]) {
    const proof = matrix();
    const cells = proof.cells.map((cell, index) => index === 1 ? { ...cell, paste } : cell);
    const result = cli(...args, "--matrix", file("paste", { ...proof, cells }));
    expect(result.status).toBe(1);
    expect(result.output.classification).toBe("blocked");
    expect(result.output.writerGate.allowed).toBe(false);
  }
});

test("CLI distinguishes a plan from permission to write and rejects rehearsal evidence and bad input", () => {
  const args = ["compare", "--candidate", file("candidate", candidate), "--baseline", file("old", legacy)];
  const proof = ["--matrix", file("pass", matrix()), "--readers-ready", candidate.revision];
  expect(cli(...args).status).toBe(0);
  expect(cli(...args, "--require-writers").status).toBe(1);
  expect(cli(...args, "--require-writers", ...proof).status).toBe(0);
  for (const bad of [
    ["--matrix", file("rehearsal", { ...matrix(), candidateRevision: null })],
    ["--matrix", file("invalid", { ...matrix(), cells: [{ editor: "other", server: "new", passed: "yes" }] })],
    ["--candidate", file("duplicate", another)],
    ["--baseline", file("garbage", {})],
  ]) {
    const result = cli(...args, ...bad);
    expect(result.status).toBe(1);
    expect(result.output.classification).toBe("blocked");
    expect(result.output.writerGate.allowed).toBe(false);
  }
}, 15_000);
