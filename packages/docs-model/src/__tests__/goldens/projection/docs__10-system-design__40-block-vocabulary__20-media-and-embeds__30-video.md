The video block of the block vocabulary: either a bundle-local file (`src`) or an external URL (`url`). YouTube, Vimeo, and Loom URLs embed through privacy-friendly players. Owned by the rich-text component; carries no text.

## Example

A `url`-only block (external YouTube URL, no bundle asset). The player is the `youtube-nocookie` embed.

> **Video: Big Buck Bunny** — https://www.youtube.com/watch?v=YE7VzlLtp-4 — Blender Foundation's open-movie short, embedded from an external URL.

## State Schema

**VideoState** — packages/docs-model/src/components/rich-text/state.ts#VideoState

```
src?: string  # Bundle-local video file, uploaded to the bundle's assets/videos/.
url?: string  # External video URL; wins over src when both are present.
title?: string  # Display title, also the agent render's label.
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

A labeled blockquote in the callout family's shape: `> **Video[: <title>]** — <url ?? src>[ — <caption>]`. External `url` wins over the bundle-relative `src`, the same precedence the render surface applies. Chosen over a markdown link because the target may be a bare provider URL; the leading `> **Video` token greps cleanly.

## Agent Notes

- No typed actions. Patch props via `updateBlock`; prefer `url` for external content and let `src` carry uploaded files.

- Give every video a `title`. In the rendered markdown, that title is most of what a reading agent gets.

## Theme

This block's theme file is `components/video.json` in the active theme folder. By default that folder is the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder is active only when the host serves no Global theme. Every value is one string for both modes or a `{ light, dark }` pair, validated against `THEME_TOKEN_REGISTRY`. The contract is Theming.

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-video-border | Frame border |
| caption | --docs-video-caption-fg | Caption text color |

## Bundled Publication

A bundle-relative src ships with a published article and plays through the native video element. A provider url takes precedence when both are supplied. The dedicated video upload and asset read paths accept up to 64 MiB. Generic uploads accept up to 20 MiB. Small compressed clips are practical repository assets. Longer recordings increase Git history and deployment size.

Static hosts must return the correct video MIME type and support byte ranges for reliable seeking. External player availability still depends on the provider and recording access settings.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `media.asset-missing` | Rules | Gate | Upload every bundle-relative ./assets/... image, video, or poster with docs_asset_upload before referencing it |
| `media.video-source-missing` | Rules | Gate | Set either props.src (local bundle video) or props.url (external video URL) on every video |
| `media.video-url-scheme` | Rules | Gate | Use an https:// or http:// URL in video props.url, and put local bundle videos |
| `media.video-title-missing` | Rules | Advise | Add a concise props.title or props.caption describing what the video clip shows |
