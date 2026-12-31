// Only the move generator marks proposals whose inserts copy stored blocks.
// A private symbol keeps this out of the public staging API and request JSON.
export const movedBlockProps = Symbol("movedBlockProps");
