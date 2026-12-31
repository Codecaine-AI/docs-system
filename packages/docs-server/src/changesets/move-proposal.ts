// Moves and editor proposals can both contain copies of stored blocks.
// Only server code selects this schema. A JSON property cannot select it.
export const carriedBlockProps = Symbol("carriedBlockProps");
