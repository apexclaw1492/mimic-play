/**
 * AssetCache — on-device vault for generated .glb models (PRD §4).
 *
 * Meshy's output URLs are signed and eventually expire, so the heavy asset
 * is stored locally the moment it is downloaded (Cache API — comfortably
 * larger quota than localStorage). The cloud-side ledger keeps only the
 * manifest metadata; this mirrors the PRD's "assets live on device" rule.
 */
const CACHE_NAME = 'mimic-glb-v1';

/** Synthetic, stable cache key per Meshy task. */
const keyFor = (taskId) => `https://assets.mimic.local/glb/${encodeURIComponent(taskId)}`;

export const AssetCache = {
  async put(taskId, arrayBuffer) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(keyFor(taskId), new Response(arrayBuffer, {
        headers: { 'Content-Type': 'model/gltf-binary' },
      }));
      return true;
    } catch (err) {
      console.warn('[MIMIC:AssetCache] put failed', err);
      return false;
    }
  },

  /** @returns {Promise<ArrayBuffer|null>} */
  async get(taskId) {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(keyFor(taskId));
      return hit ? await hit.arrayBuffer() : null;
    } catch {
      return null;
    }
  },

  async delete(taskId) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(keyFor(taskId));
    } catch { /* best effort */ }
  },
};
