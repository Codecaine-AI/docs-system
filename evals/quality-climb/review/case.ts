import type { DocBlock } from "@codecaine-ai/docs-model"

export interface Fragment {
  type: DocBlock["type"]
  props: DocBlock["props"]
  text?: string
  spans?: NonNullable<DocBlock["text"]>
  asset?: unknown
  children?: Fragment[]
  anchor?: string
  newPage?: boolean
  to?: string
  pageRef?: string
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

// These links address a heading inside one option, never a network resource.
export const section = (anchor: string, title: string, newPage = false): Fragment =>
  ({ ...h(title), anchor, newPage })
export const jump = (label: string, to: string): Fragment => ({ ...p(label), to })
// A reference to another document within this version of the guide.
export const pageLink = (label: string, pageRef: string): Fragment => ({ ...p(label), pageRef })
