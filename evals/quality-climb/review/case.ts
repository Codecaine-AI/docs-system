import type { DocBlock } from "@codecaine-ai/docs-model"

export interface Fragment {
  type: DocBlock["type"]
  props: DocBlock["props"]
  text?: string
  asset?: unknown
  children?: Fragment[]
}

export interface Comparison {
  id: string
  title: string
  question: string
  A: Fragment[]
  B: Fragment[]
}

export const block = (type: Fragment["type"], props: Fragment["props"], text?: string, asset?: unknown): Fragment =>
  ({ type, props, ...(text === undefined ? {} : { text }), ...(asset === undefined ? {} : { asset }) })
export const p = (text: string) => block("paragraph", {}, text)
export const h = (text: string) => block("heading", { level: 2 }, text)
export const bullet = (text: string) => block("list-item", { ordered: false }, text)
export const group = (parent: Fragment, ...children: Fragment[]): Fragment => ({ ...parent, children })
export const table = (columns: string[], rows: string[][]) => block("structured-table", { columns, rows })
export const code = (text: string, language = "text") => block("code", { language }, text)
