// What the structured-table browser checks share: the page, and enough CSS for
// the furniture to take its place and size (the checks load no Tailwind).
import { join } from "node:path"
import { openBrowserCheck } from "../../../effect-ui/testing/browser-check"

const css = `body { font: 14px system-ui; margin: 40px; }
.ProseMirror { outline: none; padding: 30px; }
.relative { position: relative; } .absolute { position: absolute; }
.w-fit { width: fit-content; } .max-w-full { max-width: 100%; } .overflow-auto { overflow: auto; }
td, th { padding: 4px 12px; border: 1px solid #ccc; min-width: 60px; }
.h-4 { height: 16px; } .w-7 { width: 28px; } .h-7 { height: 28px; } .w-4 { width: 16px; }
.h-full { height: 100%; } .w-full { width: 100%; } .top-0 { top: 0; } .left-0 { left: 0; }
.-right-4\\.5 { right: -18px; } .-bottom-4\\.5 { bottom: -18px; }
[data-table-column-handle], [data-table-row-handle] { background: #ddd; z-index: 2; }
[data-table-handle-menu] { background: #fff; border: 1px solid #999; width: 176px; z-index: 10; }
[data-table-drop-indicator] { width: 3px; top: -4px; bottom: -4px; background: #2383e2; }`

export const openStructuredTableCheck = () =>
  openBrowserCheck({
    page: join(import.meta.dir, "structured-table.page.ts"),
    css,
    body: '<div id="root"></div><div id="block"></div>',
  })
