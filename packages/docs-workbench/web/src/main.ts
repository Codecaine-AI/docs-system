import { BrowserHost } from "@effect/ui/html";
import { Data, Effect, Layer } from "effect";

import { App, LazyDocPage } from "./App";
import { IS_STATIC } from "./data/api";
import { readAppBoot } from "./_lib/app-boot";
import { installGrainCodeMask } from "./_lib/grain-code-mask";
import { loadDocsFonts } from "./shared/docs-fonts";
// index.css loads @codecaine-ai/design-system/fonts.css (the Inter and IBM Plex
// Mono faces) ahead of the tokens.
import "./index.css";

/**
 * The browser entry: it reads the seed state, starts the work that should
 * overlap the first render, and mounts App with BrowserHost. It provides only
 * platform Layers (the host itself); App provides its own.
 */

// The doc page is the first screen whenever a doc is open, from a chunk of its
// own: start its load now, beside the evaluation of the rest of the entry.
LazyDocPage.preload();

// A chunk the browser keeps after a failed load fails every later load: reload the page.
window.addEventListener("vite:preloadError", () => window.location.reload());

// The design-system Inter / IBM Plex Mono faces load alongside the first render
// instead of blocking it; canvas and sequence embeds re-lay out when they arrive.
void loadDocsFonts();

// Code panes stay flat: the grain overlay is masked out over them.
installGrainCodeMask();

// Dev only: the DevTools client logs each session to the machine's DevTools server
// (EFFECT_UI_DEVTOOLS_SERVER, else port 4774). A build folds import.meta.env.DEV to false,
// so it drops devLayer, its error class and the import: a production build holds no DevTools client.
const devLayer = () => {
  class DevLayerUnavailable extends Data.TaggedError("DevLayerUnavailable")<{ readonly cause: unknown }> {}
  return Layer.unwrap(
    Effect.tryPromise({
      try: () => import("@effect/ui-devtools"),
      catch: (cause) => new DevLayerUnavailable({ cause }),
    }).pipe(
      Effect.map(({ DevTools }) =>
        DevTools.layer({ server: import.meta.env.EFFECT_UI_DEVTOOLS_SERVER ?? "http://127.0.0.1:4774" }),
      ),
    ),
  );
};
const DevLive = import.meta.env.DEV ? devLayer() : Layer.empty;

Effect.runFork(
  Layer.launch(
    BrowserHost.mount(App, readAppBoot(IS_STATIC), document.getElementById("root")!).pipe(Layer.provide(DevLive)),
  ),
);
