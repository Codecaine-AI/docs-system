import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createDocsStore } from "../store";
import { createDocsRoutes } from "../routes";
import { GLOBAL_THEME_ID, themesRootFor } from "../themes";

/**
 * Theme-folder routes (docs/20-implementation/40-theming): the repo's
 * themes/ directory lives SIBLING to the docs root; ids are strict slugs;
 * content is opaque JSON (the workbench loader owns shape validation).
 */

describe("theme folder routes", () => {
  let repoRoot: string;
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), "docs-server-themes-"));
    docsRoot = join(repoRoot, "docs");
    await mkdir(docsRoot, { recursive: true });
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    await rm(repoRoot, { recursive: true, force: true });
  });

  test("GET /api/themes returns an empty catalogue when themes/ does not exist", async () => {
    const response = await app.handle(new Request("http://localhost/api/themes"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ themes: [] });
  });

  test("an explicit themesRoot controls theme lists, reads, and writes", async () => {
    const explicitRoot = join(repoRoot, "shared-themes");
    const siblingRoot = themesRootFor(docsRoot);
    await mkdir(join(explicitRoot, "shared", "components"), { recursive: true });
    await writeFile(
      join(explicitRoot, "shared", "theme.json"),
      JSON.stringify({ name: "Shared" }),
    );
    await mkdir(join(siblingRoot, "sibling"), { recursive: true });
    await writeFile(
      join(siblingRoot, "sibling", "theme.json"),
      JSON.stringify({ name: "Sibling" }),
    );

    const explicitApp = createDocsRoutes(createDocsStore(docsRoot), {
      themesRoot: explicitRoot,
    });
    const list = await explicitApp.handle(new Request("http://localhost/api/themes"));
    expect(await list.json()).toEqual({ themes: [{ id: "shared", name: "Shared" }] });

    const read = await explicitApp.handle(new Request("http://localhost/api/themes/shared"));
    expect(read.status).toBe(200);

    const created = await explicitApp.handle(
      new Request("http://localhost/api/themes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "written", manifest: { name: "Written" } }),
      }),
    );
    expect(created.status).toBe(201);
    expect(existsSync(join(explicitRoot, "written", "theme.json"))).toBe(true);
    expect(existsSync(join(siblingRoot, "written", "theme.json"))).toBe(false);
  });

  test.each([
    ["without themesRoot, POST uses the sibling folder and then lists and reads back", async () => {
      const payload = {
        id: "my-theme",
        manifest: { name: "My Theme", base: "default", dark: true },
        components: { "inline-code": { fg: { light: "#aa0000", dark: "#ff8888" }, bg: "#eeeeee" } },
      };
      const created = await app.handle(
        new Request("http://localhost/api/themes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      expect(created.status).toBe(201);
      const createdBody = (await created.json()) as { theme: typeof payload };
      expect(createdBody.theme.manifest).toEqual(payload.manifest);
      expect(createdBody.theme.components).toEqual(payload.components);

      // The folder shape on disk: theme.json + components/<file>.json.
      const manifestOnDisk = JSON.parse(
        await readFile(join(themesRootFor(docsRoot), "my-theme", "theme.json"), "utf8"),
      );
      expect(manifestOnDisk).toEqual(payload.manifest);
      const tokensOnDisk = JSON.parse(
        await readFile(
          join(themesRootFor(docsRoot), "my-theme", "components", "inline-code.json"),
          "utf8",
        ),
      );
      expect(tokensOnDisk).toEqual(payload.components["inline-code"]);

      const list = await app.handle(new Request("http://localhost/api/themes"));
      expect(await list.json()).toEqual({ themes: [{ id: "my-theme", name: "My Theme" }] });

      const read = await app.handle(new Request("http://localhost/api/themes/my-theme"));
      expect(read.status).toBe(200);
      const readBody = (await read.json()) as { theme: typeof payload };
      expect(readBody.theme).toEqual(payload);
    }],
    ["hand-authored theme folders are readable without a POST", async () => {
      const dir = join(themesRootFor(docsRoot), "hand-made", "components");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "..", "theme.json"), JSON.stringify({ name: "Hand Made" }));
      await writeFile(join(dir, "callout.json"), JSON.stringify({ fill: "#123456" }));

      const read = await app.handle(new Request("http://localhost/api/themes/hand-made"));
      const body = (await read.json()) as {
        theme: { manifest: Record<string, unknown>; components: Record<string, unknown> };
      };
      expect(body.theme.manifest).toEqual({ name: "Hand Made" });
      expect(body.theme.components).toEqual({ callout: { fill: "#123456" } });
    }],
    ["railDefaults round-trip: the style rail's repo-side settings file", async () => {
      // The style rail persists its knobs as manifest.railDefaults — that
      // block IS the repo settings file every consumer reads as its baseline
      // (a --theme-locked serve, a static export, a fresh browser). The
      // server keeps it opaque, so the round-trip must be byte-for-byte.
      const railDefaults = {
        accent: "purple",
        typography: { fontSize: 16 },
        layout: { contentWidth: 88, wideWidth: 1040, contentMargin: 88 },
        annotate: {
          accent: "#7c3aed",
          add: "#15803d",
          del: "#b91c1c",
          washOpacity: 0.14,
          actionPaneWidth: 640,
        },
        blockLayout: { "state-shape": { width: "1120px" } },
      };
      const created = await app.handle(
        new Request("http://localhost/api/themes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "default",
            manifest: { name: "Default", dark: false, railDefaults },
            components: {
              paragraph: { fg: "#111111" },
              annotate: { surface: "#f5f3ff", border: "#c4b5fd" },
            },
          }),
        }),
      );
      expect(created.status).toBe(201);

      const onDisk = JSON.parse(
        await readFile(join(themesRootFor(docsRoot), "default", "theme.json"), "utf8"),
      ) as { railDefaults: unknown };
      expect(onDisk.railDefaults).toEqual(railDefaults);

      const read = await app.handle(new Request("http://localhost/api/themes/default"));
      const body = (await read.json()) as { theme: { manifest: { railDefaults: unknown } } };
      expect(body.theme.manifest.railDefaults).toEqual(railDefaults);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  test("invalid theme ids are rejected on write and unroutable on read", async () => {
    const bad = await app.handle(
      new Request("http://localhost/api/themes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "../escape", manifest: { name: "Nope" } }),
      }),
    );
    expect(bad.status).toBe(400);

    const traversal = await app.handle(
      new Request("http://localhost/api/themes/..%2Fescape"),
    );
    expect([400, 404]).toContain(traversal.status);
  });

  test("POST refuses a manifest or component that is not an object and keeps the stored theme", async () => {
    const post = (body: unknown) =>
      app.handle(
        new Request("http://localhost/api/themes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const stored = { id: "t", manifest: { name: "T" }, components: { callout: { fill: "#123456" } } };
    expect((await post(stored)).status).toBe(201);

    const statuses = [
      (await post({ id: "t", manifest: [] })).status,
      (await post({ id: "t", manifest: { name: "T" }, components: { callout: [] } })).status,
      (await post({ id: "t", manifest: { name: "T" }, components: [{}] })).status,
    ];

    const read = await app.handle(new Request("http://localhost/api/themes/t"));
    expect(await read.json()).toEqual({ theme: stored });
    expect(statuses).toEqual([400, 400, 400]);
  });

  test("GET of a theme with a file that cannot be parsed is a 500 that names the file", async () => {
    const dir = join(themesRootFor(docsRoot), "t");
    await mkdir(join(dir, "components"), { recursive: true });
    const read = () => app.handle(new Request("http://localhost/api/themes/t"));

    await writeFile(join(dir, "theme.json"), '{"name":"T",}');
    const brokenManifest = await read();
    await writeFile(join(dir, "theme.json"), '{"name":"T"}');
    await writeFile(join(dir, "components", "callout.json"), '{"fill":"#123456",}');
    const brokenComponent = await read();

    expect(brokenManifest.status).toBe(500);
    expect(await brokenManifest.json()).toEqual({ detail: 'Theme "t" has a file that cannot be read: theme.json.' });
    expect(brokenComponent.status).toBe(500);
    expect(await brokenComponent.json()).toEqual({ detail: 'Theme "t" has a file that cannot be read: components/callout.json.' });
  });

  test.each([
    ["no body", {}],
    ["a null body", { headers: { "content-type": "application/json" }, body: "null" }],
  ])("a theme write with %s is a 400", async (_title, init) => {
    const response = await app.handle(new Request("http://localhost/api/themes", { method: "POST", ...init }));
    expect(existsSync(themesRootFor(docsRoot))).toBe(false);
    expect(response.status).toBe(400);
  });

  test("GET of an unknown theme is a 404", async () => {
    const missing = await app.handle(new Request("http://localhost/api/themes/nope"));
    expect(missing.status).toBe(404);
  });

  test.each([
    ["a theme-locked serve still READS railDefaults but cannot write them", async () => {
      // The whole point of the lock: consumers inherit the repo baseline,
      // authors are the only ones who may move it.
      const dir = join(themesRootFor(docsRoot), "default");
      await mkdir(dir, { recursive: true });
      const railDefaults = {
        layout: { wideWidth: 1040, contentMargin: 88 },
        annotate: { actionPaneWidth: 640, washOpacity: 0.14 },
        blockLayout: { "state-shape": { width: "1120px" } },
      };
      await writeFile(join(dir, "theme.json"), JSON.stringify({ name: "Default", railDefaults }));

      const locked = createDocsRoutes(createDocsStore(docsRoot), { themeLocked: true });
      const read = await locked.handle(new Request("http://localhost/api/themes/default"));
      expect(read.status).toBe(200);
      const body = (await read.json()) as { theme: { manifest: { railDefaults: unknown } } };
      expect(body.theme.manifest.railDefaults).toEqual(railDefaults);

      const refused = await locked.handle(
        new Request("http://localhost/api/themes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "default",
            manifest: {
              name: "Default",
              railDefaults: {
                layout: { contentMargin: 8 },
                annotate: { actionPaneWidth: 380 },
                blockLayout: { "state-shape": { width: "centered" } },
              },
            },
          }),
        }),
      );
      expect(refused.status).toBe(403);
      // The file on disk is untouched — the refusal precedes the write.
      const stillOnDisk = JSON.parse(await readFile(join(dir, "theme.json"), "utf8")) as {
        railDefaults: unknown;
      };
      expect(stillOnDisk.railDefaults).toEqual(railDefaults);
    }],
    ["POST is refused with 403 on a theme-locked serve, before any write", async () => {
      const locked = createDocsRoutes(createDocsStore(docsRoot), { themeLocked: true });
      const refused = await locked.handle(
        new Request("http://localhost/api/themes", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: "my-theme", manifest: { name: "My Theme" } }),
        }),
      );
      expect(refused.status).toBe(403);
      const body = (await refused.json()) as { detail: string };
      expect(body.detail).toContain("locked");
      // The refusal precedes validation AND the write: a valid payload leaves
      // no theme folder behind, and theme reads stay open (locked viewers
      // still inherit the repo theme).
      expect(existsSync(join(themesRootFor(docsRoot), "my-theme"))).toBe(false);
      const list = await locked.handle(new Request("http://localhost/api/themes"));
      expect(list.status).toBe(200);
      expect(await list.json()).toEqual({ themes: [] });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("shared global theme (reserved id `global`)", () => {
  let tempRoot: string;
  let docsRoot: string;
  let globalRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;
  const post = (target: ReturnType<typeof createDocsRoutes>, body: unknown) =>
    target.handle(
      new Request("http://localhost/api/themes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), "docs-server-global-theme-"));
    docsRoot = join(tempRoot, "repo", "docs");
    globalRoot = join(tempRoot, "state", "themes");
    await mkdir(docsRoot, { recursive: true });
    app = createDocsRoutes(createDocsStore(docsRoot), { globalThemesRoot: globalRoot });
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  test("GET /api/themes lists global FIRST, then repo themes, even before global is seeded", async () => {
    await mkdir(join(themesRootFor(docsRoot), "alpha"), { recursive: true });
    await writeFile(join(themesRootFor(docsRoot), "alpha", "theme.json"), JSON.stringify({ name: "Alpha" }));
    const response = await app.handle(new Request("http://localhost/api/themes"));
    expect(await response.json()).toEqual({
      themes: [
        { id: GLOBAL_THEME_ID, name: "Global", global: true },
        { id: "alpha", name: "Alpha" },
      ],
    });
  });

  test("GET /api/themes/global is a 404 until the global folder has theme.json", async () => {
    const missing = await app.handle(new Request("http://localhost/api/themes/global"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ detail: 'No theme named "global".' });
  });

  test.each([
    ["POST id global writes the global root (not the repo) and reads back", async () => {
      const payload = {
        id: GLOBAL_THEME_ID,
        manifest: { name: "Global", dark: false, railDefaults: { typography: { fontSize: 18 } } },
        components: { paragraph: { fg: "#111111" } },
      };
      const created = await post(app, payload);
      expect(created.status).toBe(201);
      expect(((await created.json()) as { theme: unknown }).theme).toEqual(payload);
      expect(
        JSON.parse(await readFile(join(globalRoot, "global", "theme.json"), "utf8")),
      ).toEqual(payload.manifest);
      expect(
        JSON.parse(await readFile(join(globalRoot, "global", "components", "paragraph.json"), "utf8")),
      ).toEqual(payload.components.paragraph);
      expect(existsSync(join(themesRootFor(docsRoot), "global"))).toBe(false);

      const read = await app.handle(new Request("http://localhost/api/themes/global"));
      expect(read.status).toBe(200);
      expect(((await read.json()) as { theme: unknown }).theme).toEqual(payload);
    }],
    ["two projects sharing one global root see each other's global writes", async () => {
      const otherDocs = join(tempRoot, "other", "docs");
      await mkdir(otherDocs, { recursive: true });
      const other = createDocsRoutes(createDocsStore(otherDocs), { globalThemesRoot: globalRoot });
      expect((await post(app, { id: "global", manifest: { name: "Global", dark: true } })).status).toBe(201);
      const read = await other.handle(new Request("http://localhost/api/themes/global"));
      expect(((await read.json()) as { theme: { manifest: unknown } }).theme.manifest).toEqual({
        name: "Global",
        dark: true,
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  test("a repo themes/global folder never lists, reads, or shadows the global theme", async () => {
    const repoGlobal = join(themesRootFor(docsRoot), "global");
    await mkdir(repoGlobal, { recursive: true });
    await writeFile(join(repoGlobal, "theme.json"), JSON.stringify({ name: "Impostor" }));

    const list = await app.handle(new Request("http://localhost/api/themes"));
    expect(await list.json()).toEqual({ themes: [{ id: "global", name: "Global", global: true }] });
    expect((await app.handle(new Request("http://localhost/api/themes/global"))).status).toBe(404);

    // Without a global root the reserved id is simply unavailable.
    const repoOnly = createDocsRoutes(createDocsStore(docsRoot));
    expect(await (await repoOnly.handle(new Request("http://localhost/api/themes"))).json()).toEqual({
      themes: [],
    });
    expect((await repoOnly.handle(new Request("http://localhost/api/themes/global"))).status).toBe(404);
    const refused = await post(repoOnly, { id: "global", manifest: { name: "Nope" } });
    expect(refused.status).toBe(400);
    expect(JSON.parse(await readFile(join(repoGlobal, "theme.json"), "utf8"))).toEqual({ name: "Impostor" });
  });

  test("global writes validate like repo writes and respect the theme lock", async () => {
    expect((await post(app, { id: "global", manifest: null })).status).toBe(400);

    const locked = createDocsRoutes(createDocsStore(docsRoot), {
      themeLocked: true,
      globalThemesRoot: globalRoot,
    });
    const refused = await post(locked, { id: "global", manifest: { name: "Global" } });
    expect(refused.status).toBe(403);
    expect(existsSync(join(globalRoot, "global"))).toBe(false);
    // Reads stay open on a locked serve.
    const list = await locked.handle(new Request("http://localhost/api/themes"));
    expect(((await list.json()) as { themes: Array<{ id: string }> }).themes[0]!.id).toBe("global");
  });
});
