import { createHash } from "node:crypto";
import { afterEach, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { WRITING_GUIDE } from "@codecaine-ai/sequence/language";
import { SEQUENCE_WRITING_SOURCE, canvasFamilyGuidesSection, chartGuidesSection, loadGuidance, guidanceTopics, trimLintedSequenceWritingGuide } from "./guidance";
import { COMPONENT_MICRO_CARDS, renderCoreAuthoringGuideXml } from "./authoring-guide";
import { BUILD_GUIDE } from "./guidance-standards";
import { INSTRUCTIONS } from "./instructions";
import { ALL_COMPONENTS } from "../../docs-model/src/components";
import { AUTHORING_BUNDLES, STANDARDS_BUNDLES, STYLE_GUIDE_BUNDLES, WORKFLOW_BUNDLES, assembleAuthoringGuidance, componentGuidance } from "../../docs-model/src/authoring-guidance";

const temporary: string[] = [];
const corpus = resolve(import.meta.dir, "../../../docs");
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function temp() { const path = await mkdtemp(join(tmpdir(), "codecaine-guidance-")); temporary.push(path); return path; }

test("external guidance uses the shared renderer and covers every registered component", async () => {
  const snapshot = await loadGuidance();
  expect(snapshot.components.map(component => component.name)).toEqual(ALL_COMPONENTS.map(component => component.manifest.name));
  expect(snapshot.components.flatMap(component => component.ownedTypes)).toEqual(ALL_COMPONENTS.flatMap(component => component.manifest.ownedTypes));
  const assembled = assembleAuthoringGuidance(corpus, await Promise.all(AUTHORING_BUNDLES.map(async bundle => {
    const path = join(corpus, bundle, "doc.json");
    return { path, status: "ok", content: await readFile(path, "utf8") };
  })));
  // The trimmed sequence package WRITING_GUIDE follows the corpus guidance (lint-covered reader rules removed).
  const trimmedSequence = trimLintedSequenceWritingGuide(WRITING_GUIDE);
  // The chart guides and the 5 Canvas family guides close the text.
  expect(snapshot.text).toBe(`${assembled}\n${BUILD_GUIDE}\n<sequence_writing source="${SEQUENCE_WRITING_SOURCE}">\n${trimmedSequence.trimEnd()}\n</sequence_writing>\n${chartGuidesSection()}\n${canvasFamilyGuidesSection()}`);
  expect(trimmedSequence).not.toContain("Keep a plain-words label to 40 characters or fewer");
  expect(trimmedSequence).not.toContain("Keep a guard to 60 characters or fewer");
  expect(trimmedSequence).not.toContain("Keep a diagram to about 5 participants and 20 messages");
  expect(trimmedSequence).not.toContain("Fix each `long-label`");
  expect(trimmedSequence).not.toContain("**Size, Notes and Findings**");
  expect(trimmedSequence).toContain("- **Notes**");
  // Non-linted and partially-linted reader rules stay intact.
  expect(trimmedSequence).toContain("Draw one arrow for each call.");
  expect(trimmedSequence).toContain("Keep each argument the brief names and drop the others.");
  expect(trimmedSequence).toContain("A note cannot restrict a branch, so a condition never moves to a note.");
  expect(() => trimLintedSequenceWritingGuide("drifted guide")).toThrow("trimLintedSequenceWritingGuide drift");
  expect(snapshot.text).toContain("State Shape");
  expect(snapshot.text).toContain("Interaction Surface");
  for (const component of snapshot.components) {
    expect(component.whenToUse.length).toBeGreaterThan(30);
    expect(component.example.length).toBeGreaterThan(20);
    expect(snapshot.componentReferences[component.name]!.length).toBeGreaterThan(100);
  }
  expect((await loadGuidance()).snapshotId).toBe(snapshot.snapshotId);
});

test("the snapshot hashes only served sources", async () => {
  const { sources } = await loadGuidance();
  expect(sources.filter(source => source.path.includes("skills/"))).toEqual([]);
  const digest = (content: string) => createHash("sha256").update(content).digest("hex");
  const byPath = new Map(sources.map(source => [source.path, source.sha256]));
  expect(byPath.get("@codecaine-ai/docs-mcp#instructions")).toBe(digest(INSTRUCTIONS));
  expect(byPath.get("@codecaine-ai/docs-mcp#authoring_guide")).toBe(digest(renderCoreAuthoringGuideXml()));
  expect(byPath.get("@codecaine-ai/docs-mcp#component_cards")).toBe(digest(JSON.stringify(COMPONENT_MICRO_CARDS)));
  expect([...new Set(sources.map(source => source.kind))].sort()).toEqual(["component-doc", "component-manifest", "renderer", "sequence-writing", "standard", "style", "workflow"]);
});

test("guidance topics split the snapshot into whole pages without losing text", async () => {
  const snapshot = await loadGuidance();
  const topics = guidanceTopics(snapshot);
  const text = (name: string) => topics.find(topic => topic.topic === name)?.text ?? "";
  const pages = (body: string) => [...body.matchAll(/^  <doc path="([^"]+)"/gm)].map(match => match[1]);
  expect(pages(text("style"))).toEqual([...STYLE_GUIDE_BUNDLES]);
  expect(pages(text("workflow"))).toEqual([...WORKFLOW_BUNDLES]);
  expect(text("components")).toContain("<docs_visual_components");
  expect(text("components")).toContain("<docs_component_catalog");
  expect(topics.filter(topic => topic.topic.startsWith("standards-")).map(topic => pages(topic.text))).toEqual(STANDARDS_BUNDLES.map(bundle => [bundle]));
  expect(topics.map(topic => topic.topic)).not.toContain("codebase-profile");
  expect(pages(text("standards-layout-patterns"))).toEqual(["10-system-design/10-doc-standards/40-layout-patterns"]);
  expect(pages(text("standards-code-mapping"))).toEqual(["10-system-design/10-doc-standards/50-code-mapping"]);
  expect(topics.find(topic => topic.topic === "standards-layout-patterns")?.covers).toContain("starting or reorganizing a corpus");
  expect(topics.find(topic => topic.topic === "standards-code-mapping")?.covers).toContain("Optional code mapping standard");
  for (const family of ["system-map", "flow", "hierarchy", "state-machine", "data-model"] as const) {
    expect(text(family), family).toContain(`<canvas_family_guide topic="${family}">`);
  }
  expect(text("data-model")).toContain("9 entities per domain section");
  expect(text("all")).toBe(snapshot.text);
  // Topics reuse the snapshot's own lines, and together they cover every line, so no section can drop out.
  const lines = new Set(snapshot.text.split("\n"));
  const split = topics.filter(topic => topic.topic !== "all").flatMap(topic => topic.text.split("\n"));
  expect(split.filter(line => !lines.has(line))).toEqual([]);
  expect([...lines].filter(line => !split.includes(line))).toEqual([]);
});

test("components topic tells agents when to use a checklist and how to tick it", async () => {
  const components = guidanceTopics(await loadGuidance()).find(topic => topic.topic === "components")?.text ?? "";
  expect(components).toContain("checklist");
  expect(components).toContain("checked");
  expect(components).toContain("docs_list_item_set_checked");
});

test("registered components cannot silently omit selection guidance", () => {
  expect(() => componentGuidance([{ name: "custom", ownedTypes: ["code"], description: "Custom" }])).toThrow("has no authoring guidance");
});

test("canonical edits change the next snapshot while existing snapshots remain unchanged", async () => {
  const target = join(await temp(), "docs");
  // Consumer checkouts can link their docs directory. Copy the served files into
  // freshly created fixture directories before editing or removing any of them.
  const bundles = new Set([...AUTHORING_BUNDLES, ...componentGuidance().map(component => component.docsPath)]);
  for (const bundle of bundles) {
    const directory = join(target, bundle);
    await mkdir(directory, { recursive: true });
    await copyFile(join(corpus, bundle, "doc.json"), join(directory, "doc.json"));
  }
  const before = await loadGuidance({ docsRoot: target });
  const path = join(target, AUTHORING_BUNDLES[0]!, "doc.json");
  const document = JSON.parse(await readFile(path, "utf8"));
  document.title = "Revised Structure Standard";
  await writeFile(path, JSON.stringify(document));
  const after = await loadGuidance({ docsRoot: target });
  expect(after.snapshotId).not.toBe(before.snapshotId);
  expect(after.text).toContain("Revised Structure Standard");
  expect(before.text).not.toContain("Revised Structure Standard");
  const changed = after.sources.filter((source, index) => source.sha256 !== before.sources[index]!.sha256);
  expect(changed.map(source => source.path)).toEqual([`docs/${AUTHORING_BUNDLES[0]}/doc.json`]);
  await writeFile(path, "{}");
  await expect(loadGuidance({ docsRoot: target })).rejects.toThrow("structurally invalid");
  await rm(path);
  await expect(loadGuidance({ docsRoot: target })).rejects.toThrow();
});

test("physical build guidance is discoverable and its checklist stays in the optional chapter", async () => {
  const snapshot = await loadGuidance();
  const chapter = guidanceTopics(snapshot).find(t => t.topic === "build-guide");
  expect(chapter?.covers).toContain("Physical builds only");
  expect(chapter?.text).toBe(BUILD_GUIDE);
  for (const cue of ["Files and Gaps", "preview", "quantity", "apart", "joined", "power off", "Support the load", "grooves close", "approval before drilling"]) {
    expect(chapter?.text).toContain(cue);
  }
  const guide = renderCoreAuthoringGuideXml();
  expect(guide).toContain("topic build-guide");
  expect(guide).not.toContain("grooves close");
  expect(guide).toContain("If docs_check blocks approved text, stop");
  expect(guide).toContain("earlier study");
  expect(guide).toContain("would or could for planned behavior");
  expect(guide).toContain("directly below the opening paragraph");
  expect(guide).toContain("status chip");
});

test("the pinned style, structure and component topics agree on the authoring limits", async () => {
  const snapshot = await loadGuidance();
  const topics = new Map(guidanceTopics(snapshot).map(t => [t.topic, t.text]));
  const style = topics.get("style")!;
  for (const cue of ["over 4 sentences and over 60 words", "over 120 words, ignoring link-only", "800 visible words", "apply Title Case", "planned behavior"]) {
    expect(style.toLowerCase()).toContain(cue.toLowerCase());
  }
  for (const name of ["style", "standards-lints-and-checks", "components"]) {
    expect(topics.get(name)).toContain("4 sentences and 40 words");
  }
  for (const name of ["style", "standards-lints-and-checks"]) {
    expect(topics.get(name)).toContain("3 short sentences");
  }
  expect(topics.get("standards-structure")).toContain("under 80 words with no visual");
  expect(topics.get("standards-structure")).toContain("Level 5 and deeper produce a warning");
  expect(snapshot.text).not.toMatch(/collapse at (one|1)|never nest deeper than L4|900 total prose words|limit of two sentences/i);
});
