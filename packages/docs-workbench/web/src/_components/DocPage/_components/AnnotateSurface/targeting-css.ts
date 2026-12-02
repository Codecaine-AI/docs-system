// The stylesheet of the targeting rings, the label chip and the composer, as
// @codecaine-ai/annotations ships it (`TARGETING_CSS` in
// src/react/targeting/useTargeting.tsx). That module is the React hook, so the
// Effect UI surface keeps this copy rather than load React for one string.
// Keep it in step with the package.

export const TARGETING_CSS = `
  [data-annotation-ring],
  [data-annotation-ring-selected],
  [data-annotation-chip],
  [data-annotation-composer] {
    --_annotation-accent: var(--annotation-accent, #6366f1);
    --_annotation-surface: var(--annotation-surface, #ffffff);
    --_annotation-text: var(--annotation-text, #18181b);
    --_annotation-muted: var(--annotation-muted, #71717a);
    --_annotation-border: var(--annotation-border, rgba(0, 0, 0, 0.15));
    --_annotation-danger: var(--annotation-danger, #dc2626);
  }
  @media (prefers-color-scheme: dark) {
    [data-annotation-ring],
    [data-annotation-ring-selected],
    [data-annotation-chip],
    [data-annotation-composer] {
      --_annotation-surface: var(--annotation-surface, #1c1c20);
      --_annotation-text: var(--annotation-text, #e4e4e7);
      --_annotation-muted: var(--annotation-muted, #a1a1aa);
      --_annotation-border: var(--annotation-border, rgba(255, 255, 255, 0.14));
      --_annotation-danger: var(--annotation-danger, #f87171);
    }
  }

  [data-annotation-ui="hover-ring"],
  [data-annotation-ui="hover-chip"],
  [data-annotation-ui="selected-ring"] {
    transition:
      top 120ms ease-out,
      left 120ms ease-out,
      width 120ms ease-out,
      height 120ms ease-out;
  }

  /* Annotate mode annotates — it never shows the native text highlight. The
     selection still EXISTS (the range math depends on it); the dotted drag
     ring is the only visible feedback. */
  [data-annotation-targeting="true"] ::selection {
    background: transparent;
  }
  [data-annotation-targeting="true"]::selection {
    background: transparent;
  }

  /* Rings — below chip below popover. The dotted border is the ENTIRE
     affordance: every ring (hover, live drag, selected) is fill-free, so the
     targeted content is never washed out or tinted. */
  [data-annotation-ring],
  [data-annotation-ring-selected] {
    position: absolute;
    pointer-events: none;
    box-sizing: border-box;
    z-index: 20;
    background: transparent;
    border: 2px dotted var(--_annotation-accent);
    border-style: dotted;
    border-radius: var(--radius, 6px);
  }

  /* Label chip. */
  [data-annotation-chip] {
    position: absolute;
    pointer-events: none;
    z-index: 30;
  }
  [data-annotation-chip] > span {
    display: inline-block;
    max-width: 280px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    background: var(--_annotation-surface);
    color: var(--_annotation-text);
    border: 1px solid var(--_annotation-border);
    border-radius: 6px;
    padding: 2px 6px;
    font-size: 11px;
    line-height: 1.5;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  }

  /* Composer popover — solid opaque surface, never host-CSS-dependent. */
  [data-annotation-composer] {
    position: absolute;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-sizing: border-box;
    width: 360px;
    max-width: 90%;
    padding: 12px;
    background: var(--_annotation-surface);
    color: var(--_annotation-text);
    border: 1px solid var(--_annotation-border);
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    font-size: 13px;
    text-align: left;
  }
  [data-annotation-composer-header] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  [data-annotation-composer-label] {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11px;
    font-weight: 500;
    color: var(--_annotation-muted);
  }
  [data-annotation-scopes] {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px;
    min-width: 0;
    font-size: 11px;
    color: var(--_annotation-muted);
  }
  [data-annotation-scope] {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    background: transparent;
    border: none;
    padding: 1px 4px;
    border-radius: 4px;
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    color: var(--_annotation-muted);
    cursor: pointer;
  }
  [data-annotation-scope]:hover {
    color: var(--_annotation-text);
    background: color-mix(in srgb, var(--_annotation-accent) 8%, transparent);
  }
  [data-annotation-scope][aria-pressed="true"] {
    color: var(--_annotation-accent);
    background: color-mix(in srgb, var(--_annotation-accent) 10%, transparent);
    cursor: default;
  }
  [data-annotation-composer] textarea {
    box-sizing: border-box;
    width: 100%;
    min-height: 80px;
    padding: 8px 10px;
    background: var(--_annotation-surface);
    color: var(--_annotation-text);
    border: 1px solid var(--_annotation-border);
    border-radius: 6px;
    font: inherit;
    font-size: 13px;
    resize: none;
  }
  [data-annotation-composer] textarea::placeholder {
    color: var(--_annotation-muted);
  }
  [data-annotation-composer] [data-slot="button"] {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
  }
  [data-annotation-composer] [data-slot="button"][data-variant="default"] {
    background: var(--_annotation-accent);
    color: #ffffff;
    padding: 6px 12px;
  }
  [data-annotation-composer] [data-slot="button"][data-variant="ghost"] {
    background: transparent;
    color: var(--_annotation-muted);
    padding: 4px 6px;
  }
  [data-annotation-composer] [data-slot="button"]:disabled {
    opacity: 0.5;
    cursor: default;
    pointer-events: none;
  }
  [data-annotation-composer] svg {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }
  [data-annotation-composer-intent] {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    color: var(--_annotation-muted);
    border: 1px solid var(--_annotation-border);
    border-radius: 6px;
    padding: 4px 8px;
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }
  [data-annotation-composer-intent][aria-pressed="true"] {
    color: var(--_annotation-accent);
    border-color: var(--_annotation-accent);
    background: color-mix(in srgb, var(--_annotation-accent) 10%, transparent);
  }
  [data-annotation-composer-error] {
    font-size: 11px;
    color: var(--_annotation-danger);
  }
  [data-annotation-composer-footer] {
    display: flex;
    justify-content: flex-end;
  }
`;
