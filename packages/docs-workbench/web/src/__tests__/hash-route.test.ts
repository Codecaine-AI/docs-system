import { afterEach, expect, it } from "bun:test";
import { normalizeLegacyOverviewHash, readHashPath } from "../_lib/hash-route";

const originalUrl = window.location.href;
const originalState = window.history.state;

afterEach(() => window.history.replaceState(originalState, "", originalUrl));

it.each([
  ["#/guide%2F00-overview/00-overview/", "guide", "#/guide"],
  ["#/guide%ZZ/00-overview", "guide%ZZ", "#/guide%ZZ"],
  ["#/00-overview/", "00-overview/", "#/00-overview/"],
  ["#/guide/00-Overview", "guide/00-Overview", "#/guide/00-Overview"],
])("reads and canonicalizes %s", (hash, path, canonicalHash) => {
  const state = { pageVisit: 7 };
  window.history.replaceState(state, "", hash);
  const historyLength = window.history.length;

  expect(readHashPath()).toBe(path);
  normalizeLegacyOverviewHash();

  expect(window.location.hash).toBe(canonicalHash);
  expect(window.history.state).toEqual(state);
  expect(window.history.length).toBe(historyLength);
});
