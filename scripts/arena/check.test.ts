import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const embeds = "e2e/fixtures/corpus/40-embeds";
let candidate: string;

beforeEach(() => {
  candidate = mkdtempSync(join(tmpdir(), "arena-draft-"));
  cpSync(embeds, candidate, { recursive: true });
});

afterEach(() => rmSync(candidate, { recursive: true, force: true }));

function check(source = embeds) {
  const result = Bun.spawnSync([process.execPath, "scripts/arena/check.ts", source, candidate]);
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe("");
  return JSON.parse(result.stdout.toString());
}

function files(dir: string) {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => {
      const path = join(entry.parentPath, entry.name);
      return [path, readFileSync(path)];
    }));
}

test("checks a complete bundle and preserves both inputs", () => {
  const before = [files(embeds), files(candidate)];
  const report = check();
  expect(report.readable).toBe(true);
  expect(report.findings).toContainEqual(expect.objectContaining({ check: "sequence.style-override" }));
  expect(check()).toEqual(report);
  expect([files(embeds), files(candidate)]).toEqual(before);
});

test("a dropped asset or broken visual fails even with unchanged block references", () => {
  rmSync(join(candidate, "assets/images/two-renders.svg"));
  rmSync(join(candidate, "assets/sequences/login-flow.sequence.json"));
  writeFileSync(join(candidate, "assets/canvases/interaction-surfaces.canvas.json"), "{}");
  const report = check();
  expect(report.readable).toBe(false);
  for (const id of ["media.asset-missing", "canvas.unreadable", "sequence.unreadable"]) {
    expect(report.findings).toContainEqual(expect.objectContaining({ check: id, severity: "unreadable" }));
  }
});

test("reports prose and layout, with a waiver only for existing style findings", () => {
  const doc = JSON.parse(readFileSync(join(embeds, "doc.json"), "utf8"));
  doc.blocks.root.props = { area: "Guides", audience: "Editors" };
  doc.blocks["b-lead"].text = [{ insert: "Read the page; check the diagram." }];
  doc.blocks.code = {
    id: "code", type: "code", props: { language: "ts" }, children: [],
    text: [{ insert: "x".repeat(250) }],
  };
  doc.blocks.root.children.push("code");
  writeFileSync(join(candidate, "doc.json"), JSON.stringify(doc));
  const report = check();
  expect(report.readable).toBe(true);
  expect(report.findings).toContainEqual(expect.objectContaining({ check: "writing.semicolon", severity: "blocking" }));
  expect(report.findings).toContainEqual(expect.objectContaining({ check: "layout.code-line-width" }));
  expect(check(candidate).findings).toContainEqual(expect.objectContaining({ check: "writing.semicolon", severity: "advisory" }));
});

test("returns JSON for invalid block props and unreadable documents", () => {
  const path = join(candidate, "doc.json");
  const doc = JSON.parse(readFileSync(path, "utf8"));
  doc.blocks["b-lead"].props = { unexpected: true };
  writeFileSync(path, JSON.stringify(doc));
  expect(check()).toMatchObject({
    readable: false,
    findings: expect.arrayContaining([expect.objectContaining({ check: "block.schema", block: "b-lead" })]),
  });
  writeFileSync(path, "{");
  expect(check()).toMatchObject({ readable: false, findings: [{ check: "candidate.schema" }] });
});
