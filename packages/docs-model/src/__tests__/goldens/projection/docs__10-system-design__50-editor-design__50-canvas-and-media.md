Canvas and media define how visual artifacts sit inside the reading flow. A canvas stays inert and image-like inline, then opens a full-screen viewer when clicked. Video, image, sequence, HTML, and app embeds keep their medium-specific surfaces while sharing one viewer-motion contract.

## Structure

One board file stays authoritative across three rendered surfaces:

- **Canonical board file**

  - A bundle-local canvas sidecar in the docs repo stays the source of truth for reading and editing.

- **Inline preview**

  - The selected view renders as a static figure in the document flow, and clicking it requests exploration.

- **Full-Screen Viewer**

  - A same-window dialog opens the same board and view as an explorable pan-and-zoom surface.

- **Canvas Studio**

  - The authoring handoff opens the same sidecar in a new Studio tab.

Media and HTML embeds stay in the document with medium-specific controls rather than routing through the canvas viewer.

- **Video**

  - YouTube, Vimeo, and Loom URLs load provider players, local files use native playback, and other URLs stay links.

- **Image**

  - One picture renders in a framed panel. The **Expand** button or a click on the image opens it in a full-screen viewer.

- **Sequence and HTML**

  - Sequence diagrams and sandboxed HTML frames preview inline (HTML caps at min(600px, 70vh)) and share the non-modal full-screen viewer shell.

## Surface Rules

Five rules govern inline previews, full-screen exploration, sidecar ownership, video, and images.

- **Canvas stays image-like inline**

  - The inline rendered diagram is inert without object focus, drag, pan, or zoom. Clicking the surface opens the full-screen viewer.

  - The selected view determines the natural aspect ratio, clamped from 6:16 portrait through 4:1 wide, with a 200px minimum height. A forced letterbox is not part of the surface.

  - The inline diagram has no header, badge, board id, card, or wrapper title chip. The document host supplies one border around the bare diagram.

  - Annotation targeting is the only inline-interactivity exception, enabling object clicks while the reader picks a canvas target. The maximize button stays available.

- **Expanded canvas is an in-app exploration surface**

  - The initial viewport fits the same named view crop the reader opened inline.

  - Plain drag and wheel pan, while pinch or modified wheel zooms. Overlay buttons adjust zoom out, reset to 100%, and zoom in.

  - The dialog owns the only header while the viewer stays a bare diagram surface. Canvas exploration never nests Studio inside an iframe.

  - The canvas, sequence, image, and HTML viewers fill the host's viewer area, the CSS `inset` value in `--docs-viewer-inset`. With no value set, the area is the whole window.

  - Each viewer opens non-modal, so a host's sidebar and tabs outside the viewer area stay usable. An open viewer carries `data-docs-viewer`, so a host can raise its chrome over the viewer only while one is open.

  - Escape or the close action returns to the same place in the document.

- **The docs repo owns the board file**

  - The canvas block references a bundle-local sidecar. Studio reads and writes that same file, and it does not copy the board into local draft storage.

  - In doc edit mode, Edit in Canvas opens Studio in a new browser tab, deep-linked to the sidecar.

  - Studio saves with the content hash it loaded. A stale hash refuses the write and asks the author to reload.

- **Video follows the source**

  - YouTube, Vimeo, and Loom URLs use their provider players. A bundle-local file uses native playback controls.

  - An unrecognized URL renders as a link card instead of embedding an arbitrary origin.

  - A provider URL pasted at a collapsed cursor replaces an empty text block or inserts a true sibling after non-empty text. Pasting over selected text keeps ordinary link behavior.

- **Image stays a simple atom**

  - The atom carries `src` plus optional `alt` and `caption`, and the panel does not draw the caption.

  - A light-gray head row holds only the image icon tile and an icon-only **Expand** button, with no text.

  - The editor treats single images as read-only atoms with no in-place props editor.

  - Images use their own full-screen viewer, not the canvas viewer. The **Expand** button or a click on the image opens it, with the caption as its title.

## Design Rationale

Five goals keep visual embeds calm during reading and accurate during editing.

- **Reading stays reading**

  - An inline canvas supports recognition and explanation without placing a nested application in the reading surface.

- **Exploration is an explicit transition**

  - A same-window viewer keeps scroll position during inspection. Studio opens in a new tab so the document stays visible for comparison.

- **Hosts own framing**

  - A framing-free diagram viewer serves inline reading, full-screen exploration, and annotation targeting without carrying context-specific furniture into every host.

- **One canonical file prevents drift**

  - Docs and Studio read the same sidecar, while the hash precondition refuses an edit based on stale bytes.

- **Media keeps its native affordances**

  - Provider players, native local playback, safe link fallback, and a framed image panel match the source instead of forcing every visual artifact through canvas.
