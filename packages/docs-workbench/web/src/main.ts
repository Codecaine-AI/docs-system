import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";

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

// Keep code and visual surfaces clear while prose retains the theme grain.
installGrainCodeMask();

Effect.runFork(Layer.launch(BrowserHost.mount(App, readAppBoot(IS_STATIC), document.getElementById("root")!)));
