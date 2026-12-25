"use client";

import type { DocBlock, DocValidationIssue } from "../../doc-schema";
import type { ComponentActionResult } from "../types";
import { validateTreePath } from "./lib";
import { storedFileTreeEntries, type FileTreeEntry } from "./state";
import { Schema } from "effect"
import { invariant } from "../../lib/invariant";

const EntryLabel = Schema.Literals(["File-tree", "File-explorer"])
type EntryLabel = typeof EntryLabel.Type
// Port note (S-STRUCT): FileEntryUpdate stays a TypeScript type: it intersects `Pick<FileTreeEntry, "path">`, which is not a struct of this file.
type FileEntryUpdate = Pick<FileTreeEntry, "path"> & {
  newPath?: string;
  note?: FileTreeEntry["note"] | null;
  change?: FileTreeEntry["change"] | null;
  from?: FileTreeEntry["from"] | null;
  color?: FileTreeEntry["color"] | null;
};

export function addFileEntry(
  block: DocBlock,
  params: Pick<FileTreeEntry, "path" | "note" | "change" | "color">,
  label: EntryLabel,
): ComponentActionResult {
  const issues: DocValidationIssue[] = [];
  const { path, note, change, color } = params;
  validateTreePath(path, "path", issues);
  if (issues.length > 0) return { ok: false, issues };

  const entries = storedFileTreeEntries(block);
  if (entries.some((entry) => entry.path === path)) {
    return {
      ok: false,
      issues: [{ path: "$.params.path", message: `${label} entry "${path}" already exists.` }],
    };
  }
  const entry: FileTreeEntry = { path };
  if (note !== undefined) entry.note = note;
  if (change !== undefined) entry.change = change;
  if (color !== undefined) entry.color = color;
  return { ok: true, props: { entries: [...entries, entry] } };
}

export function removeFileEntry(
  block: DocBlock,
  params: Pick<FileTreeEntry, "path">,
  label: EntryLabel,
): ComponentActionResult {
  const { path } = params;
  const entries = storedFileTreeEntries(block);
  const index = entries.findIndex((entry) => entry.path === path);
  if (index === -1) {
    return {
      ok: false,
      issues: [{ path: "$.params.path", message: `${label} entry "${path}" does not exist.` }],
    };
  }
  return { ok: true, props: { entries: entries.filter((_, i) => i !== index) } };
}

export function updateFileEntry(
  block: DocBlock,
  params: FileEntryUpdate,
  label: EntryLabel,
): ComponentActionResult {
  const issues: DocValidationIssue[] = [];
  const { path, note, change, from, color, newPath } = params;
  if (newPath !== undefined) validateTreePath(newPath, "newPath", issues);
  if (issues.length > 0) return { ok: false, issues };

  const entries = storedFileTreeEntries(block);
  const index = entries.findIndex((entry) => entry.path === path);
  if (index === -1) {
    return {
      ok: false,
      issues: [{ path: "$.params.path", message: `${label} entry "${path}" does not exist.` }],
    };
  }
  if (
    newPath !== undefined &&
    newPath !== path &&
    entries.some((entry, i) => i !== index && entry.path === newPath)
  ) {
    return {
      ok: false,
      issues: [{ path: "$.params.newPath", message: `${label} entry "${newPath}" already exists.` }],
    };
  }

  const current = entries[index];
  invariant(current, `Entry index ${index} came from findIndex.`);
  const updated: FileTreeEntry = { ...current };
  if (newPath !== undefined) updated.path = newPath;
  if (note !== undefined) {
    if (note === null) delete updated.note;
    else updated.note = note;
  }
  if (change !== undefined) {
    if (change === null) delete updated.change;
    else updated.change = change;
  }
  if (from !== undefined) {
    if (from === null) delete updated.from;
    else updated.from = from;
  }
  if (color !== undefined) {
    if (color === null) delete updated.color;
    else updated.color = color;
  }
  const next = [...entries];
  next[index] = updated;
  return { ok: true, props: { entries: next } };
}
