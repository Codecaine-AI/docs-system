import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import type { Renderer } from "@effect/ui";
import { Effect, Exit, Scope } from "effect";

import { createDocsServeApp } from "../../../src/server";
import { DocPage, type DocPageProps } from "../_components/DocPage";
import { App } from "../App";
import { readAppBoot } from "../_lib/app-boot";

/**
 * Doc-peek wiring tests: the workbench mounts docs-viewer's DocPeekPanel as
 * a shell-level push drawer, so a `spectre:doc-reference-navigate` event with
 * intent "peek" opens the target doc beside the main surface, and intent
 * "navigate" routes through the host's hash navigation. Same stubbed-fetch
 * pattern as workbench.test.ts (the REAL serve app behind `app.handle`);
 * the panel's own behaviour is covered by docs-viewer's component tests —
 * this suite only proves the host wiring.
 */

let docsRoot: string;
let app: ReturnType<typeof createDocsServeApp>;
let realFetch: typeof fetch;

function docJson(id: string, title: string, text: string) {
  return {
    schemaVersion: 1,
    id,
    title,
    root: "root-1",
    blocks: {
      "root-1": {
        id: "root-1",
        type: "paragraph",
        props: {},
        children: ["para-1"],
      },
      "para-1": {
        id: "para-1",
        type: "paragraph",
        props: {},
        text: [{ insert: text }],
        children: [],
      },
    },
  };
}

const BUNDLES: Array<[string, string]> = [
  ["10-source", "Source"],
  ["10-guide", "Guide"],
  ["90-peek-target", "PeekTarget"],
];

function dispatchReferenceNavigate(intent: "peek" | "navigate", path: string) {
  fireEvent(
    document,
    new CustomEvent("spectre:doc-reference-navigate", {
      detail: { ref: { kind: "doc", path }, intent },
    }),
  );
}

beforeAll(async () => {
  docsRoot = await mkdtemp(join(tmpdir(), "docs-peek-test-"));
  for (const [path, title] of BUNDLES) {
    await mkdir(join(docsRoot, path), { recursive: true });
    await writeFile(
      join(docsRoot, path, "doc.json"),
      JSON.stringify(docJson(`doc-${path}`, title, `Hello from ${title}`), null, 2),
    );
  }
  app = createDocsServeApp({ docsRoot });

  // Route the SPA's relative fetches into the real app, no network.
  realFetch = globalThis.fetch;
  const stub = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost/");
    return app.handle(new Request(url.toString(), init));
  }) as typeof fetch;
  globalThis.fetch = stub;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await rm(docsRoot, { recursive: true, force: true });
});

type Mounted = { scope: Scope.Closeable; container: HTMLElement };
const mounted: Array<Mounted> = [];
let mounts = 0;

/** Mounts an Effect UI root in a new element of the test document. */
async function mount(start: (container: HTMLElement) => Effect.Effect<unknown, never, Scope.Scope>) {
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  const root = await Effect.runPromise(start(container).pipe(Scope.provide(scope)));
  const entry = { scope, container };
  mounted.push(entry);
  return {
    root,
    unmount: async () => {
      mounted.splice(mounted.indexOf(entry), 1);
      await Effect.runPromise(Scope.close(scope, Exit.void));
      container.remove();
    },
  };
}

/** Mounts the shell as main.ts does, with the seed state read from this page. */
const renderApp = () =>
  mount((container) =>
    BrowserHost.mountEffect(App, readAppBoot(false), container, { head: false, key: `peek-app-${++mounts}` }) as Effect.Effect<unknown, never, Scope.Scope>
  );

afterEach(async () => {
  for (const { scope, container } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    container.remove();
  }
  localStorage.removeItem("docs-lab-panel-hidden");
  window.location.hash = "";
});

describe("doc peek wiring", () => {
  it("toggles the lab without remounting it and remembers the choice across navigation and reload", async () => {
    window.location.hash = "#/10-source";
    const view = await renderApp();
    await waitFor(() => expect(screen.getByText("Hello from Source")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    await waitFor(() => expect(document.querySelector<HTMLElement>("[data-lab-dock]")?.hidden).toBe(false));
    const dock = document.querySelector<HTMLElement>("[data-lab-dock]")!;
    fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
    await waitFor(() => expect(dock.hidden).toBe(true));
    expect(document.querySelector("[data-docs-lab-reserved]")).toBeNull();
    expect(localStorage.getItem("docs-lab-panel-hidden")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    await waitFor(() => expect(dock.hidden).toBe(false));
    expect(document.querySelector("[data-lab-dock]")).toBe(dock);
    expect(dock.getAttribute("data-lab-float-mode")).toBe("annotate");
    expect(document.querySelector("[data-docs-lab-reserved]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
    await waitFor(() => expect(dock.hidden).toBe(true));
    dispatchReferenceNavigate("navigate", "10-guide");
    await waitFor(() => expect(screen.getByText("Hello from Guide")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Show AI panel" }).getAttribute("aria-expanded")).toBe("false");
    await view.unmount();
    await renderApp();
    await waitFor(() => expect(screen.getByText("Hello from Guide")).toBeTruthy());
    expect(document.querySelector<HTMLElement>("[data-lab-dock]")!.hidden).toBe(true);
    expect(document.querySelector("[data-docs-lab-reserved]")).toBeNull();
  });

  it("a doc-reference event with intent 'peek' opens the peek panel with the target doc", async () => {
    window.location.hash = "#/10-source";
    await renderApp();
    await waitFor(() => {
      expect(screen.getByText("Hello from Source")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
    await waitFor(() => {
      expect(document.querySelector("[data-lab-dock]")).toBeTruthy();
      expect(document.querySelector("[data-docs-lab-reserved]")).toBeTruthy();
    });

    dispatchReferenceNavigate("peek", "90-peek-target");

    // The panel fetched the target bundle through the DocsClient seam and
    // rendered it beside the main surface — which still shows the open doc.
    await waitFor(() => {
      expect(screen.getByText("Hello from PeekTarget")).toBeTruthy();
    });
    expect(screen.getByText("Hello from Source")).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector("[data-lab-dock]")).toBeNull();
      expect(document.querySelector("[data-docs-lab-reserved]")).toBeNull();
    });
    // The main route did not change: peek is an overlay-free side surface.
    expect(window.location.hash).toBe("#/10-source");

    fireEvent.click(screen.getByLabelText("Close preview"));
    await waitFor(() => {
      expect(document.querySelector("[data-lab-dock]")).toBeTruthy();
      expect(document.querySelector("[data-docs-lab-reserved]")).toBeTruthy();
    });
  });

  it("loads a legacy overview doc ref from its canonical parent bundle", async () => {
    window.location.hash = "#/10-source";
    await renderApp();
    await waitFor(() => {
      expect(screen.getByText("Hello from Source")).toBeTruthy();
    });

    dispatchReferenceNavigate("peek", "10-guide/00-overview");

    await waitFor(() => {
      expect(screen.getByText("Hello from Guide")).toBeTruthy();
    });
    expect(window.location.hash).toBe("#/10-source");
  });

  it("a doc-reference event with intent 'navigate' routes through hash navigation", async () => {
    window.location.hash = "#/10-source";
    await renderApp();
    await waitFor(() => {
      expect(screen.getByText("Hello from Source")).toBeTruthy();
    });

    dispatchReferenceNavigate("navigate", "90-peek-target");

    await waitFor(() => {
      expect(window.location.hash).toBe("#/90-peek-target");
    });
    // Hash navigation swapped the main surface to the target doc.
    await waitFor(() => {
      expect(screen.getByText("Hello from PeekTarget")).toBeTruthy();
    });
  });
});

describe("centered page alignment", () => {
  afterEach(() => {
    for (const slot of document.querySelectorAll("[data-test-topbar-actions]")) slot.remove();
  });

  async function renderDocPage(props: { alignment: "left" | "centered"; sidePeekOpen?: boolean }) {
    // The shell topbar's action slot: DocPage puts its AI toggle in it.
    const topbar = document.createElement("div");
    topbar.setAttribute("data-test-topbar-actions", "");
    document.body.appendChild(topbar);
    const propsOf = (next: typeof props): DocPageProps => ({
      path: "10-source",
      isStatic: false,
      alignment: next.alignment,
      sidePeekOpen: next.sidePeekOpen ?? false,
      topbarActionsTarget: topbar,
    });
    const view = await mount((container) =>
      BrowserHost.mountEffect(DocPage, propsOf(props), container, { head: false, key: `peek-page-${++mounts}` })
    );
    const root = view.root as Renderer.Root<unknown, unknown, DocPageProps>;
    return { rerender: (next: typeof props) => root.setProps(propsOf(next)) };
  }
  const alignment = () =>
    document.querySelector("[data-docs-content]")!.getAttribute("data-docs-alignment");

  it.each([
    ["centers only while no right-side panel is open", async () => {
      const view = await renderDocPage({ alignment: "centered" });
      await waitFor(() => expect(screen.getByText("Hello from Source")).toBeTruthy());
      expect(alignment()).toBe("centered");

      fireEvent.click(screen.getByRole("button", { name: "Show AI panel" }));
      await waitFor(() => expect(alignment()).toBe("left"));
      expect(document.querySelector("[data-docs-lab-reserved]")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Hide AI panel" }));
      await waitFor(() => expect(alignment()).toBe("centered"));

      view.rerender({ alignment: "centered", sidePeekOpen: true });
      await waitFor(() => expect(alignment()).toBe("left"));
    }],
    ["stays left-anchored when alignment is left", async () => {
      await renderDocPage({ alignment: "left" });
      await waitFor(() => expect(screen.getByText("Hello from Source")).toBeTruthy());
      expect(alignment()).toBe("left");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});
