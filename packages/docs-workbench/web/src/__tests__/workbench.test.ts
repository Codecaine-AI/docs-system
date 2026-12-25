import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserHost } from "@effect/ui/html";
import type { Renderer } from "@effect/ui";
import { Effect, Exit, Scope } from "effect";

import { createDocsServeApp } from "../../../src/server";
import { App, AppMessage, themeWritePayload, type AppModel, type AppProps } from "../App";
import { readAppBoot } from "../_lib/app-boot";
import { DEFAULT_STYLE_RAIL_SETTINGS, type StyleRailSettings } from "../shared/style-rail-settings";

/**
 * The Effect UI shell against the REAL serve app (docs-server routes over a
 * temp docs tree): `globalThis.fetch` is stubbed to route the SPA's relative
 * URLs straight into `app.handle`, with no network. The doc page is the real
 * one; DocPage's own integration tests are in workbench-doc-page.test.ts.
 */

let docsRoot: string;
let repoRoot: string;
let app: ReturnType<typeof createDocsServeApp>;
let realFetch: typeof fetch;

function docJson(id: string, title: string, text: string) {
  return {
    schemaVersion: 1,
    id,
    title,
    root: "root-1",
    blocks: {
      "root-1": { id: "root-1", type: "paragraph", props: {}, children: ["para-1"] },
      "para-1": { id: "para-1", type: "paragraph", props: {}, text: [{ insert: text }], children: [] },
    },
  };
}

type AppRoot = Renderer.Root<AppModel, AppMessage, AppProps>;
let root: AppRoot | undefined;
let scope: Scope.Closeable | undefined;
let container: HTMLElement | undefined;

/** Mounts the shell as main.ts does, with the seed state read from this page. */
async function renderApp(boot = readAppBoot(false)) {
  container = document.createElement("div");
  document.body.append(container);
  scope = Scope.makeUnsafe("sequential");
  root = await Effect.runPromise(
    (BrowserHost.mountEffect(App, boot, container, { key: `wb-${Date.now()}` }) as Effect.Effect<AppRoot, never, Scope.Scope>)
      .pipe(Scope.provide(scope)),
  );
}

async function unmountApp() {
  if (scope) await Effect.runPromise(Scope.close(scope, Exit.void));
  container?.remove();
  root = undefined;
  scope = undefined;
}

const model = () => root!.model()!;

/** Polls until `check` stops throwing, as testing-library's waitFor did. */
async function waitFor(check: () => void | Promise<void>, options: { timeout?: number; interval?: number } = {}) {
  const deadline = Date.now() + (options.timeout ?? 2000);
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, options.interval ?? 20));
    }
  }
}

const FIXTURES = [["10-guide", "Guide"], ["20-other", "Other"]] as const;
/** The bundle path of the doc the page shows, read from its title. */
const docPage = () => {
  const title = document.querySelector(".docs-page-title")?.textContent;
  return FIXTURES.find(([, fixtureTitle]) => fixtureTitle === title)?.[0] ?? null;
};
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent) === name) ?? null;

/** The rail's AI panel width knob: the settings change the rail requests. */
function changeAiPanelWidth(value: number) {
  const settings: StyleRailSettings = model().styleSettings;
  root!.send(AppMessage.RequestedStyleSettings({
    settings: { ...settings, annotate: { ...settings.annotate, actionPaneWidth: value } },
  }));
}

beforeAll(async () => {
  repoRoot = await mkdtemp(join(tmpdir(), "docs-workbench-shell-test-"));
  docsRoot = join(repoRoot, "docs");
  for (const [path, title] of FIXTURES) {
    await mkdir(join(docsRoot, path), { recursive: true });
    await writeFile(join(docsRoot, path, "doc.json"), JSON.stringify(docJson(`doc-${path}`, title, `Hello from ${title}`)));
  }
  app = createDocsServeApp({ docsRoot });
  realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return app.handle(new Request(new URL(raw, "http://localhost/").toString(), init));
  }) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await rm(repoRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await unmountApp();
  window.location.hash = "";
  localStorage.clear();
});

describe("workbench shell", () => {
  it("renders the tree and the open doc, with the doc path in the topbar and the window title", async () => {
    window.location.hash = "#/10-guide";
    await renderApp();
    await waitFor(() => {
      expect(docPage()).toBe("10-guide");
      expect(document.querySelector('[aria-current="page"]')?.getAttribute("data-docs-tree-path")).toBe("10-guide");
    });
    expect(document.querySelector(".docs-topbar-crumb")?.textContent).toBe("docs/10-guide");
    expect(document.title).toBe("Guide");
  });

  it("keeps the live shell unchanged: no repository link, Export button present", async () => {
    window.location.hash = "#/10-guide";
    await renderApp();
    await waitFor(() => {
      expect(docPage()).toBe("10-guide");
      expect(button("Export")?.disabled).toBe(false);
    });
    expect(document.querySelector("[data-docs-repo-link]")).toBeNull();
  });

  it("lands on the first doc of the tree when the hash names none, and follows hash navigation", async () => {
    await renderApp();
    await waitFor(() => {
      expect(window.location.hash).toBe("#/10-guide");
      expect(docPage()).toBe("10-guide");
    });
    window.location.hash = "#/20-other";
    await waitFor(() => {
      expect(docPage()).toBe("20-other");
    });
  });

  it("opens the route selected after boot but before the hash listener starts", async () => {
    const boot = readAppBoot(false);
    const changed = new Promise<void>((resolve) => {
      window.addEventListener("hashchange", () => resolve(), { once: true });
    });
    window.location.hash = "#/20-other";
    await changed;
    await renderApp(boot);
    await waitFor(() => {
      expect(docPage()).toBe("20-other");
    });
  });

  it("skips to the content without leaving the open doc", async () => {
    window.location.hash = "#/10-guide";
    await renderApp();
    await waitFor(() => {
      expect(docPage()).toBe("10-guide");
    });
    document.querySelector<HTMLElement>(".ds-skip-link")!.click();
    expect(window.location.hash).toBe("#/10-guide");
    await waitFor(() => {
      expect(document.activeElement?.id).toBe("ds-main");
    });
    expect(model().path).toBe("10-guide");
    expect(docPage()).toBe("10-guide");
  });

  it("renders a legacy overview route and replaces its hash with the section route", async () => {
    window.location.hash = "#/10-guide/00-overview";
    const historyLength = window.history.length;
    await renderApp();
    await waitFor(() => {
      expect(docPage()).toBe("10-guide");
      expect(window.location.hash).toBe("#/10-guide");
    });
    expect(window.history.length).toBe(historyLength);
  });

  it("loads repo settings ahead of stale cache and writes annotate edits to the active theme", async () => {
    const themeId = "product-theme";
    const themeDir = join(repoRoot, "themes", themeId);
    await mkdir(join(themeDir, "components"), { recursive: true });
    await writeFile(
      join(themeDir, "theme.json"),
      JSON.stringify({
        name: "Product Theme",
        dark: false,
        railDefaults: {
          layout: { wideWidth: 1040, contentMargin: 88 },
          annotate: { washOpacity: 0.17, actionPaneWidth: 611 },
        },
      }, null, 2),
    );
    localStorage.setItem("docs-theme-folder-id", themeId);
    localStorage.setItem("docs-viewer-theme", "dark");
    localStorage.setItem("docs-style-rail-settings.v2", JSON.stringify({ annotate: { washOpacity: 0.03, actionPaneWidth: 390 } }));
    window.location.hash = "#/10-guide";

    await renderApp();
    // The config response must not expose editable controls before the
    // authoritative theme response has also settled.
    expect(button("Close Style")).toBeNull();

    await waitFor(() => {
      expect(button("Close Style")).toBeTruthy();
      expect(document.documentElement.style.getPropertyValue("--docs-action-pane-width")).toBe("611px");
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    });

    changeAiPanelWidth(644);

    await waitFor(async () => {
      const saved = JSON.parse(await readFile(join(themeDir, "theme.json"), "utf8")) as {
        railDefaults: { annotate: { actionPaneWidth: number; washOpacity: number } };
      };
      expect(saved.railDefaults.annotate.actionPaneWidth).toBe(644);
      expect(saved.railDefaults.annotate.washOpacity).toBe(0.17);
    }, { timeout: 4000, interval: 100 });
    expect(await Bun.file(join(repoRoot, "themes", "default", "theme.json")).exists()).toBe(false);
    await rm(join(repoRoot, "themes"), { recursive: true, force: true });
  });

  it("keeps the rail hidden and performs no write-back on a theme-locked serve", async () => {
    const themeDir = join(repoRoot, "themes", "default");
    await mkdir(themeDir, { recursive: true });
    const lockedTheme = `${JSON.stringify({
      name: "Locked Default",
      dark: false,
      railDefaults: {
        layout: { wideWidth: 1040, contentMargin: 88 },
        annotate: { washOpacity: 0.19, actionPaneWidth: 633 },
        transition: { type: "fade", fadeOutMs: 60, fadeInMs: 180 },
      },
    }, null, 2)}\n`;
    await writeFile(join(themeDir, "theme.json"), lockedTheme);
    const staleCache = JSON.stringify({ annotate: { washOpacity: 0.02, actionPaneWidth: 390 } });
    localStorage.setItem("docs-viewer-theme", "dark");
    localStorage.setItem("docs-style-rail-settings.v2", staleCache);
    window.location.hash = "#/10-guide";

    const unlockedApp = app;
    app = createDocsServeApp({ docsRoot, themeLocked: true });
    try {
      await renderApp();
      await waitFor(() => {
        expect(document.documentElement.style.getPropertyValue("--docs-action-pane-width")).toBe("633px");
        expect(document.documentElement.getAttribute("data-theme")).toBe("light");
        expect(document.documentElement.style.getPropertyValue("--docs-page-fade-out")).toBe("60ms");
        expect(document.documentElement.style.getPropertyValue("--docs-page-fade-in")).toBe("180ms");
      });
      expect(button("Close Style")).toBeNull();
      expect(button("Style")).toBeNull();

      // Longer than the unlocked debounce: neither the repo file nor cache
      // may be changed by this consumer host.
      await new Promise((resolve) => setTimeout(resolve, 1700));
      expect(await readFile(join(themeDir, "theme.json"), "utf8")).toBe(lockedTheme);
      expect(localStorage.getItem("docs-viewer-theme")).toBe("dark");
      expect(localStorage.getItem("docs-style-rail-settings.v2")).toBe(staleCache);
    } finally {
      app = unlockedApp;
      await rm(join(repoRoot, "themes"), { recursive: true, force: true });
    }
  });
});

describe("static public-site shell", () => {
  it("renders a read-only reading site with the exported site title and repository link", async () => {
    // Route data/site.json (the exporter's public-site config); everything
    // else still hits the real serve app.
    const routed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(raw, "http://localhost/").pathname === "/data/site.json") {
        return Promise.resolve(Response.json({ repoUrl: "https://github.com/Lascari-AI/objectives", title: "Objectives Docs" }));
      }
      return routed(input, init);
    }) as typeof fetch;
    window.location.hash = "#/10-guide";
    try {
      await renderApp(readAppBoot(true));
      const repoLink = () => document.querySelector<HTMLAnchorElement>("a[data-docs-repo-link]");
      await waitFor(() => {
        expect(docPage()).toBe("10-guide");
        expect(repoLink()?.textContent).toBe("GitHub");
      });
      expect(repoLink()!.getAttribute("href")).toBe("https://github.com/Lascari-AI/objectives");
      expect(repoLink()!.getAttribute("target")).toBe("_blank");
      expect(document.querySelector("[data-docs-site-title]")?.textContent).toBe("Objectives Docs");
      expect(document.title).toBe("Objectives Docs");

      // Let the theme boot settle: the rail must stay absent afterwards too.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(button("Style")).toBeNull();
      expect(button("Close Style")).toBeNull();
      expect(button("Export")).toBeNull();
    } finally {
      globalThis.fetch = routed;
    }
  });
});

describe("theme write payload", () => {
  it("preserves active manifest fields and sibling component tokens", () => {
    const payload = themeWritePayload(
      {
        ...DEFAULT_STYLE_RAIL_SETTINGS,
        annotate: { ...DEFAULT_STYLE_RAIL_SETTINGS.annotate, actionPaneWidth: 640 },
        components: { callout: { fill: "#222222" } },
      },
      true,
      "product-theme",
      {
        manifest: { name: "Product Theme", base: "default", fonts: { body: "Inter" } },
        components: { callout: { fill: "#111111", border: "#333333" } },
      },
    );

    expect(payload.id).toBe("product-theme");
    expect(payload.manifest).toMatchObject({
      name: "Product Theme",
      base: "default",
      fonts: { body: "Inter" },
      dark: true,
      railDefaults: { annotate: { actionPaneWidth: 640 } },
    });
    expect(payload.components).toEqual({ callout: { fill: "#222222", border: "#333333" } });
  });
});
