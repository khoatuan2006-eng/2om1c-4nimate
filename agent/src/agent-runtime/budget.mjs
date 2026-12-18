// Token, call, and USD budget enforcement + persistent ledger for Agent Runtime.
// - Caps given on the CLI win over caps saved in agent-run.json (so `--max-cost=10` on resume really raises the cap).
// - Parallel workers reserve an estimate before calling and settle the real usage after, so N workers cannot all
//   pass the check and overshoot together.
// - Cost counts cached input at the cached rate and thinking tokens as output.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PipelineError, nowIso } from '../pipeline/common.mjs';

export const MODEL_RATES_FILE = join(import.meta.dirname, 'model-rates.json');

/** Built-in USD per 1M tokens (override with agent-runtime/model-rates.json or BudgetTracker({ rates })). */
export const DEFAULT_MODEL_RATES = Object.freeze({
  'gemini-2.5-pro': { inputPer1M: 1.25, outputPer1M: 10.0, cachedInputPer1M: 0.31 },
  'gemini-2.5-flash': { inputPer1M: 0.30, outputPer1M: 2.50, cachedInputPer1M: 0.075 },
  'gpt-4.1': { inputPer1M: 2.0, outputPer1M: 8.0, cachedInputPer1M: 0.50 },
  'gpt-4.1-mini': { inputPer1M: 0.40, outputPer1M: 1.60, cachedInputPer1M: 0.10 },
  'mock-agent': { inputPer1M: 0.0, outputPer1M: 0.0, cachedInputPer1M: 0.0 },
  default: { inputPer1M: 1.5, outputPer1M: 6.0, cachedInputPer1M: 0.375 },
});

/** Built-in rates merged with the JSON file ({ "<model>": { inputPer1M, outputPer1M, cachedInputPer1M? } }). */
export function loadModelRates(file = MODEL_RATES_FILE) {
  if (!existsSync(file)) return { ...DEFAULT_MODEL_RATES };
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const out = { ...DEFAULT_MODEL_RATES };
  for (const [model, r] of Object.entries(raw.rates ?? raw)) {
    if (!r || typeof r !== 'object' || !Number.isFinite(r.inputPer1M) || !Number.isFinite(r.outputPer1M)) continue;
    out[model] = { inputPer1M: r.inputPer1M, outputPer1M: r.outputPer1M, cachedInputPer1M: Number.isFinite(r.cachedInputPer1M) ? r.cachedInputPer1M : r.inputPer1M * 0.25 };
  }
  return out;
}

const n0 = v => Math.max(0, Math.round(Number(v) || 0));

export function estimateCostUsd(model, { inputTokens = 0, outputTokens = 0, cachedInputTokens = 0, thoughtsTokens = 0 } = {}, rates = DEFAULT_MODEL_RATES) {
  const rate = rates[model] ?? rates.default ?? DEFAULT_MODEL_RATES.default;
  const cached = Math.min(n0(cachedInputTokens), n0(inputTokens));
  const cachedRate = rate.cachedInputPer1M ?? rate.inputPer1M * 0.25;
  const cost = ((n0(inputTokens) - cached) / 1e6) * rate.inputPer1M
    + (cached / 1e6) * cachedRate
    + ((n0(outputTokens) + n0(thoughtsTokens)) / 1e6) * rate.outputPer1M;
  return +cost.toFixed(6);
}

const DEFAULT_CAPS = Object.freeze({ maxCostUsd: 5.0, maxTotalCalls: 60, maxSceneCalls: Infinity, maxRepairRounds: 2, maxGuardRetries: 2 });
const CAP_KEYS = Object.keys(DEFAULT_CAPS);

export class BudgetTracker {
  /** Caps: explicit option > saved state > default. Counters always come from saved state; `runSceneCalls` resets per invocation. */
  constructor({ maxCostUsd, maxTotalCalls, maxSceneCalls, maxRepairRounds, maxGuardRetries, rates = DEFAULT_MODEL_RATES, state = null } = {}) {
    const given = { maxCostUsd, maxTotalCalls, maxSceneCalls, maxRepairRounds, maxGuardRetries };
    for (const k of CAP_KEYS) this[k] = Number.isFinite(given[k]) ? given[k] : Number.isFinite(state?.[k]) ? state[k] : DEFAULT_CAPS[k];
    this.rates = rates;
    this.totalCalls = state?.totalCalls ?? 0;
    this.inputTokens = state?.inputTokens ?? 0;
    this.cachedInputTokens = state?.cachedInputTokens ?? 0;
    this.outputTokens = state?.outputTokens ?? 0;
    this.thoughtsTokens = state?.thoughtsTokens ?? 0;
    this.estimatedCostUsd = state?.estimatedCostUsd ?? 0;
    this.calls = Array.isArray(state?.calls) ? [...state.calls] : [];
    this.reservations = new Map();
    this.runSceneCalls = new Map();
    this.nextTicket = 1;
  }

  get reservedUsd() { let s = 0; for (const r of this.reservations.values()) s += r.usd; return s; }
  get reservedCalls() { return this.reservations.size; }
  reservedCallsForScene(scene) {
    let n = 0;
    for (const r of this.reservations.values()) if (r.scene === scene) n++;
    return n;
  }
  sceneCallsInRun(scene) { return (this.runSceneCalls.get(scene) ?? 0) + this.reservedCallsForScene(scene); }

  #exceeded(reason, extra) {
    const msg = reason === 'maxSceneCalls'
      ? `Đã chạm giới hạn lượt gọi LLM của cảnh ${extra?.scene ?? '?'} trong lần chạy này (${extra?.sceneCalls ?? this.maxSceneCalls}/${this.maxSceneCalls}) — dừng an toàn`
      : reason === 'maxTotalCalls'
        ? `Đã chạm giới hạn lượt gọi LLM (${this.totalCalls + this.reservedCalls}/${this.maxTotalCalls}) — dừng an toàn`
        : `Đã chạm ngân sách chi phí ($${(this.estimatedCostUsd + this.reservedUsd).toFixed(4)} / $${this.maxCostUsd.toFixed(2)}) — dừng an toàn`;
    return new PipelineError(msg, { code: 'BUDGET_EXCEEDED', details: { reason, totalCalls: this.totalCalls, maxTotalCalls: this.maxTotalCalls, ...(Number.isFinite(this.maxSceneCalls) ? { maxSceneCalls: this.maxSceneCalls } : {}), estimatedCostUsd: this.estimatedCostUsd, maxCostUsd: this.maxCostUsd, ...extra } });
  }

  assertWithinBudget(scene = null) {
    if (scene && Number.isFinite(this.maxSceneCalls) && this.sceneCallsInRun(scene) >= this.maxSceneCalls) {
      throw this.#exceeded('maxSceneCalls', { scene, sceneCalls: this.sceneCallsInRun(scene) });
    }
    if (this.totalCalls + this.reservedCalls >= this.maxTotalCalls) throw this.#exceeded('maxTotalCalls');
    if (this.estimatedCostUsd + this.reservedUsd >= this.maxCostUsd) throw this.#exceeded('maxCostUsd');
  }

  /** Reserve one call worth `estimate` tokens before calling the provider; throws BUDGET_EXCEEDED if it would not fit. */
  reserve({ model = 'default', scene = null, inputTokens = 0, outputTokens = 0 } = {}) {
    this.assertWithinBudget(scene);
    const usd = estimateCostUsd(model, { inputTokens, outputTokens }, this.rates);
    if (this.estimatedCostUsd + this.reservedUsd + usd > this.maxCostUsd) throw this.#exceeded('maxCostUsd', { reserveUsd: usd });
    const ticket = this.nextTicket++;
    this.reservations.set(ticket, { usd, model, scene });
    return ticket;
  }

  /** Drop a reservation without recording a call (provider failed before any billing). */
  release(ticket) { this.reservations.delete(ticket); }

  /** Replace the reservation with the real usage. */
  settle(ticket, call) {
    this.reservations.delete(ticket);
    return this.recordCall(call);
  }

  recordCall({ role, scene, model = 'default', inputTokens = 0, outputTokens = 0, cachedInputTokens = 0, thoughtsTokens = 0, durationMs = 0, attempts = 1 }) {
    const usage = { inputTokens: n0(inputTokens), outputTokens: n0(outputTokens), cachedInputTokens: Math.min(n0(cachedInputTokens), n0(inputTokens)), thoughtsTokens: n0(thoughtsTokens) };
    const costUsd = estimateCostUsd(model, usage, this.rates);
    this.totalCalls += 1;
    if (scene) this.runSceneCalls.set(scene, (this.runSceneCalls.get(scene) ?? 0) + 1);
    this.inputTokens += usage.inputTokens;
    this.cachedInputTokens += usage.cachedInputTokens;
    this.outputTokens += usage.outputTokens;
    this.thoughtsTokens += usage.thoughtsTokens;
    this.estimatedCostUsd = +(this.estimatedCostUsd + costUsd).toFixed(6);
    const entry = { ts: nowIso(), role, scene, model, ...usage, costUsd, durationMs, ...(attempts > 1 ? { attempts } : {}) };
    this.calls.push(entry);
    return entry;
  }

  toJSON() {
    return {
      maxCostUsd: this.maxCostUsd,
      maxTotalCalls: this.maxTotalCalls,
      ...(Number.isFinite(this.maxSceneCalls) ? { maxSceneCalls: this.maxSceneCalls } : {}),
      maxRepairRounds: this.maxRepairRounds,
      maxGuardRetries: this.maxGuardRetries,
      totalCalls: this.totalCalls,
      inputTokens: this.inputTokens,
      cachedInputTokens: this.cachedInputTokens,
      outputTokens: this.outputTokens,
      thoughtsTokens: this.thoughtsTokens,
      estimatedCostUsd: this.estimatedCostUsd,
      calls: this.calls,
    };
  }

  static fromJSON(raw, overrides = {}) {
    return new BudgetTracker({ ...overrides, state: raw });
  }
}
