/**
 * Project M.I.M.I.C. — global configuration envelope.
 *
 * Every tunable that the PRD defines as a hard constraint lives here so the
 * performance envelope is enforced from one place.
 */
export const CONFIG = {
  /** Semantic version — surfaced in the HUD and the public Protocol Archive. */
  VERSION: '0.3.0',

  /**
   * Serverless relay for Meshy asset downloads (their CDN sends no CORS
   * headers). Only allow-listed asset hosts are relayed. Empty string
   * disables the relay (live scans then photo-forge fallback).
   */
  GATEWAY_RELAY_URL: 'https://mimic-gateway-942636748552.us-central1.run.app/relay',

  /** Sandbox Boundary Framework: maximum coordinate field (PRD §3.3). */
  GRID_SIZE: 64,

  /**
   * Simulated cloud 2D→3D processing latency in milliseconds.
   * The PRD budget allows up to 60 000 ms; the demo uses a shorter delay so
   * the placeholder→asset dissolve is easy to observe. Raise to 60_000 to
   * rehearse the full production envelope.
   */
  SIMULATED_LATENCY_MS: 15_000,

  /** Asset compression targets (PRD §2.3) — enforced on ingest textures. */
  MAX_TEXTURE_SIZE: 1024,
  MAX_POLYGON_COUNT: 10_000,

  /** Thumbnail edge (px) stored in the local ledger so scans survive reloads. */
  LEDGER_THUMBNAIL_SIZE: 256,

  /** Monetization tiers (PRD §5): cloud 3D generations per billing cycle. */
  TIERS: {
    FREE: { label: 'Free', monthlyCredits: 0 },
    CREATIVE: { label: 'Creative ($4.99/mo)', monthlyCredits: 10 },
    ARCHITECT: { label: 'Architect ($14.99/mo)', monthlyCredits: 40 },
  },

  /** localStorage key for the persisted simulation ledger. */
  STORAGE_KEY: 'mimic.simulation.ledger.v1',
};
