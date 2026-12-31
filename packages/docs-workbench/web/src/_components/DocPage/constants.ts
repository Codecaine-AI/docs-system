/** Static author label — the standalone app has no identity concept. */
export const ANNOTATION_AUTHOR = "you";

/**
 * Annotate-mode cursor affordance: blocks read as pick targets. Text stays
 * natively selectable — the Cmd/Ctrl+drag range flow reads the DOM selection
 * on release.
 */
export const ANNOTATE_CURSOR_CSS = `
  [data-annotation-targeting="true"] [data-block-id] {
    cursor: crosshair;
    -webkit-user-select: text;
    user-select: text;
  }

  /* Let the frame receive pointer picks for images and grid cells. The
     button still handles its corner and keyboard activation. Staged
     comparisons are read-only, so their whole picture still expands. */
  [data-annotation-targeting="true"] [data-docs-image-expand]:not([data-docs-staged-region] *) {
    pointer-events: none;
  }
  [data-annotation-targeting="true"] .docs-media-panel:hover .docs-image-expand-hint {
    opacity: 1;
    pointer-events: auto;
  }
  @media (any-pointer: coarse), (hover: none) {
    [data-annotation-targeting="true"] .docs-image-expand-hint {
      opacity: 1;
      pointer-events: auto;
    }
  }
`;

