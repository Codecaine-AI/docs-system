import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexConfig, doctorClients, installClients, restoreInstallation } from "./install";

const dirs: string[] = [];
async function fixture() {
  const homeDir = await mkdtemp(join(tmpdir(), "docs-install-test-"));
  dirs.push(homeDir);
  return { homeDir, packageRoot: "/checkout with spaces/docs-mcp", bunPath: "/bin/bun" };
}
/** A skill copy in the shape an earlier install wrote: SKILL.md with its name, generated references and snapshot.json. */
async function installedSkillCopy(dir: string, name: string, files: Record<string, string> = {}) {
  const all: Record<string, string> = {
    "SKILL.md": `---\nname: ${name}\ndescription: Old.\n---\n# Old\n`,
    "snapshot.json": JSON.stringify({ schemaVersion: 1, snapshotId: `sha256:${"a".repeat(64)}`, sources: [] }),
    "references/standards.md": "Old standards\n",
    ...files,
  };
  for (const [relative, content] of Object.entries(all)) {
    await mkdir(join(dir, relative, ".."), { recursive: true });
    await writeFile(join(dir, relative), content);
  }
  return all;
}
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

describe("client installation", () => {
  test("preview creates no user files and includes all three clients", async () => {
    const options = await fixture();
    const result = await installClients(options);
    expect(result.mode).toBe("preview");
    expect(result.clients).toEqual(["codex", "claude", "pi"]);
    expect(result.changes.every((change) => change.action === "create" && !change.written)).toBe(true);
    expect(await readdir(options.homeDir)).toEqual([]);
    expect(result.command.args).toEqual(["/checkout with spaces/docs-mcp/src/cli.ts", "mcp"]);
  });
  test("preserves user settings, creates backups, and reinstalls without changes", async () => {
    const options = await fixture();
    await mkdir(join(options.homeDir, ".codex"));
    const originalToml = '# keep my comment\nmodel = "my-model"\n[mcp_servers.other]\ncommand = "other"\n';
    const originalClaude = JSON.stringify({ theme: "dark", mcpServers: { other: { type: "stdio", command: "other" } }, projects: { "/work": { trusted: true } } });
    await writeFile(join(options.homeDir, ".codex/config.toml"), originalToml);
    await writeFile(join(options.homeDir, ".claude.json"), originalClaude);
    const result = await installClients({ ...options, write: true });
    const codex = await readFile(join(options.homeDir, ".codex/config.toml"), "utf8");
    expect(codex.startsWith(originalToml)).toBe(true);
    expect((Bun.TOML.parse(codex) as Record<string, unknown>).mcp_servers).toMatchObject({ other: { command: "other" }, "docs-system": { command: "/bin/bun" } });
    const claude = JSON.parse(await readFile(join(options.homeDir, ".claude.json"), "utf8"));
    expect(claude).toMatchObject({ theme: "dark", mcpServers: { other: { command: "other" }, "docs-system": { type: "stdio", command: "/bin/bun" } } });
    expect(claude.mcpServers["docs-system"].args).not.toContain("--workspace");
    for (const change of result.changes.filter((entry) => entry.backup)) {
      expect(await readFile(change.backup!, "utf8")).toBe(change.path.endsWith("toml") ? originalToml : originalClaude);
    }
    const repeat = await installClients({ ...options, write: true });
    expect(repeat.changes.every((change) => change.action === "unchanged" && !change.written)).toBe(true);
    expect((await doctorClients(options)).ok).toBe(true);
    const pi = await readFile(join(options.homeDir, ".pi/agent/extensions/docs-system.ts"), "utf8");
    expect(pi).toContain("createPiExtension");
  });
  test("invalid existing config aborts before any install writes", async () => {
    const options = await fixture();
    await writeFile(join(options.homeDir, ".claude.json"), "broken JSON");
    await expect(installClients({ ...options, write: true })).rejects.toThrow();
    expect(await readdir(options.homeDir)).toEqual([".claude.json"]);
  });
  test("individual clients install only their bindings; doctor reports drift", async () => {
    const options = await fixture();
    await installClients({ ...options, clients: ["pi"], write: true });
    expect(await readdir(options.homeDir)).toEqual([".pi"]);
    await writeFile(join(options.homeDir, ".pi/agent/extensions/docs-system.ts"), "// Edited by hand.\n");
    const result = await doctorClients({ ...options, clients: ["pi"] });
    expect(result.ok).toBe(false);
    expect(result.checks.filter((check) => check.status === "outdated")).toHaveLength(1);
  });
  test("does not overwrite unmanaged or customized Codex server entries", () => {
    expect(() => codexConfig('[mcp_servers.docs-system]\ncommand = "custom"\n', "bun", [])).toThrow("unmanaged");
    const managed = codexConfig("", "bun", []).replace("tool_timeout_sec = 120", 'tool_timeout_sec = 120\nenabled = false');
    expect(() => codexConfig(managed, "bun", [])).toThrow("custom fields");
  });
  test("removes what an earlier install created under the legacy name, and restore brings it back", async () => {
    const options = await fixture();
    const home = options.homeDir;
    const legacyToml = '[mcp_servers.other]\ncommand = "other"\n\n# BEGIN CODECAINE DOCS MCP (managed by docs-mcp install)\n[mcp_servers.codecaine-docs]\ncommand = "/bin/bun"\nargs = ["/old checkout/docs-mcp/src/cli.ts", "mcp"]\n# END CODECAINE DOCS MCP\n';
    const legacyPi = "// Managed by Codecaine Docs. Re-run install to update this checkout path.\nexport default {};\n";
    await mkdir(join(home, ".codex"));
    await writeFile(join(home, ".codex/config.toml"), legacyToml);
    await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { other: { command: "other" }, "codecaine-docs": { type: "stdio", command: "/bin/bun", args: ["/old checkout/docs-mcp/src/cli.ts", "mcp"] } } }));
    await mkdir(join(home, ".pi/agent/extensions"), { recursive: true });
    await writeFile(join(home, ".pi/agent/extensions/codecaine-docs.ts"), legacyPi);
    const report = await installClients({ ...options, write: true });
    const codex = await readFile(join(home, ".codex/config.toml"), "utf8");
    expect(codex).not.toContain("CODECAINE DOCS");
    expect(Object.keys((Bun.TOML.parse(codex) as { mcp_servers: object }).mcp_servers)).toEqual(["other", "docs-system"]);
    expect(Object.keys(JSON.parse(await readFile(join(home, ".claude.json"), "utf8")).mcpServers)).toEqual(["other", "docs-system"]);
    // Backups of removed files stay beside them, as for every other change.
    expect(await readdir(join(home, ".pi/agent/extensions"))).not.toContain("codecaine-docs.ts");
    expect((await doctorClients(options)).ok).toBe(true);
    await restoreInstallation(report, { write: true });
    expect(await readFile(join(home, ".codex/config.toml"), "utf8")).toBe(legacyToml);
    expect(await readFile(join(home, ".pi/agent/extensions/codecaine-docs.ts"), "utf8")).toBe(legacyPi);
  });
  test("retires the skill copies earlier installs wrote, doctor reports them until then, and restore brings them back", async () => {
    const options = await fixture();
    const home = options.homeDir;
    await installClients({ ...options, write: true });
    const agents = join(home, ".agents/skills/docs-system");
    const claude = join(home, ".claude/skills/codecaine-docs");
    // An older backup and two files a user added stay. Only the files the old generator wrote are leftovers.
    const kept = ["SKILL.md.codecaine-backup-1-old", "notes.md", "references/extra.txt"];
    const agentsFiles = await installedSkillCopy(agents, "docs-system", { "SKILL.md.codecaine-backup-1-old": "Older backup\n", "notes.md": "Mine\n", "references/extra.txt": "Also mine\n" });
    const claudeFiles = await installedSkillCopy(claude, "codecaine-docs", { "references/components/canvas.md": "Old canvas\n" });
    const doctor = await doctorClients(options);
    expect(doctor.ok).toBe(false);
    expect(doctor.checks.filter((check) => check.status === "leftover").map((check) => check.path).sort()).toEqual([
      ...Object.keys(claudeFiles).map((file) => join(claude, file)),
      ...Object.keys(agentsFiles).filter((file) => !kept.includes(file)).map((file) => join(agents, file)),
    ].sort());
    const report = await installClients({ ...options, write: true });
    const removed = report.changes.filter((change) => change.action === "remove");
    expect(removed.every((change) => change.kind === "skill" && change.written)).toBe(true);
    for (const change of removed) expect(await readFile(change.backup!, "utf8")).toBe((change.path.startsWith(agents) ? agentsFiles : claudeFiles)[change.path.slice(change.path.startsWith(agents) ? agents.length + 1 : claude.length + 1)]!);
    expect(await readdir(agents)).not.toContain("SKILL.md");
    for (const file of kept) expect(await readFile(join(agents, file), "utf8")).toBe(agentsFiles[file]!);
    expect(await readdir(join(claude, "references/components"))).not.toContain("canvas.md");
    expect((await doctorClients(options)).ok).toBe(true);
    await restoreInstallation(report, { write: true });
    for (const [file, content] of Object.entries(agentsFiles)) expect(await readFile(join(agents, file), "utf8")).toBe(content);
    for (const [file, content] of Object.entries(claudeFiles)) expect(await readFile(join(claude, file), "utf8")).toBe(content);
  });
  test("retires only the component files of registered components, and a user's component file stays", async () => {
    const options = await fixture();
    const copy = join(options.homeDir, ".agents/skills/docs-system");
    await installedSkillCopy(copy, "docs-system", { "references/components/canvas.md": "Old canvas\n", "references/components/custom.md": "My notes\n" });
    const leftover = (await doctorClients({ ...options, clients: ["pi"] })).checks.filter((check) => check.status === "leftover").map((check) => check.path);
    expect(leftover).toContain(join(copy, "references/components/canvas.md"));
    expect(leftover).not.toContain(join(copy, "references/components/custom.md"));
    await installClients({ ...options, clients: ["pi"], write: true });
    expect(await readdir(join(copy, "references/components"))).not.toContain("canvas.md");
    expect(await readFile(join(copy, "references/components/custom.md"), "utf8")).toBe("My notes\n");
  });
  test("removes SKILL.md and snapshot.json last, so a retry after a failed removal finishes the copy", async () => {
    const options = await fixture();
    const copy = join(options.homeDir, ".agents/skills/docs-system");
    await installedSkillCopy(copy, "docs-system", { "references/components/canvas.md": "Old canvas\n" });
    // A read-only components folder makes the backup of canvas.md fail partway through the removals.
    await chmod(join(copy, "references/components"), 0o555);
    try {
      await expect(installClients({ ...options, clients: ["pi"], write: true })).rejects.toThrow();
    } finally { await chmod(join(copy, "references/components"), 0o755); }
    expect((await readdir(copy)).filter((file) => !file.includes(".codecaine-backup-")).sort()).toEqual(["SKILL.md", "references", "snapshot.json"]);
    await installClients({ ...options, clients: ["pi"], write: true });
    expect((await readdir(copy)).filter((file) => !file.includes(".codecaine-backup-"))).toEqual(["references"]);
    expect(await readdir(join(copy, "references/components"))).not.toContain("canvas.md");
    expect((await doctorClients({ ...options, clients: ["pi"] })).ok).toBe(true);
  });
  test("never retires a file through a symlinked references folder of an owned copy", async () => {
    const options = await fixture();
    const home = options.homeDir;
    const copy = join(home, ".agents/skills/docs-system");
    await installedSkillCopy(copy, "docs-system");
    await rm(join(copy, "references"), { recursive: true });
    const outside = join(home, "outside");
    const targetFiles = { "standards.md": "Outside standards\n", "components.md": "Outside catalog\n", "components/canvas.md": "Outside canvas\n" };
    for (const [file, content] of Object.entries(targetFiles)) {
      await mkdir(join(outside, file, ".."), { recursive: true });
      await writeFile(join(outside, file), content);
    }
    await symlink(outside, join(copy, "references"));
    const report = await installClients({ ...options, clients: ["pi"], write: true });
    expect(report.changes.filter((change) => change.kind === "skill").map((change) => change.path).sort()).toEqual([join(copy, "SKILL.md"), join(copy, "snapshot.json")]);
    for (const [file, content] of Object.entries(targetFiles)) expect(await readFile(join(outside, file), "utf8")).toBe(content);
    expect((await readdir(outside)).sort()).toEqual(["components", "components.md", "standards.md"]);
    expect(await readdir(join(outside, "components"))).toEqual(["canvas.md"]);
  });
  test("leaves a skills root alone when it is a symlink that another tool manages", async () => {
    const options = await fixture();
    const home = options.homeDir;
    // A config sync links ~/.claude/skills into its own folder, so backups there would not survive the next sync.
    const synced = join(home, "sync/claude/skills");
    const files = await installedSkillCopy(join(synced, "docs-system"), "docs-system");
    await mkdir(join(home, ".claude"), { recursive: true });
    await symlink(synced, join(home, ".claude/skills"));
    expect((await doctorClients({ ...options, clients: ["claude"] })).checks.filter((check) => check.kind === "skill")).toEqual([]);
    const report = await installClients({ ...options, clients: ["claude"], write: true });
    expect(report.changes.filter((change) => change.kind === "skill")).toEqual([]);
    for (const [file, content] of Object.entries(files)) expect(await readFile(join(synced, "docs-system", file), "utf8")).toBe(content);
    expect((await doctorClients({ ...options, clients: ["claude"] })).ok).toBe(true);
  });
  test("leaves a skill folder alone when nothing proves an earlier install wrote it", async () => {
    const options = await fixture();
    const home = options.homeDir;
    // No snapshot.json, another name in SKILL.md, and a symlink to a folder in the installed shape.
    const noSnapshot = join(home, ".agents/skills/docs-system");
    await installedSkillCopy(noSnapshot, "docs-system");
    await rm(join(noSnapshot, "snapshot.json"));
    const otherName = join(home, ".claude/skills/docs-system");
    await installedSkillCopy(otherName, "my-docs");
    const elsewhere = join(home, "elsewhere/codecaine-docs");
    await installedSkillCopy(elsewhere, "codecaine-docs");
    await symlink(elsewhere, join(home, ".agents/skills/codecaine-docs"));
    const report = await installClients({ ...options, write: true });
    expect(report.changes.filter((change) => change.kind === "skill")).toEqual([]);
    expect((await readdir(noSnapshot)).sort()).toEqual(["SKILL.md", "references"]);
    expect((await readdir(otherName)).sort()).toEqual(["SKILL.md", "references", "snapshot.json"]);
    expect((await readdir(elsewhere)).sort()).toEqual(["SKILL.md", "references", "snapshot.json"]);
    expect((await doctorClients(options)).ok).toBe(true);
  });
  test("refuses to drop a customized legacy Codex block", () => {
    const legacy = '# BEGIN CODECAINE DOCS MCP (managed by docs-mcp install)\n[mcp_servers.codecaine-docs]\ncommand = "bun"\nargs = []\nenabled = false\n# END CODECAINE DOCS MCP\n';
    expect(() => codexConfig(legacy, "bun", [])).toThrow("custom fields");
  });
  test("carries the legacy Claude entry's options into the renamed entry", async () => {
    const options = await fixture();
    const env = { CODECAINE_DOCS_STATE_DIR: "/state" };
    await writeFile(join(options.homeDir, ".claude.json"), JSON.stringify({ mcpServers: { "codecaine-docs": { type: "stdio", command: "/bin/bun", args: ["/old checkout/docs-mcp/src/cli.ts", "mcp"], env } } }));
    await installClients({ ...options, clients: ["claude"], write: true });
    const servers = JSON.parse(await readFile(join(options.homeDir, ".claude.json"), "utf8")).mcpServers;
    expect(Object.keys(servers)).toEqual(["docs-system"]);
    expect(servers["docs-system"].env).toEqual(env);
  });
  test("leaves unmanaged entries under the legacy name in place", async () => {
    const options = await fixture();
    const home = options.homeDir;
    const userToml = '[mcp_servers.codecaine-docs]\ncommand = "custom"\n';
    const userClaude = { command: "custom", args: ["serve"] };
    await mkdir(join(home, ".codex"));
    await writeFile(join(home, ".codex/config.toml"), userToml);
    await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { "codecaine-docs": userClaude } }));
    await mkdir(join(home, ".pi/agent/extensions"), { recursive: true });
    await writeFile(join(home, ".pi/agent/extensions/codecaine-docs.ts"), "export default {};\n");
    await installClients({ ...options, write: true });
    expect(await readFile(join(home, ".codex/config.toml"), "utf8")).toStartWith(userToml);
    expect(JSON.parse(await readFile(join(home, ".claude.json"), "utf8")).mcpServers["codecaine-docs"]).toEqual(userClaude);
    expect((await readdir(join(home, ".pi/agent/extensions"))).sort()).toEqual(["codecaine-docs.ts", "docs-system.ts"]);
  });
  test("restore previews, restores exact old configuration, and refuses later edits", async () => {
    const options = await fixture();
    const original = '{"theme":"dark"}\n';
    await writeFile(join(options.homeDir, ".claude.json"), original);
    const report = await installClients({ ...options, clients: ["claude"], write: true });
    const preview = await restoreInstallation(report);
    expect(preview.changes.every((item) => !item.written)).toBe(true);
    await writeFile(join(options.homeDir, ".claude.json"), "changed by user");
    await expect(restoreInstallation(report, { write: true })).rejects.toThrow("installed file changed");
    const current = report.changes.find((item) => item.path.endsWith(".claude.json"))!;
    const generated = JSON.stringify({ theme: "dark", mcpServers: { "docs-system": { type: "stdio", command: "/bin/bun", args: ["/checkout with spaces/docs-mcp/src/cli.ts", "mcp"] } } }, null, 2) + "\n";
    await writeFile(current.path, generated);
    await restoreInstallation(report, { write: true });
    expect(await readFile(current.path, "utf8")).toBe(original);
  });
});

test("rolls back a failed background service registration", () => {
  const script = join(import.meta.dir, "../scripts/test_install_background.py");
  const check = Bun.spawnSync(["python3", "-B", script], { stdout: "pipe", stderr: "pipe" });
  expect(check.exitCode, check.stderr.toString()).toBe(0);
});
