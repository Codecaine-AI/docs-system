# Node view timing results

`tests/timing.spec.ts`, 2026-12-02, dev-01 (16 cores), Chromium 1248 headless. One React-hosted editor (`useEditor`) holds all three node types, with the same shape: a `label` attr shown in a span, and a button with its own count. Each phase uses 100 nodes. Each run is a separate Playwright run: 1 warm-up iteration per side, then 5 iterations with the side order alternated, and the median of the 5. The table gives the median of the 3 run medians.

| Phase | ReactNodeViewRenderer | EffectUiNodeView | Plain DOM | Effect UI against React | Bar (within 10% or 1 ms) |
|---|---|---|---|---|---|
| start | 25.2 ms | 6.4 ms | 1.9 ms | 18.8 ms faster | pass |
| update | 15.5 ms | 2.2 ms | 1.0 ms | 13.3 ms faster | pass |
| unmount | 1.2 ms | 1.8 ms | 0.3 ms | 0.6 ms slower | pass (within 1 ms) |

Per run, React against Effect UI, in ms:

| Run | 1-min load | start | update | unmount |
|---|---|---|---|---|
| 1 | 4.13 | 23.6 / 6.4 | 16.0 / 3.2 | 1.2 / 1.7 |
| 2 | 4.13 | 28.7 / 8.4 | 15.3 / 2.2 | 1.7 / 2.3 |
| 3 | 4.40 | 25.2 / 5.9 | 15.5 / 2.1 | 1.2 / 1.8 |

What each phase waits for:

- start: one transaction inserts 100 nodes, and every label shows its text.
- update: one transaction sets `label` on all 100 nodes, and every label shows the new text.
- unmount: one transaction deletes all 100 nodes, and every view is destroyed. For React, every node view's `destroy` has run. For Effect UI, every Mount Scope has closed.

The wait loop yields through a MessageChannel, so it adds no timer clamp. Effect UI passes every phase, so no fix was made. Its unmount includes closing 100 Scopes, which React's has no equivalent of.
