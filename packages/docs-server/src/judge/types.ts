import type { DocBlockType } from "@codecaine-ai/docs-model";

export interface JudgeEvalCase {
  id: string;
  split: "tune" | "held-out";
  /** true = issue/violation should fire; false = clean/pass. */
  label: boolean;
  text?: string;
  json?: unknown;
  imageBase64?: string;
  /** Relative fixture path resolved lazily by the eval harness (never read at module import time). */
  imageFixture?: string;
  /** The block type the case shows, when the check applies to more than one. Defaults to the first of appliesTo. */
  blockType?: DocBlockType;
  note?: string;
}

export interface JudgeCheck {
  id: string;
  version: number;
  model: string;
  appliesTo: readonly DocBlockType[];
  question: string;
  problem: string;
  mode: "advise" | "gate";
  /** Probability >= threshold raises the issue. */
  threshold: number;
  /** Once raised on a block, stays raised until probability < clearBelow. */
  clearBelow: number;
  /** Minimum held-out agreement; below this, drift-demotion forces mode to "advise". */
  minAgreement?: number;
  /** When true, evaluateBlock skips this check unless block.imageBase64 is present. */
  requiresImage?: boolean;
  evalCases: readonly JudgeEvalCase[];
}

export interface JudgeBlockInput {
  blockId: string;
  blockType: DocBlockType;
  contentHash: string;
  text?: string;
  json?: unknown;
  imageBase64?: string;
}

export interface JudgeVerdict {
  checkId: string;
  version: number;
  model: string;
  probability: number;
  raised: boolean;
  mode: "advise" | "gate";
  problem: string;
  cached: boolean;
}

export interface JudgeAdapter {
  readonly name: string;
  readonly model: string;
  evaluate(input: {
    block: JudgeBlockInput;
    checks: readonly JudgeCheck[];
    deadlineMs: number;
  }): Promise<Map<string, number>>;
}
