import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { Queue, initial } from "./_components/Queue"
import { Results } from "./progress"

const root = document.getElementById("root")!
const hosted = root.dataset.sync === "hub"
document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"

const start = Effect.gen(function* () {
  const receipts = hosted ? yield* Effect.tryPromise(async () => {
    const response = await fetch("/api/reviews", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000) })
    if (!response.ok) throw Error("No receipts")
    return Schema.decodeUnknownSync(Results)(await response.json()).receipts
  }) : []
  const state = yield* Effect.try(() => initial(receipts, hosted))
  root.replaceChildren()
  return yield* Layer.launch(BrowserHost.mount(Queue, state, root))
})

Effect.runFork(start.pipe(Effect.catch(() => Effect.sync(() => {
  root.textContent = "Could not load saved reviews. Refresh to try again. Your drafts have not changed."
}))))
