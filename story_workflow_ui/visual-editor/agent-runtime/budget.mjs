// Token, call, and USD budget enforcement + persistent ledger for Agent Runtime.
import { PipelineError, nowIso } from '../pipeline/common.mjs';

/** Approximate USD per 1M tokens for budget guardrails (override via BudgetTracker({ rates })). */
export const DEFAULT_MODEL_RATES = Object.freeze({
  'gemini-2.5-pro': { inputPer1M: 1.25, outputPer1M: 10.0 },
  'gemini-2.5-flash': { inputPer1M: 0.30, outputPer1M: 2.50 },
  'gpt-4.1': { inputPer1M: 2.0, outputPer1M: 8.0 },
  'gpt-4.1-mini': { inputPer1M: 0.40, outputPer1M: 1.60 },
  'mock-agent': { inputPer1M: 0.0, outputPer1M: 0.0 },
  default: { inputPer1M: 1.5, outputPer1M: 6.0 },
});

export function estimateCostUsd(model, { inputTokens = 0, outputTokens = 0 } = {}, rates = DEFAULT_MODEL_RATES) {
  const rate = rates[model] ?? rates.default ?? DEFAULT_MODEL_RATES.default;
  const cost = (Math.max(0, Number(inputTokens) || 0) / 1e6) * rate.inputPer1M
    + (Math.max(0, Number(outputTokens) || 0) / 1e6) * rate.outputPer1M;
  return +cost.toFixed(6);
}

export class BudgetTracker {
  constructor({
    maxCostUsd = 5.0,
    maxTotalCalls = 60,
    maxRepairRounds = 2,
    maxGuardRetries = 2,
    rates = DEFAULT_MODEL_RATES,
    state = null,
  } = {}) {
    this.maxCostUsd = state?.maxCostUsd ?? maxCostUsd;
    this.maxTotalCalls = state?.maxTotalCalls ?? maxTotalCalls;
    this.maxRepairRounds = state?.maxRepairRounds ?? maxRepairRounds;
    this.maxGuardRetries = state?.maxGuardRetries ?? maxGuardRetries;
    this.rates = rates;
    this.totalCalls = state?.totalCalls ?? 0;
    this.inputTokens = state?.inputTokens ?? 0;
    this.outputTokens = state?.outputTokens ?? 0;
    this.estimatedCostUsd = state?.estimatedCostUsd ?? 0;
    this.calls = Array.isArray(state?.calls) ? [...state.calls] : [];
  }

  assertWithinBudget() {
    if (this.totalCalls >= this.maxTotalCalls) {
      throw new PipelineError(
        `Đã chạm giới hạn lượt gọi LLM (${this.totalCalls}/${this.maxTotalCalls}) — dừng an toàn`,
        { code: 'BUDGET_EXCEEDED', details: { reason: 'maxTotalCalls', totalCalls: this.totalCalls, maxTotalCalls: this.maxTotalCalls } },
      );
    }
    if (this.estimatedCostUsd >= this.maxCostUsd) {
      throw new PipelineError(
        `Đã chạm ngân sách chi phí (\$${this.estimatedCostUsd.toFixed(4)} / \$${this.maxCostUsd.toFixed(2)}) — dừng an toàn`,
        { code: 'BUDGET_EXCEEDED', details: { reason: 'maxCostUsd', estimatedCostUsd: this.estimatedCostUsd, maxCostUsd: this.maxCostUsd } },
      );
    }
  }

  recordCall({ role, scene, model = 'default', inputTokens = 0, outputTokens = 0, durationMs = 0 }) {
    const inTok = Math.max(0, Math.round(Number(inputTokens) || 0));
    const outTok = Math.max(0, Math.round(Number(outputTokens) || 0));
    const costUsd = estimateCostUsd(model, { inputTokens: inTok, outputTokens: outTok }, this.rates);
    this.totalCalls += 1;
    this.inputTokens += inTok;
    this.outputTokens += outTok;
    this.estimatedCostUsd = +(this.estimatedCostUsd + costUsd).toFixed(6);
    const entry = { ts: nowIso(), role, scene, model, inputTokens: inTok, outputTokens: outTok, costUsd, durationMs };
    this.calls.push(entry);
    return entry;
  }

  toJSON() {
    return {
      maxCostUsd: this.maxCostUsd,
      maxTotalCalls: this.maxTotalCalls,
      maxRepairRounds: this.maxRepairRounds,
      maxGuardRetries: this.maxGuardRetries,
      totalCalls: this.totalCalls,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      estimatedCostUsd: this.estimatedCostUsd,
      calls: this.calls,
    };
  }

  static fromJSON(raw, overrides = {}) {
    return new BudgetTracker({ ...overrides, state: raw });
  }
}
