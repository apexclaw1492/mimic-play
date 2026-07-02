/**
 * CloudCreditGate — MONETIZATION & GATEWAY STUB (PRD deliverable #4).
 *
 * Client-side mirror of the serverless gateway's credit check. Before any
 * asset ingestion call is allowed to reach the (mock) cloud endpoint, the
 * gate validates that the user's tier has generation credits remaining in
 * the current billing cycle. In production the same check re-runs
 * server-side (AWS Lambda / Supabase Edge Function) so a tampered client
 * can never spend tokens it doesn't own — this local gate exists to fail
 * fast and keep UX honest.
 */
import { CONFIG } from '../config.js';

export class CloudCreditGate {
  /** @param {import('./SimulationStateManager.js').SimulationStateManager} state */
  constructor(state) {
    if (!state) throw new Error('CloudCreditGate requires a SimulationStateManager');
    this.state = state;
  }

  /** Roll the billing cycle if a month has elapsed since it started. */
  #refreshCycle() {
    const m = this.state.monetization;
    const started = new Date(m.cycle_started).getTime();
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
    if (Number.isFinite(started) && Date.now() - started > THIRTY_DAYS) {
      m.credits_used_this_cycle = 0;
      m.cycle_started = new Date().toISOString();
      this.state.save();
    }
  }

  /** @returns {{tier: string, used: number, total: number, remaining: number}} */
  getBalance() {
    this.#refreshCycle();
    const m = this.state.monetization;
    const tier = CONFIG.TIERS[m.tier] ? m.tier : 'FREE';
    const total = CONFIG.TIERS[tier].monthlyCredits;
    const used = Math.max(0, m.credits_used_this_cycle | 0);
    return { tier, used, total, remaining: Math.max(0, total - used) };
  }

  /**
   * Validate an ingestion request. Does NOT consume a credit — consumption
   * happens only after the cloud job is actually dispatched, so a failed
   * upload never bills the user.
   * @returns {{ok: true} | {ok: false, reason: string}}
   */
  validate() {
    const { tier, remaining, total } = this.getBalance();
    if (total === 0) {
      return {
        ok: false,
        reason: `Tier ${CONFIG.TIERS[tier].label} has no cloud generations. ` +
          'Use the preset Mimic Blueprints, or upgrade to Creative/Architect.',
      };
    }
    if (remaining <= 0) {
      return {
        ok: false,
        reason: `Generation quota exhausted (${total}/${total} used this cycle).`,
      };
    }
    return { ok: true };
  }

  /** Consume one credit after a successful dispatch. */
  commit() {
    this.state.consumeCredit();
  }
}
