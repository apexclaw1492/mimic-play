/**
 * LocalDialogueEngine — LOCAL LLM INFERENCE STUB (PRD deliverable #3).
 *
 * Wrapper structured to host an on-device language model (ONNX Runtime Web /
 * WebGPU running a quantized Phi-3-mini or Gemma-2B). The MVP ships with the
 * hardcoded fallback path only: `ProcessDiagnosticQuestionnaire` parses
 * structural keywords from free-text answers and rewrites the
 * SimulationStateManager rule flags — exactly the contract the real model
 * will fulfil later, so swapping in ONNX inference changes no callers.
 */

/** Rule profiles the diagnostic can resolve to (PRD §3.1 examples). */
const PROFILES = {
  safe: {
    theme: 'magical-fantasy',
    themeStyle: 'child',
    rules: { gravity: 0.5, day_night_cycle: 'always_twilight', NPC_aggro: false, decay_rate: 0.0 },
    voiceLine: 'CALIBRATION: gentle physics engaged. Perpetual twilight rendered. All entities pacified.',
  },
  complex: {
    theme: 'strategic-survival',
    themeStyle: 'adult',
    rules: { gravity: 1.0, day_night_cycle: 'standard', NPC_aggro: true, decay_rate: 0.05 },
    voiceLine: 'CALIBRATION: full physics engaged. Entropy decay online. Entities may act with intent.',
  },
  balanced: {
    theme: 'exploration-sandbox',
    themeStyle: 'balanced',
    rules: { gravity: 0.8, day_night_cycle: 'standard', NPC_aggro: false, decay_rate: 0.01 },
    voiceLine: 'CALIBRATION: standard exploration envelope. Hazards muted, physics near-nominal.',
  },
};

const SAFE_KEYWORDS = ['child', 'kid', 'cute', 'magic', 'magical', 'cozy', 'gentle', 'easy', 'relax', 'calm', 'peace', 'fun', 'fantasy', 'young'];
const COMPLEX_KEYWORDS = ['hard', 'adult', 'survival', 'strategy', 'strategic', 'challenge', 'danger', 'difficult', 'combat', 'harsh', 'grim', 'realistic'];

export class LocalDialogueEngine {
  /** @param {import('./SimulationStateManager.js').SimulationStateManager} state */
  constructor(state) {
    if (!state) throw new Error('LocalDialogueEngine requires a SimulationStateManager');
    this.state = state;
    this.session = null; // future: ONNX Runtime InferenceSession
    /** Accumulated keyword evidence across the multi-question diagnostic. */
    this.evidence = { safe: 0, complex: 0 };
  }

  /**
   * Future integration point. When a model bundle ships, this loads the
   * quantized ONNX graph on WebGPU (falling back to WASM) and all subsequent
   * calls route through real inference instead of the keyword fallback.
   */
  async initializeRuntime() {
    // Example wiring (kept inert for the MVP — no model bundled):
    //   const ort = await import('onnxruntime-web/webgpu');
    //   this.session = await ort.InferenceSession.create('/models/phi3-mini-int4.onnx',
    //     { executionProviders: ['webgpu', 'wasm'] });
    return false; // fallback path active
  }

  /** The onboarding diagnostic script the terminal walks through (PRD §3.1). */
  getDiagnosticScript() {
    return [
      'IDENTIFY OPERATOR. Who are you, and what kind of world should this simulation become?',
      'CALIBRATE TONE. Should the world feel cozy and magical — or harsh, strategic, and survival-focused?',
      'SET COMPLEXITY. Do you want relaxed creative play, or a hard challenge with decay and danger?',
    ];
  }

  /**
   * Hardcoded fallback analyzer. Scores one free-text answer for structural
   * keywords and merges the evidence into the running diagnostic profile.
   * @param {string} userInput  raw text typed into the boot terminal
   * @returns {{profile: 'safe'|'complex'|'balanced', theme: string, rules: object, voiceLine: string}}
   *          the CURRENT best-guess calibration after this answer
   */
  ProcessDiagnosticQuestionnaire(userInput) {
    const text = String(userInput ?? '').toLowerCase();
    for (const kw of SAFE_KEYWORDS) if (text.includes(kw)) this.evidence.safe++;
    for (const kw of COMPLEX_KEYWORDS) if (text.includes(kw)) this.evidence.complex++;

    let key = 'balanced';
    if (this.evidence.safe > this.evidence.complex) key = 'safe';
    else if (this.evidence.complex > this.evidence.safe) key = 'complex';

    const profile = PROFILES[key];
    return { profile: key, theme: profile.theme, rules: { ...profile.rules }, voiceLine: profile.voiceLine };
  }

  /**
   * Finalize the diagnostic: write the winning profile's flags into the
   * local ledger (PRD: "the LLM writes a local state flag").
   */
  commitDiagnostic() {
    const result = this.ProcessDiagnosticQuestionnaire('');
    const profile = PROFILES[result.profile];
    this.state.updateRules(profile.rules, { theme: profile.theme, themeStyle: profile.themeStyle });
    this.state.markDiagnosticComplete();
    return result;
  }

  /**
   * Lightweight in-game "system voice" responder for the console. Same
   * fallback strategy: template responses now, local inference later.
   */
  respond(input) {
    const text = String(input ?? '').toLowerCase().trim();
    if (!text) return 'INPUT EMPTY. The simulation awaits instruction.';
    if (text.includes('help')) {
      return 'COMMANDS: "recalibrate" reruns the diagnostic · "status" dumps the ruleset · "close" exits the console. Anything else, I improvise.';
    }
    if (text.includes('status')) {
      return `ACTIVE RULESET :: ${JSON.stringify(this.state.rules)} · theme=${this.state.ledger.simulation_state.current_theme}`;
    }
    const r = this.ProcessDiagnosticQuestionnaire(text);
    if (r.profile !== 'balanced') {
      this.state.updateRules(r.rules, { theme: r.theme });
      return `DIRECTIVE PARSED. ${r.voiceLine}`;
    }
    return 'ACKNOWLEDGED. Directive logged to the simulation core. (Local inference module not yet installed — running heuristic protocol.)';
  }
}
