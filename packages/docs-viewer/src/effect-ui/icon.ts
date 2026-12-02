import type { Html } from "@effect/ui/html"

/** One shape of an icon: its SVG tag and attributes. */
export type IconShape = readonly [tag: string, attrs: Readonly<Record<string, string>>]

/** What an icon call takes: DOM attributes for the `<svg>`, and `size` for its width and height. A number becomes its text. */
export type IconAttrs = Readonly<Record<string, string | number | undefined>>

const DEFAULTS = {
  xmlns: "http://www.w3.org/2000/svg",
  width: "24",
  height: "24",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "2",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
} as const

// lucide-react's two class names for an icon: `lucide-maximize2 lucide-maximize-2` for
// "maximize-2", and one name when both are the same.
const pascalKebab = (name: string): string =>
  name
    .replace(/^([A-Z])|[\s-_]+(\w)/g, (_match, first: string | undefined, next: string | undefined) =>
      next ? next.toUpperCase() : (first ?? "").toLowerCase())
    .replace(/^./, (first) => first.toUpperCase())
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()

const hasA11y = (attrs: IconAttrs): boolean =>
  Object.keys(attrs).some((name) => name.startsWith("aria-") || name === "role" || name === "title")

/**
 * A lucide icon as a view function, with the `<svg>` that lucide-react
 * renders: the same default attributes, the `lucide lucide-<name>` classes
 * and `aria-hidden="true"` unless the caller sets an aria attribute, a role
 * or a title. `attrs` are DOM attribute names: `stroke-width`, not
 * `strokeWidth`, and `class`, not `className`.
 */
export const LucideIcon = (name: string, shapes: ReadonlyArray<IconShape>) => {
  const alias = pascalKebab(name)
  const classes = alias === name ? `lucide lucide-${name}` : `lucide lucide-${alias} lucide-${name}`
  return <M>(h: Html.H<M>, attrs: IconAttrs = {}) => {
    const { size, class: className, ...rest } = attrs
    const sized = size === undefined ? {} : { width: String(size), height: String(size) }
    const merged: Record<string, string | undefined> = {
      ...DEFAULTS,
      ...sized,
      class: className ? `${classes} ${className}` : classes,
      ...(hasA11y(rest) ? {} : { "aria-hidden": "true" }),
    }
    for (const [name, value] of Object.entries(rest)) merged[name] = value === undefined ? undefined : String(value)
    return h.svg.attrs(merged).children(shapes.map(([tag, shape], index) => h.el(tag).key(String(index)).attrs(shape)))
  }
}
