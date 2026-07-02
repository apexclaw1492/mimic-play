/**
 * SandboxWorld — the client-layer 3D scene and entity simulation.
 *
 * Owns the Sandbox Boundary Framework (PRD §3.3): a finite 64×64 grid with
 * category placement rules — structures snap to the grid, companions get a
 * wandering agent, props free-place with a simple gravity drop. Also owns
 * the visual half of the Blueprint Pipeline: hologram placeholders and the
 * dissolve-swap when a "cloud" asset lands.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from '../config.js';
import { AssetFactory } from './AssetFactory.js';
import { WeatherSystem } from './WeatherSystem.js';

const HALF = CONFIG.GRID_SIZE / 2;

export class SandboxWorld {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('../managers/SimulationStateManager.js').SimulationStateManager} state
   */
  constructor(canvas, state) {
    this.canvas = canvas;
    this.state = state;
    this.factory = new AssetFactory();
    this.entities = [];          // live entity records
    this.occupied = new Set();   // "x,z" cells claimed by entities
    this.placement = null;       // active tap-to-place session (presets)
    this.swaps = [];             // running dissolve animations
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.onPlace = null;         // callback(presetName, category, gridPos)
    this.onSelectEntity = null;  // callback(entity | null)
    this.onEntityMoved = null;   // callback(entity)
    this.selected = null;

    this.#buildScene();
    this.weather = new WeatherSystem(this.scene);
    this.#buildSelectionMarker();
    this.#bindPointer();
    this.applyRules(state.rules);
    this.renderer.setAnimationLoop(() => this.#tick());
  }

  /* ------------------------------------------------------------------ *
   *  Scene construction
   * ------------------------------------------------------------------ */

  #buildScene() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 500);
    this.camera.position.set(18, 22, 26);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(0, 0, 0);
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 90;
    this.controls.enableDamping = true;

    // Lighting rig — tinted by applyRules().
    this.hemi = new THREE.HemisphereLight(0xbdd8e8, 0x1a2630, 0.9);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.position.set(30, 45, 20);
    this.scene.add(this.hemi, this.sun);

    // The Grid Matrix: ground plane + boundary lines.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(CONFIG.GRID_SIZE, CONFIG.GRID_SIZE),
      new THREE.MeshStandardMaterial({ color: 0x14212b, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.name = 'ground';
    this.ground = ground;

    const grid = new THREE.GridHelper(CONFIG.GRID_SIZE, CONFIG.GRID_SIZE, 0x29e6ff, 0x1c3a48);
    grid.material.transparent = true;
    grid.material.opacity = 0.35;

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(CONFIG.GRID_SIZE, 0.02, CONFIG.GRID_SIZE)),
      new THREE.LineBasicMaterial({ color: 0x29e6ff }),
    );
    this.scene.add(ground, grid, edge);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
  }

  /* ------------------------------------------------------------------ *
   *  Rule-driven atmosphere (diagnostic output → visible world change)
   * ------------------------------------------------------------------ */

  applyRules(rules) {
    this.rules = { ...rules };
    this.weather?.applyRules(rules);
    if (rules.day_night_cycle === 'always_twilight') {
      this.scene.background = new THREE.Color(0x241a3e);
      this.scene.fog = new THREE.Fog(0x241a3e, 60, 160);
      this.hemi.color.set(0xc9a8ff);
      this.hemi.intensity = 0.8;
      this.sun.color.set(0xff9ecf);
      this.sun.intensity = 0.9;
      this.cycleSun = false;
    } else {
      this.scene.background = new THREE.Color(0x0a1622);
      this.scene.fog = new THREE.Fog(0x0a1622, 70, 180);
      this.hemi.color.set(0xbdd8e8);
      this.hemi.intensity = 1.2;
      this.sun.color.set(0xffffff);
      this.sun.intensity = 1.9;
      this.cycleSun = true; // slow day/night sweep in the tick loop
    }
  }

  /* ------------------------------------------------------------------ *
   *  Grid helpers
   * ------------------------------------------------------------------ */

  #cellKey(x, z) { return `${x},${z}`; }

  #clampToGrid(v, footprint = 1) {
    const margin = footprint / 2;
    return Math.max(-HALF + margin, Math.min(HALF - margin, v));
  }

  /** Snap a world coordinate to cell centers; structures snap to 2-unit lines. */
  snapPosition(x, z, category) {
    if (category === 'structure') {
      return [this.#clampToGrid(Math.round(x / 2) * 2, 6), this.#clampToGrid(Math.round(z / 2) * 2, 6)];
    }
    return [this.#clampToGrid(Math.round(x - 0.5) + 0.5), this.#clampToGrid(Math.round(z - 0.5) + 0.5)];
  }

  /** Find a free cell spiraling out from the center — hologram auto-spawn. */
  findFreeCell(category) {
    const step = category === 'structure' ? 8 : 2;
    for (let r = 0; r < HALF; r += step) {
      for (let attempt = 0; attempt < 14; attempt++) {
        const a = Math.random() * Math.PI * 2;
        const [x, z] = this.snapPosition(Math.cos(a) * r, Math.sin(a) * r, category);
        if (!this.occupied.has(this.#cellKey(x, z))) return [x, z];
      }
    }
    return null; // grid saturated
  }

  /* ------------------------------------------------------------------ *
   *  Entity lifecycle
   * ------------------------------------------------------------------ */

  #addEntity(object3D, category, x, z, extra = {}) {
    object3D.position.set(x, extra.dropFrom ?? 0, z);
    this.scene.add(object3D);
    const entity = {
      id: `ent_${this.entities.length}_${Date.now().toString(36)}`,
      assetId: null,
      category,
      object3D,
      gridPosition: [x, 0, z],
      isHologram: false,
      // companion agent state
      wanderTarget: null,
      wanderWait: Math.random() * 2,
      // prop gravity drop state
      fallVelocity: extra.dropFrom ? 0 : null,
      ...extra,
    };
    this.entities.push(entity);
    this.occupied.add(this.#cellKey(x, z));
    return entity;
  }

  hasEntity(entity) {
    return this.entities.includes(entity);
  }

  /* ------------------------------------------------------------------ *
   *  Selection & manipulation (Phase 1: The Living Grid)
   * ------------------------------------------------------------------ */

  #buildSelectionMarker() {
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.45, 40),
      new THREE.MeshBasicMaterial({ color: 0xffb454, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  selectEntity(entity) {
    this.selected = entity ?? null;
    this.marker.visible = !!entity;
    if (entity) {
      const big = entity.category === 'structure';
      this.marker.scale.setScalar(big ? 3.2 : 1);
    }
    this.onSelectEntity?.(this.selected);
  }

  /** Resolve a screen tap to the entity whose mesh was hit (if any). */
  #raycastEntities(clientX, clientY) {
    this.pointerNDC.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const roots = this.entities.map((e) => e.object3D);
    const hits = this.raycaster.intersectObjects(roots, true);
    if (!hits.length) return null;
    // walk up from the hit mesh to the entity's root group
    let obj = hits[0].object;
    while (obj && !roots.includes(obj)) obj = obj.parent;
    return this.entities.find((e) => e.object3D === obj) ?? null;
  }

  /** Pick up an entity: it follows the pointer until dropped on a free cell. */
  beginMove(entity) {
    if (!entity || this.placement) return;
    const [ox, , oz] = entity.gridPosition;
    this.occupied.delete(this.#cellKey(ox, oz)); // its own cell becomes free
    entity.moving = true; // AI + gravity pause while carried
    this.placement = { mode: 'move', entity, originCell: [ox, oz] };
    entity.object3D.position.y = 1.2; // visibly lifted by the "tractor field"
  }

  /** Rotate the selected entity 45° about Y. Returns the new heading (rad). */
  rotateEntity(entity) {
    if (!entity) return 0;
    entity.object3D.rotation.y = (entity.object3D.rotation.y + Math.PI / 4) % (Math.PI * 2);
    return entity.object3D.rotation.y;
  }

  /** Permanently remove an entity from the grid and free its resources. */
  removeEntity(entity) {
    const i = this.entities.indexOf(entity);
    if (i < 0) return;
    if (this.selected === entity) this.selectEntity(null);
    this.entities.splice(i, 1);
    this.occupied.delete(this.#cellKey(entity.gridPosition[0], entity.gridPosition[2]));
    this.scene.remove(entity.object3D);
    this.factory.disposeObject(entity.object3D);
  }

  /** Instant placeholder spawn — called by AssetIngestionManager. */
  spawnHologram(category) {
    const cell = this.findFreeCell(category);
    if (!cell) return null;
    const holo = this.factory.createHologram(category);
    const entity = this.#addEntity(holo, category, cell[0], cell[1]);
    entity.isHologram = true;
    return entity;
  }

  /** Dissolve-swap the hologram for the finished photo asset (PRD §3.2). */
  resolveHologram(entity, texture, category) {
    this.#swapIn(entity, this.factory.createFromPhoto(texture, category));
  }

  /** Dissolve-swap the hologram for a real cloud-generated 3D object. */
  resolveHologramWithObject(entity, obj, category) {
    this.#swapIn(entity, this.normalizeImport(obj, category));
  }

  #swapIn(entity, finished) {
    finished.position.copy(entity.object3D.position);
    finished.rotation.y = entity.object3D.rotation.y;
    finished.scale.setScalar(0.01);
    this.scene.add(finished);

    // Digital dissolve: hologram fades/expands out while the asset scales in.
    this.swaps.push({ out: entity.object3D, in: finished, t: 0 });
    entity.object3D = finished;
    entity.isHologram = false;
  }

  /* ------------------------------------------------------------------ *
   *  Real .glb assets (Phase 2: True Molecular Imaging)
   * ------------------------------------------------------------------ */

  /** Parse a .glb binary into a scene-ready object. */
  loadGLB(arrayBuffer) {
    this.gltfLoader ??= new GLTFLoader();
    return new Promise((resolve, reject) => {
      this.gltfLoader.parse(arrayBuffer, '', (gltf) => resolve(gltf.scene), reject);
    });
  }

  /**
   * Fit an imported model to its category's footprint: uniform-scale to a
   * target size, center on the cell, rest it on the ground. The model keeps
   * its own materials/textures — this only fixes scale and origin.
   */
  normalizeImport(obj, category) {
    const target = category === 'structure' ? 6 : category === 'companion' ? 1.6 : 1.6;
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = target / maxDim;

    const container = new THREE.Group();
    container.add(obj);
    obj.scale.setScalar(scale);
    // Recenter: bbox center → cell center (x/z), bbox floor → y=0.
    box.setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    obj.position.x -= center.x;
    obj.position.z -= center.z;
    obj.position.y -= box.min.y;
    if (category === 'companion') container.userData.bobs = true;
    return container;
  }

  /** Rebuild a scanned asset from its vaulted .glb (session restore). */
  async spawnScanFromGLB(record, arrayBuffer) {
    const obj = this.normalizeImport(await this.loadGLB(arrayBuffer), record.type);
    const [x, , z] = record.position ?? [0, 0, 0];
    const e = this.#addEntity(obj, record.type, x, z);
    e.assetId = record.asset_id;
    return e;
  }

  /** Spawn a preset blueprint (free tier) at a specific grid position. */
  spawnPreset(presetName, category, x, z, assetId = null) {
    const obj = this.factory.createPreset(presetName);
    const dropFrom = category === 'prop' ? 6 : 0; // props obey gravity
    const e = this.#addEntity(obj, category, x, z, { dropFrom });
    e.assetId = assetId;
    return e;
  }

  /** Rebuild a scanned asset from its ledger thumbnail (reload recovery). */
  async spawnScanFromThumbnail(record) {
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('thumbnail decode failed'));
        img.src = record.thumbnail;
      });
      const tex = new THREE.Texture(img);
      tex.needsUpdate = true;
      tex.colorSpace = THREE.SRGBColorSpace;
      const obj = this.factory.createFromPhoto(tex, record.type);
      const [x, , z] = record.position ?? [0, 0, 0];
      const e = this.#addEntity(obj, record.type, x, z);
      e.assetId = record.asset_id;
      return e;
    } catch (err) {
      console.warn('[MIMIC:World] could not restore asset', record.asset_id, err);
      return null;
    }
  }

  createTextureFromCanvas(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* ------------------------------------------------------------------ *
   *  Tap-to-place mode (preset blueprints)
   * ------------------------------------------------------------------ */

  beginPlacement(presetName, category) {
    this.cancelPlacement();
    const ghost = this.factory.createPreset(presetName);
    ghost.traverse((o) => {
      if (o.isMesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => { m.transparent = true; m.opacity = 0.45; });
      }
    });
    this.scene.add(ghost);
    this.placement = { presetName, category, ghost };
  }

  cancelPlacement() {
    if (!this.placement) return;
    if (this.placement.mode === 'move') {
      // Return the carried entity to where it was picked up.
      const { entity, originCell } = this.placement;
      entity.moving = false;
      entity.gridPosition = [originCell[0], 0, originCell[1]];
      entity.object3D.position.set(originCell[0], 0, originCell[1]);
      this.occupied.add(this.#cellKey(originCell[0], originCell[1]));
    } else {
      this.scene.remove(this.placement.ghost);
      this.factory.disposeObject(this.placement.ghost);
    }
    this.placement = null;
  }

  #bindPointer() {
    let downAt = null;
    this.canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!downAt) return;
      const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
      downAt = null;
      if (moved > 8) return; // it was an orbit drag, not a tap

      if (this.placement?.mode === 'move') {
        // Drop the carried entity on a free cell.
        const { entity } = this.placement;
        const hit = this.#raycastGround(e.clientX, e.clientY);
        if (!hit) return;
        const [x, z] = this.snapPosition(hit.x, hit.z, entity.category);
        if (this.occupied.has(this.#cellKey(x, z))) return; // occupied — keep carrying
        this.placement = null;
        entity.moving = false;
        entity.gridPosition = [x, 0, z];
        entity.object3D.position.set(x, 0, z);
        this.occupied.add(this.#cellKey(x, z));
        if (entity.category === 'prop') { entity.object3D.position.y = 2.5; entity.fallVelocity = 0; }
        this.onEntityMoved?.(entity);
        return;
      }

      if (this.placement) {
        // Preset blueprint placement.
        const hit = this.#raycastGround(e.clientX, e.clientY);
        if (!hit) return;
        const { presetName, category } = this.placement;
        const [x, z] = this.snapPosition(hit.x, hit.z, category);
        if (this.occupied.has(this.#cellKey(x, z))) return; // cell taken — keep placing
        this.cancelPlacement();
        this.onPlace?.(presetName, category, [x, 0, z]);
        return;
      }

      // No active session: a tap selects (or deselects) an entity.
      this.selectEntity(this.#raycastEntities(e.clientX, e.clientY));
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.placement) return;
      const hit = this.#raycastGround(e.clientX, e.clientY);
      if (!hit) return;
      if (this.placement.mode === 'move') {
        const { entity } = this.placement;
        const [x, z] = this.snapPosition(hit.x, hit.z, entity.category);
        entity.object3D.position.set(x, 1.2, z);
      } else {
        const [x, z] = this.snapPosition(hit.x, hit.z, this.placement.category);
        this.placement.ghost.position.set(x, 0, z);
      }
    });
  }

  #raycastGround(clientX, clientY) {
    this.pointerNDC.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.camera.updateMatrixWorld(); // rays must never use a stale frame's matrix
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObject(this.ground, false);
    return hits.length ? hits[0].point : null;
  }

  /* ------------------------------------------------------------------ *
   *  Simulation tick
   * ------------------------------------------------------------------ */

  #tick() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.elapsed += dt;
    this.controls.update();

    // Slow day/night sweep (standard cycle only).
    if (this.cycleSun) {
      const a = this.elapsed * 0.05;
      this.sun.position.set(Math.cos(a) * 45, 30 + Math.sin(a) * 20, Math.sin(a * 0.7) * 30);
    }

    for (const e of this.entities) {
      if (e.moving) continue; // carried by the tractor field — AI/physics paused
      if (e.isHologram) this.#pulseHologram(e, dt);
      else if (e.category === 'companion') this.#updateCompanion(e, dt);
      if (e.fallVelocity !== null && e.fallVelocity !== undefined) this.#updateFall(e, dt);
    }
    this.#updateSwaps(dt);
    this.weather.update(dt, this.elapsed);

    // Selection ring tracks its entity (companions wander while selected).
    if (this.selected && this.marker.visible) {
      this.marker.position.set(this.selected.object3D.position.x, 0.03, this.selected.object3D.position.z);
      this.marker.material.opacity = 0.6 + Math.sin(this.elapsed * 4) * 0.25;
    }
    this.renderer.render(this.scene, this.camera);
  }

  #pulseHologram(e, dt) {
    const p = e.object3D.userData.holoPulse;
    if (!p) return;
    const s = 1 + Math.sin(this.elapsed * 3) * 0.06;
    p.mesh.scale.setScalar(s);
    p.mesh.rotation.y += dt * 0.8;
    p.ring.material.opacity = 0.25 + (Math.sin(this.elapsed * 3) + 1) * 0.12;
  }

  /** Basic wandering agent — the MVP stand-in for a NavMesh (PRD §3.3). */
  #updateCompanion(e, dt) {
    // Life-sim coupling: a depleted companion drags its feet; a thriving one
    // is quick. needs live on the entity and are decayed by the LifeDirector.
    const vitality = e.needs ? (e.needs.hunger + e.needs.happiness) / 200 : 1;
    const speed = (this.rules?.NPC_aggro ? 3.2 : 1.6) * (0.35 + vitality * 0.85);
    const obj = e.object3D;
    if (!e.wanderTarget) {
      e.wanderWait -= dt;
      if (e.wanderWait <= 0) {
        const [x, z] = this.snapPosition(
          obj.position.x + (Math.random() - 0.5) * 16,
          obj.position.z + (Math.random() - 0.5) * 16,
          'companion',
        );
        e.wanderTarget = new THREE.Vector3(x, 0, z);
      }
    } else {
      const to = e.wanderTarget.clone().sub(obj.position);
      to.y = 0;
      const dist = to.length();
      if (dist < 0.15) {
        e.wanderTarget = null;
        e.wanderWait = 1 + Math.random() * 3;
      } else {
        to.normalize();
        obj.position.addScaledVector(to, Math.min(speed * dt, dist));
        obj.rotation.y = Math.atan2(to.x, to.z);
      }
    }
    // Locomotion flavor: drones hover, critters bob with each "step".
    const base = obj.userData.hovers ? 0.25 + Math.sin(this.elapsed * 2 + obj.id) * 0.12 : 0;
    obj.position.y = base + (obj.userData.bobs && e.wanderTarget ? Math.abs(Math.sin(this.elapsed * 8)) * 0.08 : 0);
  }

  /** Gravity drop for freshly placed props — scaled by the gravity rule. */
  #updateFall(e, dt) {
    const g = 20 * (this.rules?.gravity ?? 1);
    e.fallVelocity += g * dt;
    e.object3D.position.y -= e.fallVelocity * dt;
    if (e.object3D.position.y <= 0) {
      e.object3D.position.y = 0;
      e.fallVelocity = null; // landed
    }
  }

  /** Animate hologram → asset dissolve swaps. */
  #updateSwaps(dt) {
    for (let i = this.swaps.length - 1; i >= 0; i--) {
      const s = this.swaps[i];
      s.t += dt / 1.1; // ~1.1s effect
      const k = Math.min(s.t, 1);
      // Outgoing hologram: expand + fade.
      s.out.scale.setScalar(1 + k * 0.8);
      s.out.traverse((o) => {
        if (o.isMesh && o.material?.opacity !== undefined) o.material.opacity = (1 - k) * 0.55;
      });
      // Incoming asset: pop in with a slight overshoot.
      const pop = k < 0.8 ? (k / 0.8) : 1 + Math.sin((k - 0.8) * Math.PI * 5) * 0.05 * (1 - k);
      s.in.scale.setScalar(Math.max(0.01, pop));
      if (k >= 1) {
        this.scene.remove(s.out);
        this.factory.disposeObject(s.out);
        s.in.scale.setScalar(1);
        this.swaps.splice(i, 1);
      }
    }
  }

  /** Remove every entity (used by RESET). */
  clearAllEntities() {
    for (const e of this.entities) {
      this.scene.remove(e.object3D);
      this.factory.disposeObject(e.object3D);
    }
    this.entities = [];
    this.occupied.clear();
    this.cancelPlacement();
  }
}
