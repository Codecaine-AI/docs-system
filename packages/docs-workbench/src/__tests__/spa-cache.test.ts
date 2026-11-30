import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

test.each([
  { name: "sequence", install: "node_modules", checkout: "../sequence/packages/sequence", mode: "serve", subpath: "." },
  { name: "annotations", install: "packages/docs-workbench/web/node_modules", checkout: "external/annotations", mode: "static", subpath: "./react" },
])("rebuilds the $mode SPA when $name source changes", ({ name, install, checkout, mode, subpath }) => {
  const fixture = mkdtempSync(join(tmpdir(), "docs-spa-cache-"));
  try {
    const repo = join(fixture, "docs-system");
    const workbench = join(repo, "packages", "docs-workbench");
    const web = join(workbench, "web");
    const dist = join(web, mode === "static" ? "dist-static" : "dist");
    const bin = join(fixture, "bin");
    const scope = join(repo, install, "@codecaine-ai");
    const dependency = join(repo, checkout);
    const depSrc = join(dependency, "src");
    for (const directory of [dist, bin, scope, depSrc, join(workbench, "src")]) {
      mkdirSync(directory, { recursive: true });
    }

    const id = `@codecaine-ai/${name}`;
    const entry = join(depSrc, subpath === "." ? "index.ts" : "react/index.ts");
    const rootEntry = join(depSrc, "index.ts");
    const source = join(depSrc, "component.ts");
    writeFileSync(join(dependency, "package.json"), JSON.stringify({
      name: id,
      exports: { ".": "./src/index.ts", "./react": "./src/react/index.ts" },
    }));
    writeFileSync(rootEntry, 'export { value } from "./component.ts";\n');
    if (entry !== rootEntry) {
      mkdirSync(dirname(entry));
      writeFileSync(entry, 'export { value } from "../index.ts";\n');
    }
    writeFileSync(source, 'export const value = "before";\n');
    symlinkSync(dependency, join(scope, name), "dir");
    const importer = join(web, "index.ts");
    const specifier = subpath === "." ? id : `${id}${subpath.slice(1)}`;
    writeFileSync(importer, `import { value } from "${specifier}"; console.log(value);\n`);
    expect(createRequire(importer).resolve(specifier)).toBe(realpathSync(entry));

    const spa = join(workbench, "src", "spa.ts");
    copyFileSync(new URL("../spa.ts", import.meta.url), spa);
    const runner = join(repo, "run.ts");
    writeFileSync(runner, `import { ensureSpaBuilt } from "./packages/docs-workbench/src/spa.ts";
await ensureSpaBuilt({ mode: "${mode}" });
`);
    writeFileSync(join(bin, "bun"), `#!/bin/sh
[ "$*" = "x vite build" ] || exit 42
out=dist
[ "$DOCS_STATIC" != 1 ] || out=dist-static
printf 'rebuilt SPA' > "$out/index.html"
`, { mode: 0o755 });

    const output = join(dist, "index.html");
    writeFileSync(output, "cached SPA");
    for (const path of new Set([importer, spa, entry, rootEntry, source, join(dependency, "package.json")])) {
      utimesSync(path, 1000, 1000);
    }
    utimesSync(output, 2000, 2000);
    // A newer file outside the package's build inputs must preserve the cache.
    writeFileSync(join(dependency, "README.md"), "Unrelated package changes.\n");
    const ensureBuilt = () => {
      const result = Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", runner], {
        cwd: repo,
        env: { ...process.env, PATH: bin, DOCS_STATIC: "0" },
      });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return readFileSync(output, "utf8");
    };
    expect(ensureBuilt()).toBe("cached SPA");

    writeFileSync(source, 'export const value = "after";\n');
    utimesSync(source, 3000, 3000);
    expect(ensureBuilt()).toBe("rebuilt SPA");

    writeFileSync(output, "cached SPA");
    utimesSync(output, 4000, 4000);
    const manifest = join(dependency, "package.json");
    writeFileSync(manifest, JSON.stringify({ name: id, exports: { ".": "./src/component.ts", "./react": "./src/component.ts" } }));
    utimesSync(manifest, 5000, 5000);
    expect(ensureBuilt()).toBe("rebuilt SPA");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
