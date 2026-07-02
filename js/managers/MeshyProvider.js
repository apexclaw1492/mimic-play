/**
 * MeshyProvider — Phase 2 "True Molecular Imaging".
 *
 * Talks directly to the Meshy.ai image-to-3D API from the client (Meshy
 * serves permissive CORS, verified against this origin). There is no shared
 * server key: each operator connects their OWN Meshy API key through the
 * in-game Cloud Uplink panel. The key lives exclusively in localStorage on
 * the device — it is never committed, transmitted anywhere except
 * api.meshy.ai, or synced.
 *
 * Without a connected uplink the ingestion pipeline falls back to the
 * simulated provider, so the public build remains fully playable.
 */
const BASE = 'https://api.meshy.ai/openapi/v1';
const STORAGE_KEY = 'mimic.uplink.meshy';

/** Uplink key custody — one place reads/writes the credential. */
export const Uplink = {
  getKey: () => localStorage.getItem(STORAGE_KEY) || '',
  setKey(key) {
    const k = (key ?? '').trim();
    if (k) localStorage.setItem(STORAGE_KEY, k);
    else localStorage.removeItem(STORAGE_KEY);
  },
  isLive: () => !!Uplink.getKey(),
};

export class MeshyProvider {
  #headers() {
    return {
      'Authorization': `Bearer ${Uplink.getKey()}`,
      'Content-Type': 'application/json',
    };
  }

  isLive() {
    return Uplink.isLive();
  }

  /** Validate the key and return the operator's remaining Meshy credits. */
  async checkBalance() {
    const res = await fetch(`${BASE}/balance`, { headers: this.#headers() });
    if (res.status === 401 || res.status === 403) throw new Error('key rejected by Meshy');
    if (!res.ok) throw new Error(`balance check failed (${res.status})`);
    const data = await res.json();
    return data.balance ?? 0;
  }

  /**
   * Submit a photo (data URI) for 2D→3D generation.
   * target_polycount pins the result inside the PRD performance envelope.
   * @returns {Promise<string>} Meshy task id
   */
  async createImageTask(imageDataURI) {
    const res = await fetch(`${BASE}/image-to-3d`, {
      method: 'POST',
      headers: this.#headers(),
      body: JSON.stringify({
        image_url: imageDataURI,
        should_texture: true,
        enable_pbr: false,
        target_polycount: 10000,
        topology: 'triangle',
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`task creation failed (${res.status}) ${body.slice(0, 140)}`);
    }
    const data = await res.json();
    if (!data.result) throw new Error('no task id in Meshy response');
    return data.result;
  }

  /**
   * Poll a task until it settles.
   * @param {string} taskId
   * @param {{signal?: AbortSignal, onProgress?: (pct: number) => void}} opts
   * @returns {Promise<object>} the SUCCEEDED task (with model_urls)
   */
  async waitForTask(taskId, { signal, onProgress } = {}) {
    const POLL_MS = 8000;
    const MAX_POLLS = 120; // ~16 minutes hard ceiling
    for (let i = 0; i < MAX_POLLS; i++) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      await new Promise((r) => setTimeout(r, POLL_MS));
      let task;
      try {
        const res = await fetch(`${BASE}/image-to-3d/${taskId}`, { headers: this.#headers() });
        if (!res.ok) continue; // transient poll failure — keep trying
        task = await res.json();
      } catch {
        continue; // offline blip mid-poll; the next round may recover
      }
      if (task.status === 'SUCCEEDED') return task;
      if (task.status === 'FAILED' || task.status === 'CANCELED') {
        throw new Error(task.task_error?.message || `generation ${task.status.toLowerCase()}`);
      }
      onProgress?.(task.progress ?? 0);
    }
    throw new Error('generation timed out');
  }

  /**
   * Download the finished .glb. Meshy's asset CDN sends no CORS headers, so
   * a direct fetch is attempted first (in case that ever changes) and the
   * serverless relay gateway is the working path.
   */
  async fetchGLB(url) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.arrayBuffer();
    } catch { /* CORS-blocked — expected; fall through to the relay */ }
    const { CONFIG } = await import('../config.js');
    if (!CONFIG.GATEWAY_RELAY_URL) throw new Error('model download blocked (no relay gateway configured)');
    const relayed = await fetch(`${CONFIG.GATEWAY_RELAY_URL}?url=${encodeURIComponent(url)}`);
    if (!relayed.ok) throw new Error(`relay download failed (${relayed.status})`);
    return relayed.arrayBuffer();
  }
}
