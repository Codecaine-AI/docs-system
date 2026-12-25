import { hasRangeSelection, readCaretOffset } from "./caret";
import { pathFromLineElement, resolveLineHit, type LineHit } from "./line-hit";
import {
  extendRangeHead,
  neighborPath,
  planRemoveRange,
  rangePaths,
  serializeRange,
  type LineRange,
} from "./line-range";
import {
  noteMarkerTyped,
  plainOffsetToRawOffset,
  planFirstStep,
  planIndent,
  planOutdent,
  planRemoveEmpty,
  planSetKind,
  planSetText,
  planSetTrace,
  planSplit,
  readStepsFromProps,
  runOutlineActions,
  samePath,
  stepAt,
  traceMarkerTyped,
  type CaretTarget,
  type LineState,
  type OutlinePlan,
  type StepPath,
} from "./outline-edit";

/** Same debounce the structured table's cells use, so auto-save catches mid-typing changes. */
const COMMIT_DEBOUNCE_MS = 300;

/** What the last render drew: the committed props, and the caret line or the line range. */
export type OutlineEditingState = {
  readonly blockProps: Record<string, unknown>;
  readonly focusedPath: StepPath | null;
  readonly range: LineRange | null;
  /** Counts the undos and redos asked for in the outline. */
  readonly historyRevision: number;
};

/**
 * What the editing surface reports to the node view. Each is a fact about
 * what the user did; the node view's `update` decides what it means.
 */
export interface OutlineEditingReports {
  /** A plan's actions folded into new props, and where the caret goes. */
  readonly committed: (blockProps: Record<string, unknown>, caret: CaretTarget | "keep" | "clear") => void;
  /** The caret went to a line: a click, a range collapsing. */
  readonly focusedLine: (path: StepPath, offset: number | "end") => void;
  /** Whole lines are selected, from `anchor` to `head`. */
  readonly selectedLines: (range: LineRange) => void;
  /** The line range ended: a click away, a removal, a range the tree lost. */
  readonly clearedRange: () => void;
  /** The island of `path` lost focus. */
  readonly blurredLine: (path: StepPath) => void;
  /** Escape in a line or a range: leave it, and give the outer editor focus. */
  readonly pressedEscape: () => void;
  /** Mod-Z, Mod-Shift-Z or Mod-Y: the outer editor's history. */
  readonly pressedHistoryKey: (action: "undo" | "redo") => void;
  /** An outside edit invalidated keystrokes that were waiting for the debounce. */
  readonly droppedStaleText: () => void;
}

/**
 * The event a focused island fires once its mount has put the caret where a
 * request asked (StepLine.ts). It ends the wait for that island.
 */
export const CARET_PLACED_EVENT = "process-outline-caret-placed";

/** How long keys wait for the island a caret request names, before they are dropped. */
const AWAIT_ISLAND_MS = 1000;

type QueuedKey = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean };

const EDITING_LINE = '[data-process-outline-step-editing="true"]';
const RANGE_HOLDER = "[data-process-outline-range]";

/**
 * In-place editing of a process outline, on the node view's root element:
 * every listener the React node view had, as plain DOM listeners. The node
 * view's `EditOutline` mount attaches it, feeds it each render's state
 * through `rendered`, and turns its reports into messages.
 *
 * Keys (all on the focused line):
 *
 * | Key                    | Effect                                            |
 * | ---------------------- | ------------------------------------------------- |
 * | typing                 | debounced `setStepText`                           |
 * | Enter                  | split at the caret into a new SIBLING below       |
 * | Tab                    | indent — last child of the previous sibling       |
 * | Shift+Tab              | outdent — next sibling of the parent              |
 * | Backspace at start     | note -> step; else delete the step if it's empty  |
 * | `> ` typed at start    | step -> note (the block's own note notation)      |
 * | `=> ` typed at start   | mark the step as a trace event                    |
 * | Escape                 | commit and leave the line                         |
 * | Mod-Z / Mod-Shift-Z    | commit, then the OUTER editor's history           |
 * | Shift+Up / Shift+Down  | grow a LINE RANGE out of the caret                |
 *
 * POINTING is handled for the WHOLE block in one capture-phase listener, not
 * per line, because the block is a ProseMirror ATOM: every pixel a click can
 * land on that does not put a caret somewhere is a pixel where ProseMirror
 * selects the entire outline instead, and the block-selection wash then
 * paints over it. The listener stops every such mousedown before it reaches
 * ProseMirror's own listener on the editor root.
 *
 * | Pointer                | Effect                                            |
 * | ---------------------- | ------------------------------------------------- |
 * | click a line's text    | caret on the clicked character                    |
 * | click past a line's end| caret at end of that line                         |
 * | click a gap / the rail | caret on the nearest line (never a block select)  |
 * | drag across lines      | a LINE RANGE — per-line highlight, not a wash     |
 * | Shift+click            | extend the range to the clicked line              |
 *
 * A line range answers to Copy (the block's own `-> `/`> `/`=> ` notation),
 * Cut, Delete/Backspace, Shift+Arrow to grow, Arrow to collapse back to a
 * caret, and Escape / a click away to clear. Its keys and clipboard land on
 * the hidden focused holder the node view draws.
 *
 * Every edit is a plan of TYPED COMPONENT ACTIONS run through the registry
 * exactly as the `outline_*` tools run them (outline-edit.ts). A plan the
 * actions refuse is dropped: the keystroke does nothing. The folded result of
 * a plan is reported once, and the node view writes it as ONE attr update.
 *
 * Nothing here runs an Effect: a keystroke costs what it cost in React.
 */
export function attachOutlineEditing(
  root: HTMLElement,
  initial: OutlineEditingState,
  report: OutlineEditingReports,
): {
  readonly rendered: (state: OutlineEditingState) => void;
  /** The freshest props, pending text folded in, when the doc (`current`) does not have them yet. */
  readonly takePending: (current: unknown) => Record<string, unknown> | null;
  readonly detach: () => void;
} {
  const doc = root.ownerDocument;
  const view = doc.defaultView;

  /** The last render's state. */
  let rendered = initial;
  /** The props the last render drew, by identity. */
  let attrProps = initial.blockProps;
  /**
   * Freshest committed props: moved forward synchronously by each commit, so a
   * debounced text flush and the structural key that follows it compose
   * instead of the second dropping the first.
   */
  let props = initial.blockProps;
  /**
   * The props objects reported but not yet drawn, oldest first. Props that
   * come back as one of these are this view's own edit echoing through the
   * editor; anything else moved the tree from OUTSIDE.
   */
  let inFlight: Array<Record<string, unknown>> = [];
  /** Mirrors the range for the listeners, ahead of the render that draws it. */
  let range: LineRange | null = initial.range;
  let pendingText: { path: StepPath; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The line a drag started on; null when no button is down. */
  let dragAnchor: StepPath | null = null;
  /** Removes the in-flight drag's window listeners. */
  let endDrag: (() => void) | null = null;
  /** Removes the click-away listener of a live range. */
  let endAway: (() => void) | null = null;
  /**
   * The line a caret request named, until its island has the caret. The
   * island draws on the next render, a task later, so keys typed in between
   * (Enter, then the next word) wait in `queued` and replay into it.
   */
  let awaiting: StepPath | null = null;
  let queued: QueuedKey[] = [];
  let awaitTimer: ReturnType<typeof setTimeout> | null = null;

  const steps = () => readStepsFromProps(props);

  const clearPending = () => {
    pendingText = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  // While a caret request waits for its island, every key is held at the
  // document, in the capture phase, before the old island or the editor can
  // take it.
  const onAwaitedKey = (event: KeyboardEvent) => {
    if (awaiting === null) return;
    event.preventDefault();
    event.stopPropagation();
    queued.push({ key: event.key, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey });
  };

  const stopAwaiting = () => {
    if (awaiting === null) return;
    awaiting = null;
    doc.removeEventListener("keydown", onAwaitedKey, true);
    if (awaitTimer !== null) {
      clearTimeout(awaitTimer);
      awaitTimer = null;
    }
  };

  const awaitIsland = (path: StepPath) => {
    if (awaiting === null) doc.addEventListener("keydown", onAwaitedKey, true);
    awaiting = path;
    if (awaitTimer !== null) clearTimeout(awaitTimer);
    // An island that never comes (a request the render dropped) must not hold keys forever.
    awaitTimer = setTimeout(() => {
      awaitTimer = null;
      queued = [];
      stopAwaiting();
    }, AWAIT_ISLAND_MS);
  };

  /**
   * Replays the held keys into the island that now has the caret, as the
   * browser would have: each goes through the key handling first, and a key
   * nothing handled does its default (a character, Backspace, Delete, a caret
   * move). A key that asks for the caret on another line waits again.
   */
  const replayQueued = (element: HTMLElement) => {
    while (queued.length > 0 && awaiting === null) {
      const held = queued.shift()!;
      const event = new KeyboardEvent("keydown", { ...held, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      if (event.defaultPrevented) continue;
      const selection = view?.getSelection?.() as (Selection & { modify?: (alter: string, direction: string, granularity: string) => void }) | null | undefined;
      if (held.key.length === 1 && !held.ctrlKey && !held.metaKey) doc.execCommand("insertText", false, held.key);
      else if (held.key === "Backspace") doc.execCommand("delete");
      else if (held.key === "Delete") doc.execCommand("forwardDelete");
      else if (held.key === "ArrowLeft") selection?.modify?.("move", "backward", "character");
      else if (held.key === "ArrowRight") selection?.modify?.("move", "forward", "character");
      else if (held.key === "Home") selection?.modify?.("move", "backward", "lineboundary");
      else if (held.key === "End") selection?.modify?.("move", "forward", "lineboundary");
    }
  };

  const onCaretPlaced = (event: Event) => {
    const line = lineOf(event.target);
    if (!line || awaiting === null || !samePath(line.path, awaiting)) return;
    stopAwaiting();
    replayQueued(line.element);
  };

  /**
   * The single commit funnel. Folds the plan's actions over the freshest
   * props and reports the result. Returns false when the plan was blocked or
   * an action refused it — callers use that to fall back (a blocked `> `
   * conversion leaves the marker as literal text).
   */
  const commit = (plan: OutlinePlan | null): boolean => {
    if (!plan) return false;
    clearPending();
    const result = runOutlineActions(props, plan.actions);
    if (!result.ok) return false;
    props = result.props;
    inFlight.push(result.props);
    if (plan.caret === "clear") stopAwaiting();
    else if (plan.caret !== "keep") awaitIsland(plan.caret.path);
    report.committed(result.props, plan.caret);
    return true;
  };

  const flushPendingText = () => {
    const pending = pendingText;
    if (!pending) return;
    clearPending();
    commit(planSetText(steps(), pending.path, pending.text));
  };

  const scheduleTextCommit = (path: StepPath, text: string) => {
    clearPending();
    pendingText = { path, text };
    timer = setTimeout(() => {
      timer = null;
      flushPendingText();
    }, COMMIT_DEBOUNCE_MS);
  };

  const requestFocus = (path: StepPath, offset: number | "end") => {
    flushPendingText();
    awaitIsland(path);
    report.focusedLine(path, offset);
  };

  /* ------------------------------------------------------------ pointing -- */

  const clearRange = () => {
    if (range === null && rendered.range === null) return;
    range = null;
    report.clearedRange();
  };

  /** Put the caret where the pointer landed; a caret always replaces a range. */
  const focusHit = (hit: LineHit) => {
    range = null;
    const step = stepAt(steps(), hit.path);
    // The hit offset counts RENDERED characters (the line was showing chips);
    // the island shows raw text, so the backticks have to be counted back in.
    const offset = hit.offset === "end" || !step ? "end" : plainOffsetToRawOffset(step.text, hit.offset);
    requestFocus(hit.path, offset);
  };

  /**
   * Switch from "editing one line" to "selecting whole lines". The line island
   * goes away, so its pending text is flushed first — a range delete must not
   * resurrect keystrokes typed into a line it is about to remove.
   */
  const startRange = (anchor: StepPath, head: StepPath) => {
    flushPendingText();
    stopAwaiting();
    queued = [];
    range = { anchor, head };
    report.selectedLines(range);
  };

  /**
   * Track the pointer for as long as the button is down. Staying inside the
   * line the drag started on is a plain TEXT selection (the browser's own,
   * inside the island); the moment the pointer reaches another line it becomes
   * a line range, and it keeps following the pointer from there.
   */
  const beginDrag = (anchor: StepPath | null) => {
    endDrag?.();
    if (!anchor || !view) return;
    dragAnchor = anchor;
    const onMove = (event: MouseEvent) => {
      const anchorPath = dragAnchor;
      if (!anchorPath) return;
      const hit = resolveLineHit(root, event.target as Element | null, event.clientX, event.clientY);
      if (!hit) return;
      if (range === null && samePath(hit.path, anchorPath)) return;
      if (range && samePath(range.head, hit.path)) return;
      startRange(anchorPath, hit.path);
    };
    const onUp = () => {
      dragAnchor = null;
      endDrag = null;
      view.removeEventListener("mousemove", onMove);
      view.removeEventListener("mouseup", onUp);
    };
    endDrag = onUp;
    view.addEventListener("mousemove", onMove);
    view.addEventListener("mouseup", onUp);
  };

  /**
   * The block's ONE pointer entry point, in the CAPTURE phase on the node
   * view's root, so it runs before ProseMirror's own mousedown listener on the
   * editor root and can stop the event from ever reaching it. No click inside
   * the outline reaches ProseMirror, and every one of them lands a caret or a
   * range.
   */
  const onMouseDownCapture = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    // An empty outline needs one way in: the placeholder seeds the first root
    // step and drops the caret into it.
    if (target.closest("[data-process-outline-seed]")) {
      event.preventDefault();
      commit(planFirstStep());
      return;
    }
    const hit = resolveLineHit(root, target, event.clientX, event.clientY);
    const anchor = range?.anchor ?? rendered.focusedPath;
    if (event.shiftKey && anchor && hit) {
      event.preventDefault();
      event.stopPropagation();
      startRange(anchor, hit.path);
      return;
    }
    // Inside the line that already has the caret: leave the browser alone, so
    // selecting part of a line's text still works. Only a drag that LEAVES the
    // line turns into a range.
    if (target.closest(EDITING_LINE)) {
      beginDrag(hit?.path ?? rendered.focusedPath);
      return;
    }
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    focusHit(hit);
    beginDrag(hit.path);
  };

  /** The island's own presses stop at the block: editor-level listeners above it must not see them. */
  const onMouseDown = (event: MouseEvent) => {
    if ((event.target as HTMLElement | null)?.closest?.(EDITING_LINE)) event.stopPropagation();
  };

  /* ------------------------------------------------------- line ranges --- */

  // Clicking anywhere OUTSIDE the block drops the range. Capture phase, and on
  // the document, because the click may land on something that never takes
  // focus (a page margin) and so would never blur the holder.
  const syncAway = () => {
    if (rendered.range !== null && endAway === null) {
      const onAway = (event: Event) => {
        if (!root.contains(event.target as Node)) clearRange();
      };
      doc.addEventListener("mousedown", onAway, true);
      endAway = () => {
        doc.removeEventListener("mousedown", onAway, true);
        endAway = null;
      };
    } else if (rendered.range === null) {
      endAway?.();
    }
  };

  /** Copy/Cut over a range: the block's own notation, written explicitly. */
  const writeRangeToClipboard = (event: ClipboardEvent): boolean => {
    if (!range) return false;
    const text = serializeRange(steps(), range);
    event.preventDefault();
    event.clipboardData?.setData("text/plain", text);
    return true;
  };

  const removeRange = () => {
    if (!range) return;
    const plan = planRemoveRange(steps(), range);
    clearRange();
    commit(plan);
  };

  /** Collapse a range back to a caret at one of its ends. */
  const collapseRange = (edge: "start" | "end") => {
    const paths = rangePaths(readStepsFromProps(rendered.blockProps), range);
    const path = edge === "start" ? paths[0] : paths[paths.length - 1];
    range = null;
    if (path) requestFocus(path, "end");
    else report.clearedRange();
  };

  const onRangeKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (!range) return;
    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase();
      // Copy and Cut ride the browser's own events (handled below); undo/redo
      // leave the selection and hand over to the outer editor's history.
      if (key === "z" || key === "y") {
        event.preventDefault();
        range = null;
        report.pressedHistoryKey(key === "y" || event.shiftKey ? "redo" : "undo");
      }
      return;
    }
    switch (event.key) {
      case "Escape": {
        event.preventDefault();
        range = null;
        report.pressedEscape();
        return;
      }
      case "Backspace":
      case "Delete": {
        event.preventDefault();
        removeRange();
        return;
      }
      case "ArrowUp":
      case "ArrowDown": {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        if (event.shiftKey) {
          const grown = extendRangeHead(steps(), range, delta);
          if (grown) {
            range = grown;
            report.selectedLines(grown);
          }
          return;
        }
        collapseRange(delta === 1 ? "end" : "start");
        return;
      }
      default:
        // The holder is a clipboard target, never a text field: anything that
        // would type into it is dropped.
        if (event.key.length === 1 || event.key === "Enter" || event.key === "Tab") event.preventDefault();
    }
  };

  /* ------------------------------------------------------------- a line --- */

  const onLineInput = (path: StepPath, element: HTMLElement) => {
    const text = element.textContent ?? "";
    const current = steps();
    const step = stepAt(current, path);
    if (step && step.kind !== "note") {
      const line: LineState = { text, caret: readCaretOffset(element) };
      // `=> ` is checked FIRST: `> ` is its suffix, and a step typed as
      // `=> foo` must become a trace step, never a note called "> foo".
      const traced = traceMarkerTyped(line);
      if (traced && commit(planSetTrace(current, path, true, traced))) return;
      const stripped = noteMarkerTyped(line);
      // A step that owns children can't become a note (notes are leaves), so
      // the conversion is refused and the marker just stays as typed text.
      if (stripped && commit(planSetKind(current, path, "note", stripped))) return;
    }
    scheduleTextCommit(path, text);
  };

  const onLineKeyDown = (path: StepPath, element: HTMLElement, event: KeyboardEvent) => {
    const line: LineState = { text: element.textContent ?? "", caret: readCaretOffset(element) };
    const current = steps();

    if (event.metaKey || event.ctrlKey) {
      const key = event.key.toLowerCase();
      if (key === "z" || key === "y") {
        event.preventDefault();
        commit(planSetText(current, path, line.text));
        report.pressedHistoryKey(key === "y" || event.shiftKey ? "redo" : "undo");
      }
      return;
    }

    // Shift+Arrow leaves single-line editing and starts selecting WHOLE lines,
    // anchored on the line the caret is in — the keyboard twin of dragging.
    if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      commit(planSetText(current, path, line.text));
      const next = neighborPath(steps(), path, delta);
      startRange(path, next ?? path);
      return;
    }

    switch (event.key) {
      case "Enter": {
        event.preventDefault();
        commit(planSplit(current, path, line));
        return;
      }
      case "Tab": {
        event.preventDefault();
        commit(event.shiftKey ? planOutdent(current, path, line) : planIndent(current, path, line));
        return;
      }
      case "Backspace": {
        if (line.caret !== 0 || hasRangeSelection(element)) return;
        const step = stepAt(current, path);
        // At the start of a note, Backspace peels the note marker off first
        // (note -> step); a second Backspace then deletes the now-empty step,
        // so the two conversions and the delete stack the way they do in any
        // block editor.
        if (step?.kind === "note") {
          event.preventDefault();
          commit(planSetKind(current, path, "step", line));
          return;
        }
        // Backspace peels the trace mark off the same way it peels a note
        // marker: the mark is notation, so deleting it is deleting the `=>`.
        if (step?.trace) {
          event.preventDefault();
          commit(planSetTrace(current, path, false, line));
          return;
        }
        if (line.text.length === 0) {
          event.preventDefault();
          commit(planRemoveEmpty(current, path));
        }
        return;
      }
      case "Escape": {
        event.preventDefault();
        commit(planSetText(current, path, line.text));
        report.pressedEscape();
        element.blur();
        return;
      }
      default:
    }
  };

  const onLineBlur = (path: StepPath, element: HTMLElement) => {
    flushPendingText();
    // An island the render replaced (a line that moved under a note card, a
    // split) is not a line the user left.
    if (element.isConnected) report.blurredLine(path);
  };

  /* --------------------------------------------------------- dispatching -- */

  const lineOf = (target: EventTarget | null): { path: StepPath; element: HTMLElement } | null => {
    const element = target instanceof Element ? target.closest<HTMLElement>(EDITING_LINE) : null;
    const path = pathFromLineElement(element);
    return element && path ? { path, element } : null;
  };
  const isHolder = (target: EventTarget | null) => target instanceof Element && target.matches(RANGE_HOLDER);

  // Keystrokes and pastes stop at the block: the outer ProseMirror never sees
  // them (the node view's stopEvent), and editor-level window listeners above
  // the block (slash menu, drag-select) must not either.
  const onKeyDown = (event: KeyboardEvent) => {
    if (isHolder(event.target)) return onRangeKeyDown(event);
    const line = lineOf(event.target);
    if (!line) return;
    event.stopPropagation();
    onLineKeyDown(line.path, line.element, event);
  };
  const onInput = (event: Event) => {
    const line = lineOf(event.target);
    if (line) onLineInput(line.path, line.element);
  };
  const onPaste = (event: ClipboardEvent) => {
    if (isHolder(event.target)) {
      event.stopPropagation();
      event.preventDefault();
    } else if (lineOf(event.target)) {
      event.stopPropagation();
    }
  };
  const onCopy = (event: ClipboardEvent) => {
    if (!isHolder(event.target)) return;
    event.stopPropagation();
    writeRangeToClipboard(event);
  };
  const onCut = (event: ClipboardEvent) => {
    if (!isHolder(event.target)) return;
    event.stopPropagation();
    if (writeRangeToClipboard(event)) removeRange();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (isHolder(event.target)) {
      // Focus moving to something else on the page ends the selection;
      // the WINDOW losing focus (relatedTarget null) does not.
      const next = event.relatedTarget as Node | null;
      if (next && !root.contains(next)) clearRange();
      return;
    }
    const line = lineOf(event.target);
    if (line) onLineBlur(line.path, line.element);
  };

  root.addEventListener("mousedown", onMouseDownCapture, true);
  root.addEventListener("mousedown", onMouseDown);
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("input", onInput);
  root.addEventListener("paste", onPaste);
  root.addEventListener("copy", onCopy);
  root.addEventListener("cut", onCut);
  root.addEventListener("focusout", onFocusOut);
  root.addEventListener(CARET_PLACED_EVENT, onCaretPlaced);
  syncAway();

  return {
    rendered: (state) => {
      // An edit and its undo can both land before a render, which then draws the same props again.
      const undone = inFlight.length > 0 && state.historyRevision !== rendered.historyRevision;
      if (state.blockProps !== attrProps || undone) {
        attrProps = state.blockProps;
        const echo = inFlight.indexOf(state.blockProps);
        if (echo !== -1) {
          // This view's own edit came back: the ones before it are drawn over.
          inFlight = inFlight.slice(echo + 1);
        } else {
          // An outside edit landed — an undo, an agent edit over SSE, a
          // collaborator. Debounced text still in flight was typed against a
          // tree that no longer exists, so flushing it would silently clobber
          // the new one. Drop it; the island adopts the incoming text instead.
          // So does an island whose own edit was undone before it was drawn.
          const stale = pendingText !== null || inFlight.length > 0;
          inFlight = [];
          props = state.blockProps;
          clearPending();
          if (stale) report.droppedStaleText();
        }
      }
      rendered = state;
      range = state.range;
      syncAway();
      // A range aimed at steps that no longer exist (an undo, an agent edit)
      // is gone, not stale.
      if (state.range && rangePaths(readStepsFromProps(state.blockProps), state.range).length === 0) clearRange();
    },
    takePending: (current) => {
      // An outside edit that is not drawn yet: `rendered` is about to drop the pending text.
      if (current !== attrProps && !inFlight.some((own) => own === current)) return null;
      const plan = pendingText && planSetText(steps(), pendingText.path, pendingText.text);
      clearPending();
      const result = plan ? runOutlineActions(props, plan.actions) : null;
      if (result?.ok) {
        props = result.props;
        inFlight.push(props);
      }
      return props === current ? null : props;
    },
    detach: () => {
      clearPending();
      stopAwaiting();
      endDrag?.();
      endAway?.();
      root.removeEventListener("mousedown", onMouseDownCapture, true);
      root.removeEventListener("mousedown", onMouseDown);
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("input", onInput);
      root.removeEventListener("paste", onPaste);
      root.removeEventListener("copy", onCopy);
      root.removeEventListener("cut", onCut);
      root.removeEventListener("focusout", onFocusOut);
      root.removeEventListener(CARET_PLACED_EVENT, onCaretPlaced);
    },
  };
}
