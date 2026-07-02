/**
 * AssetIngestionManager — DYNAMIC BLUEPRINT PIPELINE (PRD deliverable #2).
 *
 * Implements the Just-in-Time Blueprint flow (PRD §3.2):
 *
 *   [photo] → instant Holographic Containment Field in the world
 *           → async (mock) HTTP dispatch to the 3D mesh gateway
 *           → non-blocking simulated processing delay
 *           → hologram dissolves into the finished, photo-textured 3D asset
 *
 * Gameplay never blocks: the hologram is a fully placed, live entity while
 * the "cloud" works. The mock gateway mirrors the real request/response
 * shape (Tripo3D/Meshy-style job objects) so swapping in the production
 * endpoint touches only `#dispatchToCloud`.
 */
import { CONFIG } from '../config.js';
import { AssetCache } from './AssetCache.js';

export class AssetIngestionManager {
  /**
   * @param {object} deps
   * @param {import('./SimulationStateManager.js').SimulationStateManager} deps.state
   * @param {import('./CloudCreditGate.js').CloudCreditGate} deps.creditGate
   * @param {import('../world/SandboxWorld.js').SandboxWorld} deps.world
   * @param {(msg: string, level?: string) => void} deps.notify  HUD feed hook
   * @param {import('./MeshyProvider.js').MeshyProvider} [deps.meshProvider]
   *        optional live 2D→3D provider; when its uplink is connected the
   *        pipeline goes to the real cloud instead of the simulator
   */
  constructor({ state, creditGate, world, notify, meshProvider }) {
    if (!state || !creditGate || !world) {
      throw new Error('AssetIngestionManager missing required dependencies');
    }
    this.state = state;
    this.creditGate = creditGate;
    this.world = world;
    this.notify = notify ?? (() => {});
    this.meshProvider = meshProvider ?? null;
    /** @type {Map<string, {abort: AbortController}>} in-flight jobs */
    this.activeJobs = new Map();
  }

  /**
   * Entry point for the SCAN OBJECT flow.
   * @param {File|Blob} photoSource  the captured/selected image
   * @param {'structure'|'companion'|'prop'} category
   * @returns {Promise<boolean>} true if a job was dispatched
   */
  async TriggerPhotoIngestion(photoSource, category = 'prop') {
    // -- 0. Security gate: never let an over-budget call reach the cloud. --
    const verdict = this.creditGate.validate();
    if (!verdict.ok) {
      this.notify(`⛔ GATE REFUSED :: ${verdict.reason}`, 'err');
      return false;
    }
    if (!(photoSource instanceof Blob)) {
      this.notify('⛔ INGEST FAILED :: no readable image supplied.', 'err');
      return false;
    }

    // -- 1. Local vision pre-check: decode + downscale into the PRD texture
    //       envelope (≤1024²). Fails fast on corrupt files. --
    let prepared;
    try {
      prepared = await this.#prepareImage(photoSource);
    } catch (err) {
      console.error('[MIMIC:Ingest] image decode failed', err);
      this.notify('⛔ INGEST FAILED :: image could not be decoded.', 'err');
      return false;
    }

    // -- 2. INSTANT placeholder: a live Holographic Containment Field entity
    //       drops into the grid immediately. Gameplay continues. --
    const entity = this.world.spawnHologram(category);
    if (!entity) {
      this.notify('⛔ GRID SATURATED :: no free cell for containment field.', 'err');
      return false;
    }

    // Register in the ledger up-front so a mid-flight reload still knows the
    // asset exists (it re-materializes from the stored thumbnail).
    const record = this.state.registerAsset({
      type: category,
      origin: 'scan',
      thumbnail: prepared.thumbnailDataURL,
      position: entity.gridPosition,
    });
    entity.assetId = record.asset_id;

    // -- 3. Bill the credit only once the job actually dispatches. --
    this.creditGate.commit();
    const { remaining, total } = this.creditGate.getBalance();
    const live = !!this.meshProvider?.isLive();
    this.notify(
      live
        ? `▣ CONTAINMENT FIELD DEPLOYED :: LIVE molecular imaging dispatched — expect 1–4 min (${remaining}/${total} credits left)`
        : `▣ CONTAINMENT FIELD DEPLOYED :: molecular imaging dispatched (${remaining}/${total} credits left)`,
    );

    // -- 4. Async cloud round-trip. Non-blocking by construction. --
    const jobId = record.asset_id;
    const abort = new AbortController();
    this.activeJobs.set(jobId, { abort });
    const job = live
      ? this.#runLiveJob(jobId, record, entity, prepared, category, abort.signal)
      : this.#runJob(jobId, entity, prepared, category, abort.signal);
    job.catch((err) => console.error('[MIMIC:Ingest] job crashed', err))
      .finally(() => this.activeJobs.delete(jobId));
    return true;
  }

  /**
   * LIVE pipeline (Phase 2): photo → Meshy image-to-3D → .glb → grid.
   * The hologram remains a live entity the whole time; progress is streamed
   * to the HUD feed and the inspector.
   */
  async #runLiveJob(jobId, record, entity, prepared, category, signal) {
    try {
      // a) Submit the capture.
      const taskId = await this.meshProvider.createImageTask(prepared.uploadDataURL);
      record.meshy_task_id = taskId;
      this.state.save();

      // b) Poll to completion, surfacing progress in ~25% steps.
      let lastBucket = -1;
      const task = await this.meshProvider.waitForTask(taskId, {
        signal,
        onProgress: (pct) => {
          entity.progress = pct;
          const bucket = Math.floor(pct / 25);
          if (bucket > lastBucket && pct > 0) {
            lastBucket = bucket;
            this.notify(`◌ MOLECULAR RECONSTRUCTION :: ${pct}%`);
          }
        },
      });

      // c) Persist the source URL + vault the binary on-device (PRD §4).
      const glbUrl = task.model_urls?.glb;
      if (!glbUrl) throw new Error('no .glb in Meshy result');
      record.source_api_url = glbUrl;
      this.state.save();
      const buffer = await this.meshProvider.fetchGLB(glbUrl);
      await AssetCache.put(taskId, buffer);

      // d) Materialize.
      if (!signal.aborted && this.world.hasEntity(entity)) {
        const obj = await this.world.loadGLB(buffer);
        entity.progress = null;
        this.world.resolveHologramWithObject(entity, obj, category);
        this.notify(`✦ MODEL INTEGRATION COMPLETE :: true 3D ${category} materialized from your photo.`, 'ok');
      }
    } catch (err) {
      if (signal.aborted) return;
      console.error('[MIMIC:Ingest] live job failed', err);
      entity.progress = null;
      // Graceful degradation: the operator still gets a personalized asset —
      // the photo-textured procedural mesh — instead of a stranded hologram.
      if (this.world.hasEntity(entity) && prepared.texture) {
        this.world.resolveHologram(entity, prepared.texture, category);
        this.notify(`⚠ TRUE-3D LINK FAILED (${err.message}) :: photo-forge fallback materialized.`, 'warn');
      } else {
        this.notify(`⚠ LIVE IMAGING FAILED :: ${err.message}. Containment field held in stasis.`, 'warn');
      }
    }
  }

  /** The asynchronous tail of an ingestion job. */
  async #runJob(jobId, entity, prepared, category, signal) {
    try {
      await this.#dispatchToCloud({ category, bytes: prepared.byteLength }, signal);
      // -- 5. Resolve: dissolve the hologram into the finished asset. --
      if (!signal.aborted && this.world.hasEntity(entity)) {
        this.world.resolveHologram(entity, prepared.texture, category);
        this.notify(`✦ MODEL INTEGRATION COMPLETE :: ${category} asset materialized.`, 'ok');
      }
    } catch (err) {
      if (signal.aborted) return;
      // Lost connectivity / gateway failure: the hologram stays in the world
      // as a visible "pending" artifact rather than vanishing silently.
      console.error('[MIMIC:Ingest] cloud job failed', err);
      this.notify(`⚠ CLOUD LINK UNSTABLE :: ${err.message}. Containment field held in stasis.`, 'warn');
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  /**
   * MOCK gateway call. Mirrors a real serverless dispatch:
   *   POST /ingest { category, size } → 202 { job_id } → poll → { model_url }
   * The production implementation replaces the timer with fetch() calls to
   * the credit-checking gateway in front of Tripo3D/Meshy.
   */
  async #dispatchToCloud(payload, signal) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('device offline');
    }
    // Simulated processing time with light jitter, honoring aborts.
    const latency = CONFIG.SIMULATED_LATENCY_MS * (0.85 + Math.random() * 0.3);
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, latency);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new DOMException('aborted', 'AbortError'));
      }, { once: true });
    });
    return {
      status: 'succeeded',
      job_id: `job_${Date.now().toString(36)}`,
      model_url: `https://api.mimic-mock.local/outputs/${Date.now().toString(36)}.glb`,
      payload_echo: payload,
    };
  }

  /**
   * Decode + downscale a photo into (a) a THREE texture within the PRD
   * envelope and (b) a small thumbnail data-URL for ledger persistence.
   */
  async #prepareImage(blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      const texCanvas = this.#drawScaled(bitmap, CONFIG.MAX_TEXTURE_SIZE);
      const thumbCanvas = this.#drawScaled(bitmap, CONFIG.LEDGER_THUMBNAIL_SIZE);
      return {
        texture: this.world.createTextureFromCanvas(texCanvas),
        thumbnailDataURL: thumbCanvas.toDataURL('image/jpeg', 0.8),
        // Full-envelope JPEG for the live 2D→3D API (data URI upload).
        uploadDataURL: texCanvas.toDataURL('image/jpeg', 0.85),
        byteLength: blob.size,
      };
    } finally {
      bitmap.close(); // release decoder memory promptly
    }
  }

  #drawScaled(bitmap, maxEdge) {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Abort all in-flight jobs (scene teardown / reset). */
  dispose() {
    for (const { abort } of this.activeJobs.values()) abort.abort();
    this.activeJobs.clear();
  }
}
