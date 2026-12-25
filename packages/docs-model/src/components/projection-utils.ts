"use client";

import type { DocBlock } from "../doc-schema";

export function stringProp(block: DocBlock, key: string): string | undefined {
  const value = block.props[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function numberProp(block: DocBlock, key: string): number | undefined {
  const value = block.props[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** `body` verbatim in a fence longer than each backtick run it holds, so no line of it closes the fence. */
export function fencedBlock(info: string, body: string): string {
  const fence = "`".repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length + 1)));
  return `${fence}${info}\n${body}\n${fence}`;
}

export function blockquotePrefix(text: string): string {
  if (!text) return ">";
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}
