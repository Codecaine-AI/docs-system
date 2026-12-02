import { Layer, Logger, Metric } from "effect"
import { fiberMetrics } from "../../../effect-ui/testing/probes"

// What the editor host gives its node views in a browser check: a logger the test reads, and
// the fiber probe.
export const logs: Array<{ level: string; message: unknown }> = []
const capture = Logger.make(({ logLevel, message }) => void logs.push({ level: logLevel, message }))
export const hostLayer = Layer.mergeAll(
  Logger.layer([capture]),
  Layer.succeed(Metric.FiberRuntimeMetrics, fiberMetrics),
)

/** The minimal editor of a browser check: a document of paragraphs, with undo and redo unless turned off. */
export const baseKit = (options?: { readonly undoRedo?: false }) => ({
  blockquote: false,
  bold: false,
  bulletList: false,
  code: false,
  codeBlock: false,
  dropcursor: false,
  gapcursor: false,
  hardBreak: false,
  heading: false,
  horizontalRule: false,
  italic: false,
  link: false,
  listItem: false,
  listKeymap: false,
  orderedList: false,
  strike: false,
  trailingNode: false,
  underline: false,
  ...(options?.undoRedo === false ? { undoRedo: false as const } : {}),
} as const)
