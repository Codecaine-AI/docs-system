import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser, BrowserType } from "playwright";
import type { DocBlock } from "@codecaine-ai/docs-model";
import type { RenderedImage } from "@codecaine-ai/docs-server/render-registry";

const DEFAULT_IDLE_CLOSE_MS = 60_000;
const DEFAULT_VIEWPORT = { width: 728, height: 600 };

function loadChromium(): BrowserType {
  const packageRoot = process.env.CODECAINE_DOCS_PACKAGE_ROOT;
  const from = packageRoot
    ? join(packageRoot, "..", "docs-workbench", "package.json")
    : join(import.meta.dir, "..", "..", "docs-workbench", "package.json");
  const req = createRequire(from);
  const pw = req("playwright") as { chromium: BrowserType };
  return pw.chromium;
}

/**
 * Lazy headless Chromium renderer for `html` blocks and overflowing text/table blocks.
 * - Launches Chromium on first use (never during server startup).
 * - Serializes page contexts so concurrent writes never race.
 * - Closes Chromium after an idle window and relaunches automatically on crash.
 */
export class LazyChromiumRenderer {
  private browser: Browser | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly idleMs: number;

  constructor(options: { idleMs?: number } = {}) {
    this.idleMs = options.idleMs ?? DEFAULT_IDLE_CLOSE_MS;
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      void this.close();
    }, this.idleMs);
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }
    this.browser = null;
    const chromium = loadChromium();
    try {
      this.browser = await chromium.launch({ headless: true, timeout: 15_000 });
    } catch {
      this.browser = await chromium.launch({ headless: true, channel: "chrome", timeout: 15_000 });
    }
    this.browser.on("disconnected", () => {
      this.browser = null;
    });
    return this.browser;
  }

  async renderHtml(
    html: string,
    options: { width?: number; height?: number } = {},
  ): Promise<RenderedImage> {
    const task = this.queue.then(() => this.renderHtmlUnlocked(html, options));
    this.queue = task.catch(() => {});
    return task;
  }

  private async renderHtmlUnlocked(
    html: string,
    options: { width?: number; height?: number },
  ): Promise<RenderedImage> {
    const width = options.width ?? DEFAULT_VIEWPORT.width;
    const height = options.height ?? DEFAULT_VIEWPORT.height;
    const runOnce = async (): Promise<RenderedImage> => {
      const browser = await this.ensureBrowser();
      const context = await browser.newContext({
        javaScriptEnabled: false,
        serviceWorkers: "block",
        viewport: { width, height },
      });
      try {
        await context.route("**/*", (route) => route.abort());
        const page = await context.newPage();
        await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
        await page.setContent(html, { waitUntil: "domcontentloaded" });
        const png = await page.screenshot({ type: "png", fullPage: true });
        return {
          data: Buffer.from(png).toString("base64"),
          mimeType: "image/png",
          width,
          height,
        };
      } finally {
        await context.close().catch(() => {});
        this.scheduleIdleClose();
      }
    };

    try {
      return await runOnce();
    } catch (firstError) {
      // Crash-recover once if the browser died mid-render.
      if (!this.browser?.isConnected()) {
        this.browser = null;
        return await runOnce();
      }
      throw firstError;
    }
  }

  async renderBlockPreview(block: DocBlock): Promise<RenderedImage | null> {
    if (block.type === "html") {
      const html = typeof block.props?.html === "string" ? block.props.html : "";
      if (!html.trim()) return null;
      return this.renderHtml(html);
    }
    if (block.type === "structured-table") {
      const columns = Array.isArray(block.props?.columns) ? (block.props.columns as string[]) : [];
      const rows = Array.isArray(block.props?.rows) ? (block.props.rows as string[][]) : [];
      const title = typeof block.props?.title === "string" ? block.props.title : "";
      const esc = (s: string) =>
        String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const thead = columns.map((c) => `<th>${esc(c)}</th>`).join("");
      const tbody = rows
        .map((r) => `<tr>${r.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`)
        .join("");
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body{margin:0;padding:16px;background:#0f1115;color:#e6eaf2;font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;font-size:13px;}
        .title{font-weight:700;margin-bottom:8px;font-size:14px;}
        table{border-collapse:collapse;width:100%;table-layout:auto;}
        th,td{border:1px solid #2a3040;padding:6px 10px;text-align:left;vertical-align:top;white-space:nowrap;}
        th{background:#161922;font-weight:600;}
      </style></head><body>${title ? `<div class="title">${esc(title)}</div>` : ""}<table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></body></html>`;
      return this.renderHtml(html, { width: 688, height: 400 });
    }
    if (Array.isArray(block.text)) {
      const text = block.text.map((s) => s.insert).join("");
      const esc = (s: string) =>
        String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body{margin:0;padding:16px;background:#0f1115;color:#e6eaf2;font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;font-size:14px;line-height:1.5;max-width:688px;}
      </style></head><body><p>${esc(text)}</p></body></html>`;
      return this.renderHtml(html, { width: 688, height: 300 });
    }
    return null;
  }

  async close(): Promise<void> {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    const browser = this.browser;
    this.browser = null;
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}
