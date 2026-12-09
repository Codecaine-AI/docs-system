import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { GUIDANCE_TOPICS, loadGuidance, setServedTextHook } from "./guidance";
import { CORE_RULE_REGISTRY } from "./authoring-guide";
import { SCENARIOS, SEQUENCE_WRITING_REFUSAL, guidanceManifest, type ManifestUnit } from "./guidance-manifest";
import { createInteractionService } from "./service";
import pkg from "../package.json";

const manifest = await guidanceManifest();
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

describe("coverage", () => {
  test("every unit has a destination topic, a named drop or a named keep, and no other destination", () => {
    const findings = manifest.flatMap(unit => {
      const destination = unit.destination as Record<string, unknown>;
      const keys = Object.keys(destination).sort().join(",");
      if (keys === "topic") return GUIDANCE_TOPICS.includes(destination.topic as string) ? [] : [`${unit.id}: unknown topic ${destination.topic}`];
      if (keys === "drop,reason") return ["instruments", "skill-folder"].includes(destination.drop as string) && String(destination.reason).trim() !== "" ? [] : [`${unit.id}: a drop names instruments or skill-folder and a reason`];
      if (keys === "drop,lintRules,reason") return destination.drop === "lint" && Array.isArray(destination.lintRules) && destination.lintRules.length > 0 && String(destination.reason).trim() !== "" ? [] : [`${unit.id}: a lint drop names drop:"lint", lintRules, and a reason`];
      if (keys === "keep,reason") return String(destination.keep).trim() !== "" && String(destination.reason).trim() !== "" ? [] : [`${unit.id}: a keep names its place and a reason`];
      return [`${unit.id}: destination ${JSON.stringify(destination)} is not a topic, a drop or a keep`];
    });
    expect(findings).toEqual([]);
    expect(new Set(manifest.map(unit => unit.id)).size).toBe(manifest.length);
    expect(manifest.filter(unit => !(unit.scenario in SCENARIOS)).map(unit => unit.id)).toEqual([]);
    // Each unit is proved by its anchors, except a skill-folder or lint drop (checked by lintRules in CORE_RULE_REGISTRY).
    const unanchored = (unit: ManifestUnit) => "drop" in unit.destination && (unit.destination.drop === "skill-folder" || unit.destination.drop === "lint");
    expect(manifest.filter(unit => unanchored(unit) !== (unit.anchors.length === 0)).map(unit => unit.id)).toEqual([]);
  });
});

// In process, never through the daemon: ensureDaemon reuses a running daemon without a code check.
test("lists 92 tools, built from createDocsTools plus the metadata tools", () => {
  const service = createInteractionService({ judgmentEngine: null, managed: true, env: { CODECAINE_DOCS_BUILD: "test" } });
  try {
    const tools = service.listTools();
    const names = tools.map(tool => tool.name);
    expect(names.length).toBe(92);
    expect(new Set(names).size).toBe(92);
    expect(names).toEqual(expect.arrayContaining(["docs_annotation_write", "docs_proposal_decide", "docs_changeset_decide", "docs_changeset_bind", "docs_history", "docs_history_restore", "docs_move", "docs_delete", "docs_assets"]));
    // A merged tool picks its mode from typed properties. Pi's Anthropic converter drops a top-level oneOf, anyOf or allOf.
    expect(tools.filter(tool => ["oneOf", "anyOf", "allOf"].some(key => key in tool.inputSchema)).map(tool => tool.name)).toEqual([]);
    const write = tools.find(tool => tool.name === "docs_annotation_write")!.inputSchema as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(write.properties)).toEqual(["project", "path", "expected_annotations_hash", "add", "reply", "resolve", "thread", "task_id"]);
    expect(write.required).toEqual(["project", "path", "task_id"]);
  } finally { service.close(); }
});

const SEQUENCE_GATE = SEQUENCE_WRITING_REFUSAL;
const page: DocDocument = {
  schemaVersion: 1, id: "page", title: "Page", root: "root",
  blocks: { root: { id: "root", type: "paragraph", props: {}, children: ["body"] }, body: { id: "body", type: "paragraph", props: {}, children: [], text: [{ insert: "Original." }] } },
};
/** A workspace whose members.json lists one docs project per name. */
async function workspaceWith(names: string[]) {
  const root = await mkdtemp(join(tmpdir(), "codecaine-capabilities-"));
  await writeFile(join(root, "members.json"), JSON.stringify(names.map(dir => ({ dir }))));
  for (const name of names) {
    await mkdir(join(root, name, "docs/page"), { recursive: true });
    await writeFile(join(root, name, "docs/page/doc.json"), serializeDocDocument(page));
  }
  return root;
}
const INDEX_FIELDS = ["ok", "protocol_version", "server_version", "tool_contract_hash", "guidance_snapshot", "scope", "guidance_tool", "entry_tool", "completion_tools", "operations", "topics", "discovery_tools", "projects", "warnings", "next_cursor", "call_id"];

describe("docs_capabilities", () => {
  let service: ReturnType<typeof createInteractionService>;
  let workspace: string;
  beforeAll(async () => { service = createInteractionService({ judgmentEngine: null, managed: true, env: { CODECAINE_DOCS_BUILD: "test" } }); workspace = await workspaceWith(["alpha", "beta"]); });
  afterAll(async () => { await Bun.sleep(30); service.close(); await rm(workspace, { recursive: true, force: true }); });
  const call = async (name: string, args: Record<string, unknown> = {}, cwd = workspace) => (await service.call(cwd, name, args)).structuredContent as Record<string, any>;

  test("returns the index fields, each topic with its size and gate, and the projects of the workspace", async () => {
    const result = await service.call(tmpdir(), "docs_capabilities", { workspace });
    const { workspace: resolved } = await service.discover(workspace);
    const index = result.structuredContent as Record<string, any>;
    expect(Object.keys(index)).toEqual(INDEX_FIELDS);
    expect(Buffer.byteLength((result.content[0] as { text: string }).text)).toBeLessThanOrEqual(4096);
    const names = service.listTools().map(tool => tool.name);
    expect(index).toMatchObject({
      protocol_version: "1", server_version: pkg.version, guidance_snapshot: (await loadGuidance()).snapshotId, scope: { workspace: resolved },
      guidance_tool: "docs_guidance", entry_tool: "docs_begin", completion_tools: ["docs_check"], warnings: [], next_cursor: null,
    });
    expect(index.tool_contract_hash).toBe(`sha256:${sha256(JSON.stringify(service.listTools()))}`);
    expect([...index.operations, ...index.discovery_tools.map((tool: any) => tool.name)].filter(name => !names.includes(name))).toEqual([]);
    expect(index.discovery_tools.map((tool: any) => tool.name)).toEqual(["docs_tree", "docs_search"]);
    expect(index.topics.map((topic: any) => topic.id)).toEqual([...GUIDANCE_TOPICS]);
    const discovered = (await service.discover(workspace)).projects.map(({ id, name }) => ({ id, name }));
    expect(index.projects).toEqual(discovered);
    // Every other tool accepts a project id that the index returned.
    expect((await call("docs_read", { project: index.projects[0].id, path: "page" })).ok).toBe(true);
    const style = index.topics[0];
    expect(style.bytes).toBe(Buffer.byteLength((await call("docs_guidance", { topic: "style" })).guidance));
    const gates = Object.fromEntries(index.topics.filter((topic: any) => topic.required_for.length > 0).map((topic: any) => [topic.id, topic.required_for]));
    expect(Object.keys(gates)).toEqual(["sequence-writing"]);
    expect(style.required_for).toEqual([]);
    expect(gates["sequence-writing"]).toEqual(["docs_component_create", "docs_sequence_set_program"]);
  });

  test("required_for lists exactly the writes the service refuses until the task receives the card", async () => {
    const { topics, projects } = await call("docs_capabilities");
    // docs_begin pushes the core XML authoring guide inline, so style has no extra gate.
    expect(topics[0].required_for).toEqual([]);
    const sequence: string[] = [];
    for (const { name } of service.listTools()) {
      if (["docs_capabilities", "docs_begin", "docs_guidance"].includes(name)) continue;
      const { task_id } = await call("docs_begin");
      const res = await call(name, { task_id, project: projects[0].id, path: "page", component: "sequence" });
      if (typeof res.detail === "string" && res.detail.includes(SEQUENCE_GATE)) sequence.push(name);
    }
    expect(sequence).toEqual(topics.find((topic: any) => topic.id === "sequence-writing").required_for);
    const { task_id } = await call("docs_begin");
    expect(String((await call("docs_component_create", { task_id, project: projects[0].id, path: "page", component: "canvas" })).detail ?? "")).not.toContain(SEQUENCE_GATE);
  });

  test("a sequence write is refused once with <sequence_card> inline, then succeeds on retry", async () => {
    const own = await workspaceWith(["gamma"]);
    try {
      const at = (name: string, args: Record<string, unknown> = {}) => call(name, args, own);
      const project = (await at("docs_capabilities")).projects[0].id;
      const begin = async () => String((await at("docs_begin")).task_id);
      const src = "./assets/sequences/gate.sequence.json";
      const create = async (task_id: string) => at("docs_component_create", { task_id, project, path: "page", expected_hash: (await at("docs_read", { project, path: "page" })).hash, component: "sequence", src, document: { version: 1, id: "gate", participants: [], items: [], style: {} } });
      const first = await begin();
      const firstRefusal = await create(first);
      expect(firstRefusal.ok).toBe(false);
      expect(String(firstRefusal.detail)).toContain(SEQUENCE_GATE);
      expect(String(firstRefusal.detail)).toContain("<sequence_card>");
      // Refusal already delivered <sequence_card> and unlocked the task (1 retry, 0 extra lookup calls).
      expect((await create(first)).ok).toBe(true);
      const { blockId } = await at("docs_insert", { task_id: first, project, path: "page", expected_hash: (await at("docs_read", { project, path: "page" })).hash, parentId: "root", index: 1, type: "sequence", props: { src } });
      // The card is per task: a new task is refused once with <sequence_card> inline, then succeeds on retry.
      const second = await begin();
      const read = await at("docs_component_read", { project, path: "page", blockId });
      const write = { task_id: second, project, path: "page", blockId, expected_hash: read.doc_hash, expected_component_hash: read.hash, params: { program: "participant 1 text=client kind=actor\nparticipant 2 text=service\n\nseq\n  1 > 2 text=request\n" } };
      const secondRefusal = await at("docs_sequence_set_program", write);
      expect(secondRefusal.ok).toBe(false);
      expect(String(secondRefusal.detail)).toContain(SEQUENCE_GATE);
      expect(String(secondRefusal.detail)).toContain("<sequence_card>");
      expect((await at("docs_component_read", { project, path: "page", blockId })).hash).toBe(read.hash);
      expect(await at("docs_sequence_set_program", write)).toMatchObject({ ok: true, hash: expect.any(String), patch_id: expect.any(String) });
      expect((await at("docs_component_read", { project, path: "page", blockId })).hash).not.toBe(read.hash);

      // The advertised MCP schema for docs_component_read must accept optional task_id even with additionalProperties: false.
      const componentReadTool = service.listTools().find((tool) => tool.name === "docs_component_read");
      expect(componentReadTool).toBeDefined();
      const componentReadSchema = componentReadTool!.inputSchema as { properties?: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
      expect(componentReadSchema.properties?.task_id).toEqual({ type: "string", minLength: 1 });
      expect(componentReadSchema.required ?? []).not.toContain("task_id");
      const third = await begin();
      const readWithTaskArgs = { task_id: third, project, path: "page", blockId };
      for (const key of Object.keys(readWithTaskArgs)) {
        expect(componentReadSchema.properties).toHaveProperty(key);
      }
      // Reading an existing sequence block with task_id delivers <sequence_card> inline and unlocks sequence writes without refusal.
      const readWithTaskResult = await service.call(own, "docs_component_read", readWithTaskArgs);
      const trailingTexts = readWithTaskResult.content.slice(1).map((item) => (item as { text?: string }).text ?? "");
      expect(trailingTexts.some((text) => text.includes("<sequence_card>"))).toBe(true);
      const readWithTask = readWithTaskResult.structuredContent as Record<string, any>;
      const unlockedWrite = await at("docs_sequence_set_program", {
        task_id: third,
        project,
        path: "page",
        blockId,
        expected_hash: readWithTask.doc_hash,
        expected_component_hash: readWithTask.hash,
        params: { program: "participant 1 text=client kind=actor\nparticipant 2 text=service\n\nseq\n  1 > 2 text=ping\n" },
      });
      expect(unlockedWrite).toMatchObject({ ok: true, hash: expect.any(String), patch_id: expect.any(String) });
    } finally { await Bun.sleep(30); await rm(own, { recursive: true, force: true }); }
  });

  test("a workspace with many projects pages the index within 4,096 bytes per page", async () => {
    const many = await workspaceWith(Array.from({ length: 60 }, (_, i) => `project-with-a-longer-name-${String(i).padStart(2, "0")}`));
    try {
      const pages: Record<string, any>[] = [];
      let cursor: string | undefined;
      do {
        const result = await service.call(many, "docs_capabilities", cursor === undefined ? {} : { cursor });
        expect(Buffer.byteLength((result.content[0] as { text: string }).text)).toBeLessThanOrEqual(4096);
        const index = result.structuredContent as Record<string, any>;
        expect(Object.keys(index)).toEqual(INDEX_FIELDS);
        pages.push(index);
        cursor = index.next_cursor ?? undefined;
      } while (cursor !== undefined);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.flatMap(index => index.topics).map((topic: any) => topic.id)).toEqual([...GUIDANCE_TOPICS]);
      expect(pages.flatMap(index => index.projects)).toEqual((await service.discover(many)).projects.map(({ id, name }) => ({ id, name })));
      expect(await call("docs_capabilities", { cursor: "-1" }, many)).toMatchObject({ ok: false, detail: expect.stringContaining("Unknown cursor") });
      // Another first-page call that finds the same projects keeps the generation, so the old cursor still returns the next page.
      const first = await call("docs_capabilities", {}, many);
      await call("docs_capabilities", {}, many);
      expect((await call("docs_capabilities", { cursor: first.next_cursor }, many)).projects).toEqual(pages[1]!.projects);
      // A rescan that finds a new project starts a new generation, so the old page set's cursor is refused.
      const members = JSON.parse(await readFile(join(many, "members.json"), "utf8")) as { dir: string }[];
      await writeFile(join(many, "members.json"), JSON.stringify([...members, { dir: "added" }]));
      await mkdir(join(many, "added", "docs/page"), { recursive: true });
      await writeFile(join(many, "added", "docs/page/doc.json"), serializeDocDocument(page));
      await call("docs_capabilities", {}, many);
      expect(await call("docs_capabilities", { cursor: first.next_cursor }, many)).toEqual(expect.objectContaining({ ok: false, detail: "The project list changed. Call docs_capabilities without a cursor for the first page." }));
    } finally { await rm(many, { recursive: true, force: true }); }
  });
});

/** The tools in tools/list, and the text of each write gate's refusal. */
type Observed = { tools: ReadonlySet<string>; refusals: readonly string[] };

/** Every way the served text fails to keep a unit. A unit needs each anchor. Recorded behavior needs its tools listed and named, and its exact refusal. */
function contractFindings(unit: ManifestUnit, served: string, observed: Observed): string[] {
  const findings: string[] = [];
  for (const anchor of unit.anchors) if (!served.includes(anchor)) findings.push(`${unit.id}: the served text lacks "${anchor}"`);
  for (const tool of unit.behavior?.tools ?? []) {
    if (!observed.tools.has(tool)) findings.push(`${unit.id}: ${tool} is not in tools/list`);
    if (!served.includes(tool)) findings.push(`${unit.id}: the served text does not name ${tool}`);
  }
  if (unit.behavior?.refusal !== undefined && !observed.refusals.some((r) => typeof r === "string" && r.includes(unit.behavior!.refusal!))) findings.push(`${unit.id}: the service refuses with ${JSON.stringify(observed.refusals)}`);
  return findings;
}

/** The test hook body: the served text without the unit's lines and anchor phrases. */
const strip = (unit: ManifestUnit) => (text: string) => {
  const lines = new Set(unit.text.split("\n").map(line => line.trim()).filter(line => line !== ""));
  let out = text.split("\n").filter(line => !lines.has(line.trim())).join("\n");
  for (const anchor of unit.anchors) while (out.includes(anchor)) out = out.replaceAll(anchor, "");
  return out;
};

describe("manifest contract", () => {
  let service: ReturnType<typeof createInteractionService>;
  let workspace: string;
  let task_id: string;
  let observed: Observed;
  const call = async (name: string, args: Record<string, unknown> = {}) => (await service.call(workspace, name, args)).structuredContent as Record<string, any>;
  /** The text docs_guidance serves for the unit's destination, from the task's pinned snapshot. A drop or a keep has none here: agent-config's instruments test owns a drop, and the skill keeps a keep. */
  async function servedFor(unit: ManifestUnit): Promise<string | undefined> {
    const { destination } = unit;
    return "topic" in destination ? (await call("docs_guidance", { task_id, topic: destination.topic })).guidance : undefined;
  }
  beforeAll(async () => {
    service = createInteractionService({ judgmentEngine: null, managed: true, env: { CODECAINE_DOCS_BUILD: "test" } });
    workspace = await workspaceWith(["alpha"]);
    const { projects } = await call("docs_capabilities");
    ({ task_id } = await call("docs_begin"));
    // A sequence write in a fresh task that has not read sequence-writing records the sequence refusal.
    const fresh = await call("docs_begin");
    const read = await call("docs_read", { project: projects[0].id, path: "page" });
    const sequence = await call("docs_sequence_set_program", { task_id: fresh.task_id, project: projects[0].id, path: "page", blockId: "body", expected_hash: read.hash, expected_component_hash: "none", params: { program: "" } });
    observed = { tools: new Set(service.listTools().map(tool => tool.name)), refusals: [sequence.detail] };
  });
  afterAll(async () => { setServedTextHook(); await Bun.sleep(30); service.close(); await rm(workspace, { recursive: true, force: true }); });

  test("each unit's served topic keeps its anchors and its recorded behavior, with no network call", async () => {
    const findings: string[] = [];
    for (const unit of manifest) {
      const served = await servedFor(unit);
      if (served !== undefined) findings.push(...contractFindings(unit, served, observed));
    }
    expect(findings).toEqual([]);
  });

  test("stripping one unit from the served topic fails that unit's contract, and the manifest stays unchanged", async () => {
    const before = JSON.stringify(manifest);
    const survivors: string[] = [];
    try {
      for (const unit of manifest.filter(unit => "topic" in unit.destination)) {
        setServedTextHook(strip(unit));
        if (contractFindings(unit, (await servedFor(unit))!, observed).length === 0) survivors.push(unit.id);
      }
    } finally { setServedTextHook(); }
    expect(survivors).toEqual([]);
    expect(JSON.stringify(manifest)).toBe(before);
    expect(JSON.stringify(await guidanceManifest())).toBe(before);
  });

  test("every manifest unit dropped to lint names real rules registered in CORE_RULE_REGISTRY", () => {
    const knownRules = new Set(CORE_RULE_REGISTRY.map((r) => r.id));
    const lintDrops = manifest.filter((u) => "drop" in u.destination && u.destination.drop === "lint");
    expect(lintDrops.length).toBeGreaterThan(0);
    for (const unit of lintDrops) {
      const dest = unit.destination as { drop: "lint"; lintRules: readonly string[] };
      expect(dest.lintRules.length).toBeGreaterThan(0);
      for (const ruleId of dest.lintRules) {
        expect(knownRules.has(ruleId)).toBe(true);
      }
    }
  });
});
