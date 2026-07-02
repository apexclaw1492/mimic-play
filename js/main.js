/**
 * Project M.I.M.I.C. — client entry point.
 *
 * Wires the core managers together:
 *   SimulationStateManager  (local data engine / ledger)
 *   LocalDialogueEngine     (on-device rules + dialogue, keyword fallback)
 *   CloudCreditGate         (monetization gate in front of the cloud)
 *   AssetIngestionManager   (photo → hologram → 3D asset pipeline)
 *   AudioEngine             (procedural WebAudio sound design)
 * plus the SandboxWorld renderer, the LifeDirector (companion needs sim),
 * the entity inspector, and the boot-sequence TerminalUI.
 */
import { CONFIG } from './config.js';
import { SimulationStateManager } from './managers/SimulationStateManager.js';
import { CloudCreditGate } from './managers/CloudCreditGate.js';
import { LocalDialogueEngine } from './managers/LocalDialogueEngine.js';
import { AssetIngestionManager } from './managers/AssetIngestionManager.js';
import { AudioEngine } from './managers/AudioEngine.js';
import { MeshyProvider, Uplink } from './managers/MeshyProvider.js';
import { AssetCache } from './managers/AssetCache.js';
import { SandboxWorld } from './world/SandboxWorld.js';
import { TerminalUI } from './ui/TerminalUI.js';

/* ---------------- HUD helpers ---------------- */

const feedEl = document.getElementById('hud-feed');
function notify(msg, level = 'info') {
  const line = document.createElement('div');
  line.className = `feed-line ${level === 'err' ? 'err' : level === 'warn' ? 'warn' : ''}`;
  line.textContent = msg;
  feedEl.appendChild(line);
  while (feedEl.children.length > 5) feedEl.removeChild(feedEl.firstChild);
  setTimeout(() => line.remove(), 9000);
  // Sound design hooks: the feed doubles as the game's event bus.
  if (level === 'err') audio.buzz();
  else if (msg.includes('INTEGRATION COMPLETE')) audio.shimmer();
}

/* ---------------- bootstrap ---------------- */

const state = new SimulationStateManager();
const creditGate = new CloudCreditGate(state);
const dialogue = new LocalDialogueEngine(state);
const terminal = new TerminalUI();
const audio = new AudioEngine();
const world = new SandboxWorld(document.getElementById('viewport'), state);
const meshProvider = new MeshyProvider();
const ingestion = new AssetIngestionManager({ state, creditGate, world, notify, meshProvider });

const hudTop = document.getElementById('hud-top');
const hudBottom = document.getElementById('hud-bottom');
const hudTheme = document.getElementById('hud-theme');
const hudCredits = document.getElementById('hud-credits');
const tierSelect = document.getElementById('hud-tier');
const scanBtn = document.getElementById('btn-scan');
const scanFile = document.getElementById('scan-file');
const scanCategory = document.getElementById('scan-category');
const placementHint = document.getElementById('placement-hint');
const muteBtn = document.getElementById('btn-mute');

document.getElementById('btn-archive').textContent = `v${CONFIG.VERSION}`;

// Autoplay policy: the audio context can only start on a user gesture.
window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
muteBtn.textContent = audio.muted ? 'MUTED' : 'SND';
muteBtn.addEventListener('click', () => {
  audio.unlock();
  muteBtn.textContent = audio.toggleMute() ? 'MUTED' : 'SND';
});

function refreshHUD() {
  const { tier, used, total } = creditGate.getBalance();
  hudCredits.textContent = total > 0 ? `GEN CREDITS ${total - used}/${total}` : 'GEN CREDITS 0 (presets only)';
  tierSelect.value = tier;
  scanBtn.disabled = !creditGate.validate().ok;
  hudTheme.textContent = `:: ${state.ledger.simulation_state.current_theme.toUpperCase()}`;
}

state.onChange((kind) => {
  if (kind === 'monetization' || kind === 'rules') refreshHUD();
  if (kind === 'rules') world.applyRules(state.rules);
});

/* ---------------- Cloud Uplink (Phase 2: True Molecular Imaging) ---------------- */

const uplinkPanel = document.getElementById('uplink');
const uplinkBtn = document.getElementById('btn-uplink');
const uplinkKeyInput = document.getElementById('uplink-key');
const uplinkStatus = document.getElementById('uplink-status');

function refreshUplinkUI(statusText) {
  const live = Uplink.isLive();
  uplinkBtn.textContent = live ? '● UPLINK' : 'UPLINK';
  uplinkBtn.classList.toggle('live', live);
  if (statusText) uplinkStatus.textContent = statusText;
  else if (!live) uplinkStatus.textContent = 'LINK STATUS :: OFFLINE — SIMULATED PIPELINE ACTIVE';
}

async function verifyUplink() {
  try {
    const balance = await meshProvider.checkBalance();
    refreshUplinkUI(`LINK STATUS :: ESTABLISHED ✦ ${balance} MESH CREDITS AVAILABLE`);
    return true;
  } catch (err) {
    refreshUplinkUI(`LINK STATUS :: REJECTED — ${err.message}`);
    return false;
  }
}

uplinkBtn.addEventListener('click', () => {
  uplinkPanel.classList.toggle('hidden');
  if (!uplinkPanel.classList.contains('hidden') && Uplink.isLive()) verifyUplink();
});
document.getElementById('uplink-close').addEventListener('click', () => uplinkPanel.classList.add('hidden'));

document.getElementById('uplink-connect').addEventListener('click', async () => {
  const key = uplinkKeyInput.value.trim();
  if (!key) return;
  Uplink.setKey(key);
  uplinkKeyInput.value = '';
  refreshUplinkUI('LINK STATUS :: HANDSHAKING…');
  if (await verifyUplink()) {
    audio.shimmer();
    notify('◈ CLOUD UPLINK ESTABLISHED :: scans now produce TRUE 3D models.', 'ok');
  } else {
    Uplink.setKey('');
    refreshUplinkUI();
    audio.buzz();
  }
});

document.getElementById('uplink-disconnect').addEventListener('click', () => {
  Uplink.setKey('');
  refreshUplinkUI();
  notify('◌ UPLINK SEVERED :: simulated pipeline restored.');
});

// Convenience import: visiting index.html#uplink=msy_... connects instantly
// (fragments never reach any server; the hash is scrubbed immediately).
if (location.hash.startsWith('#uplink=')) {
  Uplink.setKey(decodeURIComponent(location.hash.slice(8)));
  history.replaceState(null, '', location.pathname + location.search);
  verifyUplink().then((ok) => {
    if (ok) notify('◈ CLOUD UPLINK IMPORTED :: true molecular imaging armed.', 'ok');
    else Uplink.setKey('');
  });
}
refreshUplinkUI();

/* ---------------- LifeDirector: companion needs simulation ---------------- */

const MOODS = [
  [80, 'MOOD :: RADIANT ✦'],
  [55, 'MOOD :: CONTENT'],
  [30, 'MOOD :: RESTLESS'],
  [0, 'MOOD :: DEPLETED ⚠'],
];

const recordFor = (entity) =>
  state.ledger.inventory_manifest.find((a) => a.asset_id === entity.assetId);

let unitCounter = state.ledger.inventory_manifest.length;
function defaultName(entity) {
  unitCounter += 1;
  return `${entity.category === 'companion' ? 'UNIT' : 'OBJ'}-${String(unitCounter).padStart(2, '0')}`;
}

/**
 * Hydrate life-sim data onto entities (idempotent — also heals entities that
 * arrive later via scans or session restore), then decay needs once per tick.
 */
let saveCountdown = 10;
setInterval(() => {
  const decayBoost = 1 + (state.rules.decay_rate ?? 0) * 10; // survival worlds are hungrier
  let companionsAlive = false;
  for (const e of world.entities) {
    const rec = recordFor(e);
    if (!rec) continue;
    if (!rec.name) rec.name = defaultName(e);
    e.name = rec.name;
    if (e.category !== 'companion') continue;
    companionsAlive = true;
    if (!rec.needs) rec.needs = { hunger: 100, happiness: 100 };
    e.needs = rec.needs; // shared reference: mutations persist via ledger saves
    if (e.isHologram) continue; // still materializing — nothing to sustain yet
    rec.needs.hunger = Math.max(0, rec.needs.hunger - 0.09 * decayBoost);
    const starving = rec.needs.hunger <= 5 ? 0.18 : 0.045;
    rec.needs.happiness = Math.max(0, rec.needs.happiness - starving * decayBoost);
  }
  if (companionsAlive && --saveCountdown <= 0) {
    saveCountdown = 10;
    state.save(); // persist drifting needs at a gentle cadence, not per tick
  }
  if (inspector.entity) refreshInspector();
}, 1000);

/* ---------------- entity inspector ---------------- */

const inspector = {
  root: document.getElementById('inspector'),
  name: document.getElementById('insp-name'),
  meta: document.getElementById('insp-meta'),
  needs: document.getElementById('insp-needs'),
  barHunger: document.getElementById('bar-hunger'),
  barHappy: document.getElementById('bar-happy'),
  mood: document.getElementById('insp-mood'),
  entity: null,
};

function refreshInspector() {
  const e = inspector.entity;
  if (!e) return;
  inspector.name.textContent = e.name ?? recordFor(e)?.name ?? e.category.toUpperCase();
  const rec = recordFor(e);
  inspector.meta.textContent =
    `${e.category.toUpperCase()} · ${rec?.origin === 'scan' ? 'MOLECULAR SCAN' : 'PRESET BLUEPRINT'}` +
    (e.isHologram ? ` · MATERIALIZING${e.progress ? ` ${e.progress}%` : '…'}` : '');
  const isCompanion = e.category === 'companion' && e.needs && !e.isHologram;
  inspector.needs.classList.toggle('hidden', !isCompanion);
  document.querySelectorAll('.insp-companion').forEach((b) => b.classList.toggle('hidden', !isCompanion));
  if (isCompanion) {
    const { hunger, happiness } = e.needs;
    inspector.barHunger.style.width = `${hunger}%`;
    inspector.barHunger.classList.toggle('low', hunger < 30);
    inspector.barHappy.style.width = `${happiness}%`;
    inspector.barHappy.classList.toggle('low', happiness < 30);
    inspector.mood.textContent = MOODS.find(([min]) => (hunger + happiness) / 2 >= min)[1];
  }
}

world.onSelectEntity = (entity) => {
  inspector.entity = entity;
  inspector.root.classList.toggle('hidden', !entity);
  if (entity) {
    audio.blip(660, 0.05);
    refreshInspector();
  }
};

document.getElementById('insp-close').addEventListener('click', () => world.selectEntity(null));

document.getElementById('act-feed').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e?.needs) return;
  e.needs.hunger = Math.min(100, e.needs.hunger + 40);
  e.needs.happiness = Math.min(100, e.needs.happiness + 8);
  state.save();
  audio.chirp();
  notify(`♥ ${e.name} RESUPPLIED :: energy restored.`);
  refreshInspector();
});

document.getElementById('act-pet').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e?.needs) return;
  e.needs.happiness = Math.min(100, e.needs.happiness + 25);
  state.save();
  audio.chirp();
  notify(`♥ ${e.name} MORALE BOOSTED :: affection registered.`);
  refreshInspector();
});

document.getElementById('act-rename').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e) return;
  const rec = recordFor(e);
  const name = prompt('Designate this entity:', e.name ?? '');
  if (name?.trim() && rec) {
    rec.name = name.trim().slice(0, 24).toUpperCase();
    e.name = rec.name;
    state.save();
    audio.blip(880, 0.06);
    refreshInspector();
  }
});

document.getElementById('act-move').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e) return;
  inspector.root.classList.add('hidden');
  world.beginMove(e);
  placementHint.textContent = 'tap / click the grid to drop — ESC to cancel';
  placementHint.classList.remove('hidden');
  audio.blip(520, 0.08);
});

document.getElementById('act-rotate').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e) return;
  const rad = world.rotateEntity(e);
  const rec = recordFor(e);
  if (rec) { rec.rotation = rad; state.save(); }
  audio.blip(700, 0.05, 'triangle');
});

document.getElementById('act-delete').addEventListener('click', () => {
  const e = inspector.entity;
  if (!e) return;
  if (e.assetId) state.removeAsset(e.assetId);
  world.removeEntity(e);
  audio.sweepDown();
  notify(`◌ ENTITY DECOMPILED :: ${e.name ?? e.category} returned to the void.`);
});

world.onEntityMoved = (entity) => {
  if (entity.assetId) state.updateAssetPosition(entity.assetId, entity.gridPosition);
  placementHint.classList.add('hidden');
  audio.thunk();
  world.selectEntity(entity); // keep the inspector on the moved entity
};

/* ---------------- boot sequence / diagnostic (PRD §3.1) ---------------- */

async function runBootSequence() {
  terminal.show();
  await terminal.typeLine('M.I.M.I.C. // MOLECULAR IMAGING & MODEL INTEGRATION CORE', 'sys');
  await terminal.typeLine(`SIMULATION KERNEL v${CONFIG.VERSION} ... LOADED`, 'ok');
  await terminal.typeLine('LOCAL INFERENCE MATRIX ... HEURISTIC FALLBACK ACTIVE', 'warn');
  await terminal.typeLine('', 'sys');
  await terminal.typeLine('BEFORE THE WORLD CAN RENDER, I MUST CALIBRATE IT TO YOU.', 'sys');
  await terminal.typeLine('ANSWER FREELY. I AM LISTENING FOR STRUCTURE, NOT CORRECTNESS.', 'sys');
  await terminal.typeLine('', 'sys');

  for (const question of dialogue.getDiagnosticScript()) {
    await terminal.typeLine(`?? ${question}`, 'sys');
    const answer = await terminal.readInput();
    const read = dialogue.ProcessDiagnosticQuestionnaire(answer);
    await terminal.typeLine(`   ...signal registered [${read.profile.toUpperCase()} bias]`, 'warn');
  }

  const final = dialogue.commitDiagnostic();
  await terminal.typeLine('', 'sys');
  await terminal.typeLine(final.voiceLine, 'ok');
  await terminal.typeLine(`RULESET WRITTEN :: ${JSON.stringify(state.rules)}`, 'ok');
  await terminal.typeLine('INITIALIZING GRID MATRIX 64x64 ... DONE', 'ok');
  await terminal.typeLine('(press ENTER to enter the simulation)', 'sys');
  await terminal.readInput();
  terminal.hide();
  enterSimulation();
}

/** In-game console: talk to the system voice, tweak rules, inspect status. */
async function openConsole() {
  terminal.show();
  terminal.appendLine('SYSTEM CONSOLE OPEN. type "help" for options, "close" to exit.', 'warn');
  for (;;) {
    const input = await terminal.readInput();
    const cmd = input.toLowerCase();
    if (cmd === 'close' || cmd === 'exit') break;
    if (cmd === 'recalibrate') {
      terminal.appendLine('REINITIATING DIAGNOSTIC...', 'warn');
      dialogue.evidence = { safe: 0, complex: 0 };
      await runBootSequence();
      return;
    }
    if (cmd === 'roadmap' || cmd === 'archive') {
      window.open('roadmap.html', '_blank');
      terminal.appendLine('PROTOCOL ARCHIVE DECLASSIFIED :: opening…', 'ok');
      continue;
    }
    terminal.appendLine(dialogue.respond(input), 'sys');
  }
  terminal.hide();
}

function enterSimulation() {
  hudTop.classList.remove('hidden');
  hudBottom.classList.remove('hidden');
  refreshHUD();
  notify('◈ SIMULATION ONLINE. Tap any entity to inspect it. Companions now need you.');
}

/* ---------------- HUD wiring ---------------- */

// Preset blueprint palette → tap-to-place mode.
for (const btn of document.querySelectorAll('.bp-btn')) {
  btn.addEventListener('click', () => {
    world.selectEntity(null);
    document.querySelectorAll('.bp-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    world.beginPlacement(btn.dataset.preset, btn.dataset.category);
    placementHint.textContent = 'tap / click the grid to place — ESC to cancel';
    placementHint.classList.remove('hidden');
    audio.blip(520, 0.06);
  });
}

world.onPlace = (presetName, category, pos) => {
  const record = state.registerAsset({ type: category, origin: 'preset', preset: presetName, position: pos });
  const entity = world.spawnPreset(presetName, category, pos[0], pos[2], record.asset_id);
  entity.name = record.name;
  placementHint.classList.add('hidden');
  document.querySelectorAll('.bp-btn').forEach((b) => b.classList.remove('active'));
  audio.thunk();
  notify(`▣ BLUEPRINT INSTANTIATED :: ${presetName} (${category})`);
};

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    world.cancelPlacement();
    placementHint.classList.add('hidden');
    document.querySelectorAll('.bp-btn').forEach((b) => b.classList.remove('active'));
  }
});

// SCAN OBJECT → file/camera picker → ingestion pipeline.
scanBtn.addEventListener('click', () => scanFile.click());
scanFile.addEventListener('change', async () => {
  const file = scanFile.files?.[0];
  scanFile.value = ''; // allow re-selecting the same file
  if (!file) return;
  notify('◌ MOLECULAR IMAGING :: uploading capture to mesh gateway...');
  audio.blip(980, 0.09, 'triangle');
  await ingestion.TriggerPhotoIngestion(file, scanCategory.value);
  refreshHUD();
});

// Tier switcher (demo stand-in for the real subscription flow).
tierSelect.addEventListener('change', () => {
  state.setTier(tierSelect.value);
  const t = CONFIG.TIERS[tierSelect.value];
  notify(`◈ SUBSCRIPTION SYNCED :: ${t.label} — ${t.monthlyCredits} generations/cycle`);
});

document.getElementById('btn-terminal').addEventListener('click', openConsole);

document.getElementById('btn-reset').addEventListener('click', () => {
  if (!confirm('Wipe the simulation state and start over?')) return;
  ingestion.dispose();
  world.clearAllEntities();
  state.reset();
  location.reload();
});

/* ---------------- PWA: installable + offline ---------------- */

if ('serviceWorker' in navigator) {
  // Relative path keeps the scope correct under /mimic-play/ on GitHub Pages.
  navigator.serviceWorker.register('./sw.js').catch((err) => {
    console.warn('[MIMIC:PWA] service worker registration failed', err);
  });
}

/* ---------------- session restore or first boot ---------------- */

async function restoreEntities() {
  for (const record of state.ledger.inventory_manifest) {
    const [x, , z] = record.position ?? [0, 0, 0];
    let entity = null;
    if (record.origin === 'preset' && record.preset) {
      entity = world.spawnPreset(record.preset, record.type, x, z, record.asset_id);
    } else if (record.origin === 'scan') {
      // Cross-session recovery (PRD §4), best source first:
      //   1. the on-device .glb vault  2. re-download via source_api_url
      //   3. the ledger thumbnail (photo-forge procedural mesh)
      if (record.meshy_task_id) {
        try {
          let buffer = await AssetCache.get(record.meshy_task_id);
          if (!buffer && record.source_api_url) {
            buffer = await meshProvider.fetchGLB(record.source_api_url);
            await AssetCache.put(record.meshy_task_id, buffer);
          }
          if (buffer) entity = await world.spawnScanFromGLB(record, buffer);
        } catch (err) {
          console.warn('[MIMIC] true-3D restore failed, falling back to thumbnail', err);
        }
      }
      if (!entity && record.thumbnail) {
        entity = await world.spawnScanFromThumbnail(record);
      }
    }
    if (entity) {
      entity.name = record.name;
      if (record.needs) entity.needs = record.needs;
      if (record.rotation) entity.object3D.rotation.y = record.rotation;
    }
  }
}

// Debug/testing handle (harmless to leave in: all real gating is server-side
// in production, and this only exposes what's already in localStorage).
window.MIMIC = { state, world, ingestion, creditGate, dialogue, audio, meshProvider, Uplink };

if (state.ledger.simulation_state.diagnostic_complete) {
  world.applyRules(state.rules);
  restoreEntities().then(() => {
    enterSimulation();
    notify(`◈ LEDGER RESTORED :: ${state.ledger.inventory_manifest.length} asset(s) re-materialized.`);
  });
} else {
  runBootSequence();
}
