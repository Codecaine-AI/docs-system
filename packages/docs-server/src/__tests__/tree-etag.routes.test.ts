import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { loadDocsRootExcludePolicy, setDocsRootExclude } from "@codecaine-ai/docs-index/paths";
import { createDocsStore } from "../store";
import { createDocsRoutes } from "../routes";

const DOC = {
  schemaVersion: 1,
  id: "sample",
  title: "Sample",
  root: "root",
  blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
};

describe("GET /api/tree ETag", () => {
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-tree-etag-"));
    await mkdir(join(docsRoot, "guide"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "doc.json"), JSON.stringify(DOC), "utf8");
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  function getTree(ifNoneMatch?: string): Promise<Response> {
    return app.handle(
      new Request("http://localhost/api/tree", {
        headers: ifNoneMatch === undefined ? {} : { "if-none-match": ifNoneMatch },
      }),
    );
  }

  async function currentEtag(): Promise<string> {
    const res = await getTree();
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    return etag as string;
  }

  test("200 carries a quoted strong ETag and no-cache", async () => {
    const res = await getTree();
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toMatch(/^"[0-9a-f]{64}"$/);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const body = (await res.json()) as { tree: Array<{ path: string }> };
    expect(body.tree[0]?.path).toBe("guide");
  });

  test.each([
    ["same tag in If-None-Match gives 304 with empty body and the same ETag", async () => {
      const etag = await currentEtag();
      const res = await getTree(etag);
      expect(res.status).toBe(304);
      expect(await res.text()).toBe("");
      expect(res.headers.get("etag")).toBe(etag);
    }],
    ["weak form W/\"tag\" gives 304", async () => {
      const etag = await currentEtag();
      expect((await getTree(`W/${etag}`)).status).toBe(304);
    }],
    ["* gives 304", async () => {
      expect((await getTree("*")).status).toBe(304);
    }],
    ["a list containing the tag gives 304", async () => {
      const etag = await currentEtag();
      expect((await getTree(`"x", ${etag}`)).status).toBe(304);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  test("a different tag gives 200 with the tree and the ETag", async () => {
    const etag = await currentEtag();
    const res = await getTree('"other"');
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe(etag);
    expect(((await res.json()) as { tree: unknown[] }).tree.length).toBeGreaterThan(0);
  });

  test("adding a doc.json changes the ETag", async () => {
    const before = await currentEtag();
    await mkdir(join(docsRoot, "second"), { recursive: true });
    await writeFile(join(docsRoot, "second", "doc.json"), JSON.stringify({ ...DOC, id: "second" }), "utf8");
    const res = await getTree(before);
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).not.toBe(before);
  });

  test("GET /api/tree?root=&docsOnly=1 returns scoped bundle tree with ETag/304 and rejects invalid root", async () => {
    await mkdir(join(docsRoot, "areas/making/docs/manual"), { recursive: true });
    await writeFile(join(docsRoot, "areas/making/docs/manual/doc.json"), JSON.stringify({ ...DOC, id: "manual" }), "utf8");
    await writeFile(join(docsRoot, "areas/making/loose.md"), "# loose\n", "utf8");
    await mkdir(join(docsRoot, "areas/making/empty"), { recursive: true });

    const scopedRes = await app.handle(new Request("http://localhost/api/tree?root=areas/making&docsOnly=1"));
    expect(scopedRes.status).toBe(200);
    const scopedEtag = scopedRes.headers.get("etag") ?? "";
    expect(scopedEtag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(scopedRes.headers.get("cache-control")).toBe("no-cache");
    const scopedBody = (await scopedRes.json()) as { tree: Array<{ path: string; children?: Array<{ path: string; children?: Array<{ path: string; kind: string }> }> }> };
    expect(scopedBody.tree).toEqual([
      {
        name: "making",
        path: "areas/making",
        kind: "dir",
        children: [
          {
            name: "docs",
            path: "areas/making/docs",
            kind: "dir",
            children: [{ name: "manual", path: "areas/making/docs/manual", kind: "bundle", docId: "manual" }],
          },
        ],
      },
    ]);

    const reval = await app.handle(
      new Request("http://localhost/api/tree?root=areas/making&docsOnly=1", { headers: { "if-none-match": scopedEtag } }),
    );
    expect(reval.status).toBe(304);
    expect(reval.headers.get("etag")).toBe(scopedEtag);

    const fullEtag = await currentEtag();
    expect(fullEtag).not.toBe(scopedEtag);

    const missing = await app.handle(new Request("http://localhost/api/tree?root=areas/nonexistent&docsOnly=1"));
    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ tree: [] });

    expect((await app.handle(new Request("http://localhost/api/tree?root=../outside"))).status).toBe(400);
    expect((await app.handle(new Request("http://localhost/api/tree?root=a//b"))).status).toBe(400);
    expect((await app.handle(new Request("http://localhost/api/tree?root=a\\b"))).status).toBe(400);
  });

  test("GET /api/tree?root=invalid serves a real folder named 'invalid' (never collides with validation sentinel)", async () => {
    await mkdir(join(docsRoot, "invalid"), { recursive: true });
    await writeFile(join(docsRoot, "invalid/doc.json"), JSON.stringify({ ...DOC, id: "invalid-doc" }), "utf8");

    const res = await app.handle(new Request("http://localhost/api/tree?root=invalid&docsOnly=1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tree: [{ name: "invalid", path: "invalid", kind: "bundle", docId: "invalid-doc" }],
    });
  });

  test("GET /api/tree?root=<excluded> returns 200 { tree: [] } on a cold cache matching warm exclusion parity", async () => {
    const excludedRoot = await mkdtemp(join(tmpdir(), "docs-server-tree-excluded-"));
    try {
      await writeFile(
        join(excludedRoot, "codecaine.docs.json"),
        JSON.stringify({ name: "kb", docsRoot: ".", exclude: ["frozen/**"] }),
        "utf8",
      );
      await mkdir(join(excludedRoot, "frozen/secret"), { recursive: true });
      await writeFile(join(excludedRoot, "frozen/secret/doc.json"), JSON.stringify({ ...DOC, id: "secret" }), "utf8");
      await mkdir(join(excludedRoot, "open"), { recursive: true });
      await writeFile(join(excludedRoot, "open/doc.json"), JSON.stringify({ ...DOC, id: "open" }), "utf8");

      // Test on-disk codecaine.docs.json exclude policy on a fresh store (cold cache).
      loadDocsRootExcludePolicy(excludedRoot);
      const coldApp = createDocsRoutes(createDocsStore(excludedRoot));

      const coldRes = await coldApp.handle(new Request("http://localhost/api/tree?root=frozen&docsOnly=1"));
      expect(coldRes.status).toBe(200);
      expect(await coldRes.json()).toEqual({ tree: [] });

      const coldChild = await coldApp.handle(new Request("http://localhost/api/tree?root=frozen/secret&docsOnly=1"));
      expect(coldChild.status).toBe(200);
      expect(await coldChild.json()).toEqual({ tree: [] });

      // Also verify with registered exclude policy.
      setDocsRootExclude(excludedRoot, ["frozen/**"]);
      const regRes = await coldApp.handle(new Request("http://localhost/api/tree?root=frozen&docsOnly=1"));
      expect(regRes.status).toBe(200);
      expect(await regRes.json()).toEqual({ tree: [] });

      // Warm full tree matches cold parity: excluded folder is omitted while open remains.
      const fullRes = await coldApp.handle(new Request("http://localhost/api/tree"));
      expect(fullRes.status).toBe(200);
      const fullBody = (await fullRes.json()) as { tree: Array<{ path: string }> };
      expect(fullBody.tree.some((n) => n.path === "frozen")).toBe(false);
      expect(fullBody.tree.some((n) => n.path === "open")).toBe(true);
    } finally {
      setDocsRootExclude(excludedRoot, []);
      await rm(excludedRoot, { recursive: true, force: true });
    }
  });
});
