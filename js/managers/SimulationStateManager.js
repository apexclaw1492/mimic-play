/**
 * SimulationStateManager — the LOCAL DATA ENGINE (PRD deliverable #1).
 *
 * A deterministic, on-device ledger that records the current ruleset, the
 * asset inventory manifest, and monetization counters. On the web target the
 * ledger persists to localStorage (the equivalent of the SQLite store on the
 * mobile targets); the shape of the JSON mirrors the cloud Supabase ledger
 * (PRD §4) so a future light-sync layer can diff the two directly.
 */
import { CONFIG } from '../config.js';

/** JSON initialization template for a brand-new simulation. */
export function createDefaultLedger() {
  return {
    schema_version: 1,
    user_id: `usr_local_${Math.floor(Math.random() * 1e6)}`,
    simulation_state: {
      diagnostic_complete: false,
      current_theme: 'uncalibrated',
      theme_style: 'unknown', // 'child' | 'adult' | 'balanced'
      level: 1,
      rules: {
        gravity: 1.0,
        day_night_cycle: 'standard',
        NPC_aggro: false,
        decay_rate: 0.0,
      },
    },
    monetization: {
      tier: 'CREATIVE', // demo default so scans work out of the box
      credits_used_this_cycle: 0,
      cycle_started: new Date().toISOString(),
    },
    /** PRD §4: every registered asset gets a manifest entry. */
    inventory_manifest: [],
  };
}

export class SimulationStateManager {
  constructor(storageKey = CONFIG.STORAGE_KEY) {
    this.storageKey = storageKey;
    this.listeners = new Set();
    this.ledger = this.#load();
  }

  /* ------------------------------------------------------------------ *
   *  Persistence
   * ------------------------------------------------------------------ */

  #load() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Defensive: reject ledgers from a different schema generation.
        if (parsed && parsed.schema_version === 1) return parsed;
        console.warn('[MIMIC:State] Ledger schema mismatch — reinitializing.');
      }
    } catch (err) {
      console.warn('[MIMIC:State] Ledger unreadable — reinitializing.', err);
    }
    return createDefaultLedger();
  }

  save() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.ledger));
    } catch (err) {
      // Quota exceeded or private-mode storage: the game keeps running from
      // memory; persistence just degrades gracefully.
      console.warn('[MIMIC:State] Ledger persistence failed.', err);
    }
  }

  /** Wipe everything and start a fresh simulation. */
  reset() {
    this.ledger = createDefaultLedger();
    this.save();
    this.#emit('reset', null);
  }

  /* ------------------------------------------------------------------ *
   *  Rules
   * ------------------------------------------------------------------ */

  get rules() {
    return this.ledger.simulation_state.rules;
  }

  /**
   * Merge a partial rule object into the active ruleset — this is the hook
   * the LocalDialogueEngine calls when the diagnostic (or a later console
   * command) rewrites world constraints.
   */
  updateRules(partialRules, { theme, themeStyle } = {}) {
    if (!partialRules || typeof partialRules !== 'object') return;
    Object.assign(this.ledger.simulation_state.rules, partialRules);
    if (theme) this.ledger.simulation_state.current_theme = theme;
    if (themeStyle) this.ledger.simulation_state.theme_style = themeStyle;
    this.save();
    this.#emit('rules', this.rules);
  }

  markDiagnosticComplete() {
    this.ledger.simulation_state.diagnostic_complete = true;
    this.save();
  }

  /* ------------------------------------------------------------------ *
   *  Inventory manifest
   * ------------------------------------------------------------------ */

  /**
   * Register a new asset in the ledger.
   * @param {object} entry
   * @param {string} entry.type        'structure' | 'companion' | 'prop'
   * @param {string} entry.origin      'preset' | 'scan'
   * @param {string} [entry.preset]    preset blueprint id (origin=preset)
   * @param {string} [entry.thumbnail] downscaled data-URL (origin=scan)
   * @param {number[]} entry.position  [x, y, z] grid position
   * @returns {object} the stored manifest entry (with generated asset_id)
   */
  registerAsset(entry) {
    const record = {
      asset_id: `mimic_asset_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4)}`,
      created_at: new Date().toISOString(),
      // Mirrors the cloud ledger shape: in production this URL points at the
      // 3D API's temporary output pool (PRD §4); in the simulated pipeline it
      // is a deterministic mock.
      source_api_url: entry.origin === 'scan'
        ? `https://api.mimic-mock.local/outputs/${Date.now().toString(36)}.glb`
        : null,
      ...entry,
    };
    this.ledger.inventory_manifest.push(record);
    this.save();
    this.#emit('inventory', record);
    return record;
  }

  updateAssetPosition(assetId, position) {
    const rec = this.ledger.inventory_manifest.find((a) => a.asset_id === assetId);
    if (rec) {
      rec.position = position;
      this.save();
    }
  }

  removeAsset(assetId) {
    const i = this.ledger.inventory_manifest.findIndex((a) => a.asset_id === assetId);
    if (i >= 0) {
      this.ledger.inventory_manifest.splice(i, 1);
      this.save();
    }
  }

  /* ------------------------------------------------------------------ *
   *  Monetization counters (owned here, policed by CloudCreditGate)
   * ------------------------------------------------------------------ */

  get monetization() {
    return this.ledger.monetization;
  }

  setTier(tier) {
    if (!CONFIG.TIERS[tier]) {
      console.warn(`[MIMIC:State] Unknown tier '${tier}' ignored.`);
      return;
    }
    this.ledger.monetization.tier = tier;
    this.save();
    this.#emit('monetization', this.monetization);
  }

  consumeCredit() {
    this.ledger.monetization.credits_used_this_cycle += 1;
    this.save();
    this.#emit('monetization', this.monetization);
  }

  /* ------------------------------------------------------------------ *
   *  Change notification
   * ------------------------------------------------------------------ */

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emit(kind, payload) {
    for (const fn of this.listeners) {
      try {
        fn(kind, payload);
      } catch (err) {
        console.error('[MIMIC:State] listener error', err);
      }
    }
  }
}
