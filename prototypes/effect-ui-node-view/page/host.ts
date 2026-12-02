import { Layer, Logger, Metric } from "effect"
import { fiberMetrics } from "./probes.ts"

// What the editor host gives its node views: here, a logger the tests read, and the fiber probe.
export const logs: Array<{ level: string; message: unknown }> = []
const capture = Logger.make(({ logLevel, message }) => void logs.push({ level: logLevel, message }))
export const hostLayer = Layer.mergeAll(
  Logger.layer([capture]),
  Layer.succeed(Metric.FiberRuntimeMetrics, fiberMetrics)
)
