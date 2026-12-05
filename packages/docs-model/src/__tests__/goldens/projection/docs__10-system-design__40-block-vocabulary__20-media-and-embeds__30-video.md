The video block of the block vocabulary shows a bundle-local file (`src`) or an external URL (`url`). YouTube, Vimeo, and Loom URLs embed through privacy-friendly players. The rich-text component owns this block, and it carries no text.

## Example

A `url`-only block (external YouTube URL, no bundle asset). The player is the `youtube-nocookie` embed.

> **Video: Big Buck Bunny** — https://www.youtube.com/watch?v=YE7VzlLtp-4 — Blender Foundation's open-movie short, embedded from an external URL.

## State Schema

**VideoState** — packages/docs-model/src/components/rich-text/state.ts#VideoState

```
src?: string  # Bundle-local video file, uploaded to the bundle's assets/videos/.
url?: string  # External video URL. Takes precedence over src when both are present.
title?: string  # Visible title and agent render label.
caption?: string  # Caption appended to the agent render line.
```

```json
{
  "url": "https://www.youtube.com/watch?v=YE7VzlLtp-4",
  "title": "Big Buck Bunny",
  "caption": "Blender Foundation's open-movie short, embedded from an external URL."
}
```

The block has no text (`carriesText: false`). A useful block sets at least one of `src` / `url`.

## Doc Renderer

Deliberately **no slash-menu entry**. Video blocks appear *from content*: paste or drop a YouTube/Vimeo/Loom URL, or drop a video file, which uploads to the bundle's `assets/videos/` through `POST /api/assets/video`. A non-editable atom leaf node (`VideoDocsBlock`) renders the player.

## Agent Renderer

Video projects as a labeled blockquote: `> **Video[: <title>]** — <url ?? src>[ — <caption>]`. External `url` takes precedence over bundle-relative `src`, matching the viewer. The projection uses this format instead of a markdown link because `url` can hold a bare provider URL, and `> **Video` greps cleanly.

## Agent Notes

- Video has no typed actions. Patch props with `updateBlock`, using `url` for external clips and `src` for uploaded files.

- Give every video a `title`. In the rendered markdown, that title is most of what a reading agent gets.

## Theme

This block reads `components/video.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder applies only when the host serves no Global theme. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-video-border | Frame border color |
| caption | --docs-video-caption-fg | Caption text color |
| borderWidth | --docs-video-border-width | Frame border thickness (0 to 4px) |
| radius | --docs-video-radius | Frame corner radius (follows global radius) |
| captionTextSize | --docs-video-caption-text-size | Caption font size (9 to 20px) |
| captionGap | --docs-video-caption-gap | Space between frame and caption (0 to 24px) |
| margin | --docs-video-margin | Space above and below the block (0 to 64px) |

## Bundled Publication

A bundle-relative `src` ships with a published page and plays in the native video element, while an external `url` takes precedence. The dedicated video upload route accepts up to 64 MiB, and generic asset uploads accept up to 20 MiB. Keep bundled clips small and compressed so they stay practical as repo assets. Host longer recordings externally to avoid bloating Git history and deploy bundles.

Static hosts must return the correct video MIME type and support byte ranges for reliable seeking. External player availability still depends on the provider and recording access settings.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Enforcement | What It Checks |
| --- | --- | --- |
| `media.asset-missing` | Rules gate | Upload every bundle-relative ./assets/... image, video, or poster with docs_asset_upload before referencing it |
| `media.video-source-missing` | Rules gate | Set either props.src (local bundle video) or props.url (external video URL) on every video |
| `media.video-url-scheme` | Rules gate | Use an https:// or http:// URL in video props.url, and put local bundle videos in props.src |
| `media.video-title-missing` | Rules advise | Add a concise props.title or props.caption describing what the video clip shows |
