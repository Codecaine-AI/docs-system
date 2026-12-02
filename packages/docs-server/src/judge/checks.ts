import type { JudgeCheck } from "./types";

/**
 * Versioned Judge checks. Every check MUST carry labeled `tune` and `held-out` evalCases
 * (enforced by judge.test.ts).
 */
export const JUDGE_CHECKS: readonly JudgeCheck[] = [
  {
    id: "judge.passive-necessary",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["paragraph", "list-item"],
    question: "Does this block use unnecessary passive voice where an active subject would be clearer?",
    problem: "Block uses unnecessary passive voice.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      { id: "pn-t1", split: "tune", label: true, text: "The config file is read by the server on startup." },
      { id: "pn-t2", split: "tune", label: false, text: "The server reads the config file on startup." },
      { id: "pn-h1", split: "held-out", label: true, text: "The hash is checked by the store before the file is written." },
      { id: "pn-h2", split: "held-out", label: false, text: "The store checks the hash before writing the file." },
    ],
  },
  {
    id: "judge.packed-bullet",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["list-item"],
    question: "Does this list item pack multiple unrelated ideas that should be split into separate bullets?",
    problem: "Bullet packs more than one idea.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      { id: "pb-t1", split: "tune", label: true, text: "Run make link once in a worktree, and also remember to set OPENAI_API_KEY in Infisical and never commit .env files." },
      { id: "pb-t2", split: "tune", label: false, text: "Run make link once in a fresh worktree." },
      { id: "pb-h1", split: "held-out", label: true, text: "Canvas renders via resvg, while HTML blocks use lazy Chromium and the judge caches verdicts by content hash." },
      { id: "pb-h2", split: "held-out", label: false, text: "Canvas renders to PNG through resvg." },
    ],
  },
  {
    id: "judge.diagram-readable",
    version: 1,
    model: "gpt-6-luna",
    appliesTo: ["canvas", "sequence"],
    question: "Is this rendered diagram unreadable due to overlapping labels, clipped text, or illegible layout?",
    problem: "Rendered diagram has overlapping or unreadable labels.",
    mode: "advise",
    threshold: 0.85,
    clearBelow: 0.65,
    minAgreement: 0.85,
    evalCases: [
      { id: "dr-t1", split: "tune", label: true, note: "Overlapping boxes covering text" },
      { id: "dr-t2", split: "tune", label: false, note: "Clean spaced diagram" },
      { id: "dr-h1", split: "held-out", label: true, note: "Clipped edge label" },
      { id: "dr-h2", split: "held-out", label: false, note: "Clear left-to-right flow" },
    ],
  },
];
