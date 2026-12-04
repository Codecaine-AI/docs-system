The image-grid block groups related images so readers can compare processing stages or results. Each image has its own heading above it and an optional caption below it. The grid accepts images only.

## When to Use

Put 2 or more images side by side in one image grid when they show the same thing from different angles or stages. Give each image a heading that names its angle or stage.

- A shape drawing and its render, a sketch and the result, and a before and after view each belong in one grid.

- Do not stack single image blocks for these images. A stack hides the comparison and makes the reader scroll between the images.

- Place the grid next to the text that explains it, and walk the reader through the steps one at a time.

- Use a single Image block for a standalone illustration.

## Example

Compare an unstructured API reference page against its structured-table rewrite side by side:

**Before: Prose and ASCII**
![API reference rendered as a dense paragraph above a plain-text ASCII grid table.](./assets/images/layout-before.png)
*Dense prose buries tool inputs and breaks on narrow screens.*

**After: Structured Table**
![Same API reference rendered as a clean three-column structured table with code badges.](./assets/images/layout-after.png)
*Typed columns align inputs and failure guards for instant scanning.*

## State Schema

**ImageGridState** — packages/docs-model/src/components/rich-text/state.ts#ImageGridState

```
images: ImageGridItem[]  # Ordered image entries. No fixed image count. An empty array is allowed while authoring.
  src: string  # Nonempty asset path. Use a bundle-relative path under assets/images.
  heading?: string  # Short label above the image, such as Cropped Wall.
  alt?: string  # Describe the information the image contributes. Missing or empty alt text produces a structure.image-alt warning.
  caption?: string  # Additional explanation below the image.
columns?: "auto" | 1 | 2 | 3 | 4  # Maximum column count. Default auto allows up to four columns as space permits.
```

```json
{
  "columns": 3,
  "images": [
    {
      "src": "./assets/images/cropped.jpg",
      "heading": "Cropped Wall",
      "alt": "Wall texture isolated from its surroundings."
    },
    {
      "src": "./assets/images/masked.png",
      "heading": "Cropped and Masked",
      "alt": "The cropped wall with the background masked."
    }
  ]
}
```

## Doc Renderer

- Rows grow automatically with the image count. Six images with columns set to 3 produce two rows when space permits. Setting 2 produces three rows.

- Columns wrap according to available container width, including narrow side peeks. Each column targets at least 220 pixels, and a smaller container uses one column without horizontal overflow.

- Images preserve their original proportions. Headings and captions wrap with the image. Cropping, arbitrary text columns, and download controls are not part of this block.

- The Docs reader and editor preview share one renderer. Published articles contain the grid markup at build time and need no JavaScript to display the layout. Static Docs exports use the same component in their viewer.

## Authoring Controls

The Image Grid slash-menu entry creates an empty grid. Edit image grid exposes the column selector, per-image heading, image path, alt text, and caption. Add image accepts an uploaded asset path. Move earlier, Move later, and Remove update the ordered entries through normal editor operations.

## Agent Renderer

The Markdown projection emits each heading in bold, followed by its image and optional italic caption, in source order. The text projection preserves all labels for search but does not represent columns.

## Agent Notes

Use docs_insert with type image-grid and typed props, or update the images array through docs_apply_ops with the current revision hash. Existing image assets remain in their bundles. Asset relocation rewrites each image entry. Raw Markdown image sequences remain standalone images unless explicitly grouped.

## Theme

The shared image-grid.css stylesheet supplies spacing, responsive columns, and proportional sizing. Caption color uses the muted text token, `--docs-muted`, and follows the host light or dark palette. The column preference is stored on the block and travels with the document.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `media.asset-missing` | Rules | Gate | Upload every bundle-relative ./assets/... image, video, or poster with docs_asset_upload before referencing it |
| `media.image-grid-bundle-src` | Rules | Gate | Prefix bundle asset paths inside image-grid props.images[].src with ./assets/.. |
| `media.image-grid-min-items` | Rules | Gate | Include 2 or more images in an image-grid, or use a single image block |
| `media.image-grid-duplicate-src` | Rules | Advise | Show distinct image paths in each slot of an image-grid instead of duplicating src |
| `media.image-grid-label-missing` | Rules | Advise | Add a short heading or caption on each image-grid entry so readers can tell |
