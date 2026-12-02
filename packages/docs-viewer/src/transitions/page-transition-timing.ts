// The DOM half of PageTransition: read the host's timing and run one fade.
// No @effect/ui import: the RunPageTransition mount (PageTransition.ts) calls it.

/** Shared by full pages and previews. Hosts style it through inherited CSS variables. */
export function pageTransitionTiming(element: HTMLElement) {
  const view = element.ownerDocument.defaultView ?? window;
  const css = view.getComputedStyle(element);
  const disabled = css.getPropertyValue("--docs-page-transition-type").trim() === "none"
    || view.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const duration = (name: string, fallback: number) => {
    const raw = css.getPropertyValue(name).trim();
    const value = Number.parseFloat(raw);
    return disabled ? 0 : Number.isFinite(value)
      ? Math.min(800, Math.max(0, value * (raw.endsWith("ms") ? 1 : raw.endsWith("s") ? 1000 : 1)))
      : fallback;
  };
  return { out: duration("--docs-page-fade-out", 80), in: duration("--docs-page-fade-in", 120) };
}

/**
 * Starts the fade out (`"out"`) or in (`"in"`) of `node` and calls `done` when
 * it ends, at once when the duration is 0 or the browser cannot animate.
 * Returns the cancel: a cancelled fade never calls `done`.
 */
export function runPageFade(node: HTMLElement, direction: "out" | "in", done: () => void): () => void {
  const css = (node.ownerDocument.defaultView ?? window).getComputedStyle(node);
  const duration = pageTransitionTiming(node)[direction];
  const easing = css.getPropertyValue(direction === "out" ? "--ds-motion-easing-decelerate" : "--ds-motion-easing-standard").trim();
  const timing = { duration, ...(easing ? { easing } : {}) };
  const animation = duration && node.animate
    ? direction === "out"
      ? node.animate([{ opacity: css.opacity || 1 }, { opacity: 0 }], { ...timing, fill: "forwards" })
      : node.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, fill: "both" })
    : null;
  let cancelled = false;
  const finish = () => { if (!cancelled) done(); };
  if (animation) void animation.finished.then(finish, finish);
  else finish();
  return () => { cancelled = true; animation?.cancel(); };
}

/**
 * Keeps the outgoing page's nodes on screen while it fades. PageTransition
 * stops placing its content when the page key changes, so the renderer
 * removes the old page's nodes; this puts those nodes back (inert, under the
 * root's `inert`) until new content arrives, then drops them. It watches only
 * the root's own children, so edits inside a page cost nothing.
 */
export function keepOutgoingNodes(root: HTMLElement): () => void {
  let last: Array<ChildNode> = Array.from(root.childNodes);
  let outgoing: Array<ChildNode> = [];
  const isContent = (node: ChildNode) => node.nodeType !== Node.COMMENT_NODE;
  const observer = new MutationObserver(() => {
    const now = Array.from(root.childNodes);
    const fresh = now.filter((node) => isContent(node) && !outgoing.includes(node));
    if (fresh.length > 0 && outgoing.length > 0) {
      // New content placed: the outgoing page goes.
      for (const node of outgoing) node.remove();
      outgoing = [];
    } else if (fresh.length === 0 && outgoing.length === 0 && root.inert) {
      // The content was taken away while the root is not current: keep the old page.
      const removed = last.filter((node) => isContent(node) && node.parentNode === null);
      if (removed.length > 0) {
        outgoing = removed;
        root.append(...removed);
      }
    }
    last = Array.from(root.childNodes);
    observer.takeRecords();
  });
  observer.observe(root, { childList: true });
  return () => {
    observer.disconnect();
    for (const node of outgoing) node.remove();
  };
}
