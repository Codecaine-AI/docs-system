import type { DocBlockType, Issue } from "@codecaine-ai/docs-model";
import type { JudgeAdapter, JudgeBlockInput, JudgeCheck, JudgeVerdict } from "./types";

/** Default judge deadline in ms (overridden once p95 on 50 real blocks is measured). */
export const DEFAULT_JUDGE_DEADLINE_MS = 4000;

/** Block types built incrementally across multiple tool calls (deferred until another block is edited or docs_check). */
export const PART_BUILT_BLOCK_TYPES = new Set<DocBlockType>(["canvas"]);

/**
 * Tracks part-built blocks (like canvas) per task so consecutive edits to the same board
 * make zero Judge calls until the agent moves to another block or calls docs_check.
 */
export class PendingBlockTracker {
  private readonly pending = new Map<string, Set<string>>();

  /** Record a write to `blockId`. Returns any previously pending part-built blocks now ready to judge. */
  recordTouch(taskId: string | undefined, blockId: string, blockType: DocBlockType): string[] {
    if (!taskId) return [];
    let set = this.pending.get(taskId);
    if (!set) {
      set = new Set();
      this.pending.set(taskId, set);
    }
    const ready: string[] = [];
    for (const prev of set) {
      if (prev !== blockId) {
        ready.push(prev);
        set.delete(prev);
      }
    }
    if (PART_BUILT_BLOCK_TYPES.has(blockType)) {
      set.add(blockId);
    }
    return ready;
  }

  /** Flush all pending part-built blocks for a task (called by docs_check). */
  flushAll(taskId: string | undefined): string[] {
    if (!taskId) return [];
    const set = this.pending.get(taskId);
    if (!set) return [];
    const ready = [...set];
    set.clear();
    return ready;
  }

  isPending(taskId: string | undefined, blockId: string): boolean {
    if (!taskId) return false;
    return this.pending.get(taskId)?.has(blockId) ?? false;
  }
}

export class JudgeClient {
  private readonly cache = new Map<string, number>();
  private readonly activeState = new Map<string, boolean>();
  private readonly demoted = new Set<string>();
  private readonly adapter: JudgeAdapter;
  private readonly deadlineMs: number;
  private readonly logger: (msg: string) => void;

  constructor(options: {
    adapter: JudgeAdapter;
    deadlineMs?: number;
    logger?: (msg: string) => void;
  }) {
    this.adapter = options.adapter;
    this.deadlineMs = options.deadlineMs ?? DEFAULT_JUDGE_DEADLINE_MS;
    this.logger = options.logger ?? ((msg) => console.error(msg));
  }

  /** Demote a check from `gate` to `advise` if measured agreement falls below its minimum. */
  checkDrift(check: JudgeCheck, measuredAgreement: number): boolean {
    const min = check.minAgreement ?? 0.85;
    if (measuredAgreement < min) {
      this.demoted.add(check.id);
      return true;
    }
    this.demoted.delete(check.id);
    return false;
  }

  effectiveMode(check: JudgeCheck): "advise" | "gate" {
    if (this.demoted.has(check.id)) return "advise";
    return check.mode;
  }

  private cacheKey(contentHash: string, check: JudgeCheck): string {
    return `${contentHash}\0${check.id}@v${check.version}\0${this.adapter.model}`;
  }

  private stateKey(blockId: string, checkId: string): string {
    return `${blockId}\0${checkId}`;
  }

  async evaluateBlock(
    block: JudgeBlockInput,
    checks: readonly JudgeCheck[],
  ): Promise<JudgeVerdict[]> {
    const applicable = checks.filter((c) => c.appliesTo.includes(block.blockType));
    if (applicable.length === 0) return [];

    const uncached: JudgeCheck[] = [];
    const probs = new Map<string, { probability: number; cached: boolean }>();

    for (const check of applicable) {
      const hit = this.cache.get(this.cacheKey(block.contentHash, check));
      if (hit !== undefined) {
        probs.set(check.id, { probability: hit, cached: true });
      } else {
        uncached.push(check);
      }
    }

    if (uncached.length > 0) {
      try {
        const fresh = await this.adapter.evaluate({
          block,
          checks: uncached,
          deadlineMs: this.deadlineMs,
        });
        for (const check of uncached) {
          const p = fresh.get(check.id);
          if (p !== undefined) {
            this.cache.set(this.cacheKey(block.contentHash, check), p);
            probs.set(check.id, { probability: p, cached: false });
          }
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger(`judge: fail-open on block ${block.blockId}: ${reason}`);
      }
    }

    const verdicts: JudgeVerdict[] = [];
    for (const check of applicable) {
      const entry = probs.get(check.id);
      if (!entry) continue;
      const sk = this.stateKey(block.blockId, check.id);
      const wasRaised = this.activeState.get(sk) ?? false;
      // Hysteresis: raise at >= threshold, clear only when < clearBelow.
      const raised = wasRaised
        ? entry.probability >= check.clearBelow
        : entry.probability >= check.threshold;
      this.activeState.set(sk, raised);
      verdicts.push({
        checkId: check.id,
        version: check.version,
        model: this.adapter.model,
        probability: entry.probability,
        raised,
        mode: this.effectiveMode(check),
        problem: check.problem,
        cached: entry.cached,
      });
    }
    return verdicts;
  }

  /** Split raised verdicts into blocking (`gate`) and `advisory` (`advise`) Issue arrays. */
  static toIssues(
    blockId: string,
    verdicts: readonly JudgeVerdict[],
  ): { blocking: Issue[]; advisory: Issue[] } {
    const blocking: Issue[] = [];
    const advisory: Issue[] = [];
    for (const v of verdicts) {
      if (!v.raised) continue;
      const issue: Issue = { check: v.checkId, block: blockId, problem: v.problem };
      if (v.mode === "gate") blocking.push(issue);
      else advisory.push(issue);
    }
    return { blocking, advisory };
  }
}
