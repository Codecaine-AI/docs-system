import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JudgeAdapter, JudgeCheck, JudgeEvalCase } from "./types";

/** Lazily load fixture PNG bytes only when running evals (never at runtime module import). */
export function resolveEvalCaseImage(evalCase: JudgeEvalCase): string | undefined {
  if (evalCase.imageBase64) return evalCase.imageBase64;
  if (evalCase.imageFixture) {
    return readFileSync(join(import.meta.dir, evalCase.imageFixture)).toString("base64");
  }
  return undefined;
}

export interface EvalReport {
  checkId: string;
  version: number;
  model: string;
  chosenThreshold: number;
  tuneAgreement: number;
  heldOutAgreement: number;
  tuneCount: number;
  heldOutCount: number;
  meetsBar: boolean;
}

const CANDIDATE_THRESHOLDS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9];

function agreementAt(pairs: Array<{ label: boolean; prob: number }>, threshold: number): number {
  if (pairs.length === 0) return 0;
  let correct = 0;
  for (const { label, prob } of pairs) {
    if ((prob >= threshold) === label) correct++;
  }
  return correct / pairs.length;
}

/**
 * Run one JudgeCheck over its labeled `tune` and `held-out` eval cases.
 * Picks the highest-agreement threshold on `tune` and reports held-out agreement.
 */
export async function evaluateCheck(
  check: JudgeCheck,
  adapter: JudgeAdapter,
  options: { deadlineMs?: number } = {},
): Promise<EvalReport> {
  const deadlineMs = options.deadlineMs ?? 10_000;
  const tunePairs: Array<{ label: boolean; prob: number }> = [];
  const heldOutPairs: Array<{ label: boolean; prob: number }> = [];

  // An image check scored on an empty input measures nothing: refuse before any case runs.
  const images = check.evalCases.map((c) => {
    const image = resolveEvalCaseImage(c);
    if (check.requiresImage && !image) {
      throw new Error(`${check.id} requires an image, but eval case ${c.id} has none.`);
    }
    return image;
  });

  for (const [index, c] of check.evalCases.entries()) {
    const imageBase64 = images[index];
    const contentHash = createHash("sha256")
      .update(JSON.stringify({ text: c.text, json: c.json, image: imageBase64 }))
      .digest("hex");
    const probs = await adapter.evaluate({
      block: {
        blockId: c.id,
        blockType: c.blockType ?? check.appliesTo[0]!,
        contentHash,
        text: c.text,
        json: c.json,
        imageBase64,
      },
      checks: [check],
      deadlineMs,
    });
    const prob = probs.get(check.id) ?? 0;
    if (c.split === "tune") tunePairs.push({ label: c.label, prob });
    else heldOutPairs.push({ label: c.label, prob });
  }

  let bestThreshold = check.threshold;
  let bestTune = -1;
  for (const t of CANDIDATE_THRESHOLDS) {
    const score = agreementAt(tunePairs, t);
    if (score > bestTune) {
      bestTune = score;
      bestThreshold = t;
    }
  }
  const heldOutAgreement = agreementAt(heldOutPairs, bestThreshold);
  const minBar = check.minAgreement ?? 0.85;

  return {
    checkId: check.id,
    version: check.version,
    model: adapter.model,
    chosenThreshold: bestThreshold,
    tuneAgreement: bestTune < 0 ? 0 : bestTune,
    heldOutAgreement,
    tuneCount: tunePairs.length,
    heldOutCount: heldOutPairs.length,
    meetsBar: heldOutAgreement >= minBar,
  };
}
