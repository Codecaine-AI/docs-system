import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { CheckIcon, CopyIcon } from "../../effect-ui/icons";
import { CODE_COPY_BUTTON_CLASSES, CODE_COPY_ICON_CLASSES } from "./classes";

/** How long the "Copied" confirmation stays. */
const CONFIRM_MILLIS = 1500;

const CodeCopyButtonProps = Schema.Struct({
  /** The text the button writes: the surface's WYSIWYG source. */
  text: Schema.String,
});

const CodeCopyButtonModel = Schema.Struct({ copied: Schema.Boolean });

export const CodeCopyButtonMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededWriteClipboard: {},
  CompletedWaitBeforeReset: {},
});

/**
 * Writes the text to the clipboard. Where the Clipboard API is missing (e.g.
 * happy-dom), or the write fails, it does nothing.
 */
export const WriteClipboard = Command.make("WriteClipboard", { args: { text: Schema.String } }, ({ text }) => {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== "function") return Effect.succeed(Component.noop);
  return Effect.tryPromise(() => clipboard.writeText(text)).pipe(
    Effect.match({
      onSuccess: () => CodeCopyButtonMessage.SucceededWriteClipboard(),
      onFailure: () => Component.noop,
    }),
  );
});

/** Waits out the confirmation. A new copy restarts the wait. */
export const WaitBeforeReset = Command.make("WaitBeforeReset", { args: {}, mode: "switch" }, () =>
  Effect.sleep(CONFIRM_MILLIS).pipe(Effect.as(CodeCopyButtonMessage.CompletedWaitBeforeReset())));

const CodeCopyButtonDef = Html.component({
  name: "CodeCopyButton",
  props: CodeCopyButtonProps,
  model: CodeCopyButtonModel,
  message: CodeCopyButtonMessage,
});

/** Copy button: always visible, clipboard write with a 1.5s "Copied" confirmation. */
export const CodeCopyButton = CodeCopyButtonDef.make({
  init: () => ({ copied: false }),
  update: {
    ClickedCopy: ($) => $.run(WriteClipboard.make({ text: $.props.text })),
    SucceededWriteClipboard: ($) => $.evolve({ copied: true }).run(WaitBeforeReset.make()),
    CompletedWaitBeforeReset: ($) => $.evolve({ copied: false }),
  },
  view: (h, { copied }) =>
    h.button
      .attrs({ type: "button", "aria-label": "Copy code", title: "Copy code", "data-code-copy": "true" })
      .class(CODE_COPY_BUTTON_CLASSES)
      .on("click", CodeCopyButtonMessage.ClickedCopy())
      .children(
        copied
          ? CheckIcon(h, { "aria-hidden": "true", class: CODE_COPY_ICON_CLASSES })
          : CopyIcon(h, { "aria-hidden": "true", class: CODE_COPY_ICON_CLASSES }),
        h.span.attr("aria-live", "polite").children(copied ? "Copied" : ""),
      ),
});
