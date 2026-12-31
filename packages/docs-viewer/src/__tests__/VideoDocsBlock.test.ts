import { afterEach, describe, expect, it } from "bun:test";
import { VideoBlock, parseVideoEmbed, type VideoBlockProps } from "../components/rich-text/VideoDocsBlock";
import { componentHtml, mountComponent } from "../effect-ui/testing/mount";

function renderVideo(props: Partial<VideoBlockProps> = {}): Promise<string> {
  return componentHtml(VideoBlock, { id: "video-1", ...props });
}

let unmount: (() => Promise<void>) | undefined;
const cleanup = async () => {
  await unmount?.();
  unmount = undefined;
};

/** Mounts the block and returns its element, its link card and a settle step. */
async function mountVideo(props: Partial<VideoBlockProps>) {
  const mounted = await mountComponent(VideoBlock, { id: "video-1", ...props });
  unmount = mounted.unmount;
  return { container: mounted.container, link: () => mounted.container.querySelector("a")!, settle: mounted.settle };
}

describe("parseVideoEmbed — provider URL parsing", () => {
  it.each([
    ["parses youtube.com/watch?v= into the nocookie embed", () => {
      expect(parseVideoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual({
        provider: "youtube",
        embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      });
    }],
    ["parses youtu.be short links", () => {
      expect(parseVideoEmbed("https://youtu.be/dQw4w9WgXcQ")?.embedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      );
    }],
    ["parses youtube.com/shorts/ links", () => {
      expect(parseVideoEmbed("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.embedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      );
    }],
    ["parses vimeo.com/{id} into the player embed", () => {
      expect(parseVideoEmbed("https://vimeo.com/76979871")).toEqual({
        provider: "vimeo",
        embedUrl: "https://player.vimeo.com/video/76979871",
      });
    }],
    ["parses loom.com/share/{id} into the loom embed", () => {
      expect(
        parseVideoEmbed("https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184"),
      ).toEqual({
        provider: "loom",
        embedUrl: "https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184",
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("returns null for unknown hosts, lookalike hosts, and malformed URLs", () => {
    expect(parseVideoEmbed("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoEmbed("https://notyoutube.be/dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoEmbed("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoEmbed("https://vimeo.com/about")).toBeNull();
    expect(parseVideoEmbed("not a url")).toBeNull();
    expect(parseVideoEmbed("ftp://youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });
});

describe("VideoBlock — provider urls (link card, player on request)", () => {
  // The root happydom.ts preload never fetches an iframe's page.
  afterEach(cleanup);

  it.each([
    ["renders a provider url as a link card until the reader asks for the player", async () => {
      const html = await renderVideo({
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title: "Docs walkthrough",
      });
      // Static pages (no hydration) keep a plain link: nothing third-party loads.
      expect(html).not.toContain("data-visual-surface");
      expect(html).not.toContain("<iframe");
      expect(html).toContain('data-video-link-card="true"');
      expect(html).toContain('data-video-provider="youtube"');
      expect(html).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain("Docs walkthrough");
      expect(html).toContain(">Watch<");
      expect(html).toContain('aria-label="Watch Docs walkthrough (youtube.com/watch?v=dQw4w9WgXcQ)"');
      expect(html).not.toContain(">youtube<");
      expect(html).not.toContain("data-media-tile");
      expect(html).not.toContain("data-media-title");
      expect(html).toContain('title="https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
    }],
    ["url wins over src when both are set", async () => {
      const html = await renderVideo({
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        src: "./assets/videos/demo.mp4",
      });
      expect(html).toContain('data-video-link-card="true"');
      expect(html).not.toContain("<video");
    }],
    ["renders a neutral link card for a non-provider url", async () => {
      const html = await renderVideo({
        url: "https://example.com/talks/demo.mp4",
        title: "Conference talk",
      });
      expect(html).not.toContain("<iframe");
      expect(html).toContain('data-video-link-card="true"');
      expect(html).toContain('href="https://example.com/talks/demo.mp4"');
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain("Conference talk");
      // The raw url stays visible on the card.
      expect(html).toContain("https://example.com/talks/demo.mp4");
    }],
    ["shows the URL once without a type label or host badge", async () => {
      const html = await renderVideo({ url: "https://www.example.com/demo" });
      expect(html).not.toContain(">Video<");
      expect(html).not.toContain(">example.com<");
      expect(html).toContain(">example.com/demo<");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("swaps the card for the youtube-nocookie player on click", async () => {
    const { container, link, settle } = await mountVideo({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      title: "Docs walkthrough",
      caption: "An external video.",
    });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link().dispatchEvent(click);
    await settle();
    // The plain link's navigation is cancelled: the player loads in place.
    expect(click.defaultPrevented).toBe(true);
    const frame = container.querySelector("iframe")!;
    expect(frame.hasAttribute("data-visual-surface")).toBe(true);
    expect(container.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    expect(frame.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(frame.getAttribute("title")).toBe("Docs walkthrough");
    expect(container.textContent).toBe("Docs walkthroughAn external video.");
    expect(frame.hasAttribute("allowfullscreen")).toBe(true);
    // "origin" keeps the bare Referer header YouTube requires (a no-referrer
    // embed gets Error 153) while still hiding the doc's path/query.
    expect(frame.getAttribute("referrerpolicy")).toBe("origin");
    expect(frame.getAttribute("loading")).toBe("lazy");
    expect(frame.getAttribute("data-video-provider")).toBe("youtube");
    // 16:9 media surface; the caption moves below the panel.
    expect(frame.parentElement?.className).toContain("aspect-video");
    expect(container.querySelector("[data-video-link-card]")).toBeNull();
    expect(container.querySelector("figcaption")?.textContent).toBe("An external video.");
    expect(document.activeElement).toBe(frame);
  });

  it.each([
    ["keeps a modified click as a plain link", async () => {
      const { container, link, settle } = await mountVideo({ url: "https://vimeo.com/76979871" });
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
      link().dispatchEvent(click);
      await settle();
      expect(click.defaultPrevented).toBe(false);
      expect(container.querySelector("iframe")).toBeNull();
    }],
    ["never swaps an unknown url for a player", async () => {
      const { container, link, settle } = await mountVideo({ url: "https://example.com/talks/demo.mp4" });
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      link().dispatchEvent(click);
      await settle();
      expect(click.defaultPrevented).toBe(false);
      expect(container.querySelector("iframe")).toBeNull();
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("VideoBlock — local bundle src", () => {
  it.each([
    ["renders a native video element with controls and metadata preload", async () => {
      const html = await renderVideo({ src: "./assets/videos/demo.mp4" });
      expect(html).toContain("<video");
      expect(html).toMatch(/<video [^>]*data-visual-surface/);
      expect(html.match(/data-visual-surface/g)).toHaveLength(1);
      expect(html).toContain('src="./assets/videos/demo.mp4"');
      expect(html).toContain("controls");
      expect(html).toContain('preload="metadata"');
      expect(html).not.toContain("<iframe");
    }],
    ["keeps the title visible when print replaces the native player", async () => {
      const native = await renderVideo({ src: "./assets/videos/demo.mp4", title: "Harbor", caption: "At dawn" });
      const container = new DOMParser().parseFromString(native, "text/html").body;
      container.querySelector("video")!.remove();
      expect(container.textContent).toBe("HarborAt dawn");
    }],
    ["prefers resolvedSrc over the raw src when provided", async () => {
      const html = await renderVideo({
        src: "./assets/videos/demo.mp4",
        resolvedSrc: "https://api.example.com/asset?path=demo.mp4",
      });
      expect(html).toContain('src="https://api.example.com/asset?path=demo.mp4"');
      expect(html).not.toContain('src="./assets/videos/demo.mp4"');
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("VideoBlock — framing", () => {
  it("renders the dashed placeholder when neither src nor url is present", async () => {
    const html = await renderVideo();
    expect(html).toContain("Video block is missing a src or url.");
    expect(html).not.toContain("data-visual-surface");
    expect(html).toContain("border-dashed");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<video");
  });

  it("puts a url's caption on the card and a src video's caption below the panel", async () => {
    const card = await renderVideo({
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      caption: "An external video.",
    });
    expect(card).not.toContain("<figcaption");
    expect(card).toContain("An external video.");
    const native = await renderVideo({ src: "./assets/videos/demo.mp4", caption: "A recording." });
    expect(native).toContain('aria-label="A recording."');
    expect(native).toMatch(/<figcaption[^>]*>A recording\.<\/figcaption><\/figure>$/);
    expect(native).not.toContain(">demo.mp4<");
    expect(native).not.toContain("data-media-title");
  });
});
