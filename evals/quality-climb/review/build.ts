import { createHash } from "node:crypto"
import { join, resolve } from "node:path"
import { rename } from "node:fs/promises"
import { build } from "vite"
import tailwindcss from "@tailwindcss/vite"
import { Effect } from "effect"
import { attempt, io, runScript, ScriptFailure } from "../../../scripts/lib/script-failure"
import sources from "../writing/sources.json"
import { HTML_FRAME_BRIDGE_HASH } from "../../../packages/docs-viewer/src/components/rich-text/html-frame"
import { catalog } from "./catalog"

const here = import.meta.dir
const program = Effect.gen(function* () {
  const [out, mode, extra] = Bun.argv.slice(2)
  if (!out?.endsWith(".html") || (mode && mode !== "--hub") || extra) {
    return yield* new ScriptFailure({ message: "Use bun evals/quality-climb/review/build.ts PATH.html [--hub]" })
  }
  const output = resolve(out)
  const data = yield* attempt(() => JSON.stringify(catalog()).replaceAll("<", "\\u003c"))
  // The audit links to reader questions only. Never bundle grading keys or writer inputs.
  const questions = Object.fromEntries(sources.map(s => [s.id, s.question]))
  const result = yield* io(() => build({
    resolve: { alias: { "@sinclair/typebox/compiler": join(here, "static-checks.ts") } },
    configFile: false, root: here, cacheDir: join(here, "..", "..", "..", "node_modules", ".vite-review"), publicDir: false, envFile: false,
    plugins: [tailwindcss()], logLevel: "error",
    define: { __WRITER_QUESTIONS__: JSON.stringify(questions), __DOCS_STATIC__: "true", __CANVAS_STUDIO_URL__: '""', __SEQUENCE_STUDIO_URL__: '""' },
    build: {
      target: "es2022", write: false, cssCodeSplit: false, modulePreload: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      rollupOptions: {
        onwarn(w, warn) { if (!["MODULE_LEVEL_DIRECTIVE", "SOURCEMAP_ERROR"].includes(w.code ?? "")) warn(w) },
        input: join(here, "main.ts"), output: { format: "iife", inlineDynamicImports: true },
      },
    },
  }))
  if (Array.isArray(result) || !("output" in result)) return yield* new ScriptFailure({ message: "Expected one bundle" })
  const chunks = result.output.filter(file => file.type === "chunk")
  const styles = result.output.filter(file => file.type === "asset" && file.fileName.endsWith(".css"))
  if (chunks.length !== 1 || !styles.length || result.output.length !== 1 + styles.length) {
    return yield* new ScriptFailure({ message: "Expected inline assets" })
  }
  const js = chunks[0].code.replace(/<\/script/gi, "<\\/script")
  const css = styles.map(file => file.type === "asset" ? file.source : "").join("\n").replace(/<\/style/gi, "<\\/style")
  const hash = createHash("sha256").update(js).digest("base64")
  const html = `<!doctype html>
<html lang="en" data-theme="light"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' 'sha256-${HTML_FRAME_BRIDGE_HASH}'; frame-src data:; media-src data:; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src ${mode ? "'self'" : "'none'"}; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Writing review · Docs System</title>
<style>${css}</style></head><body>
<div id="root" data-sync="${mode ? "hub" : "local"}">Opening review queue…</div>
<script id="catalog" type="application/json">${data}</script>
<script>${js}</script></body></html>`
  const temp = output + "." + process.pid + ".tmp"
  yield* io(() => Bun.write(temp, html))
  yield* io(() => rename(temp, output))
})
if (import.meta.main) await runScript(program)
