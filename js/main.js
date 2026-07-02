/**
 * Project M.I.M.I.C. — client entry point.
 *
 * Wires the four core managers together:
 *   SimulationStateManager  (local data engine / ledger)
 *   LocalDialogueEngine     (on-device rules + dialogue, keyword fallback)
 *   CloudCreditGate         (monetization gate in front of the cloud)
 *   AssetIngestionManager   (photo → hologram → 3D asset pipeline)
 * plus the SandboxWorld renderer and the boot-sequence TerminalUI.
 */
import { CONFIG } from './config.js';
import { SimulationStateManager } from './managers/SimulationStateManager.js';
import { CloudCreditGate } from './managers/CloudCreditGate.js';
import { LocalDialogueEngine } from './managers/LocalDialogueEngine.js';
import { AssetIngestionManager } from './managers/AssetIngestionManager.js';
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
}

/* ---------------- bootstrap ---------------- */

const state = new SimulationStateManager();
const creditGate = new CloudCreditGate(state);
const dialogue = new LocalDialogueEngine(state);
const terminal = new TerminalUI();
const world = new SandboxWorld(document.getElementById('viewport'), state);
const ingestion = new AssetIngestionManager({ state, creditGate, world, notify });

const hudTop = document.getElementById('hud-top');
const hudBottom = document.getElementById('hud-bottom');
const hudTheme = document.getElementById('hud-theme');
const hudCredits = document.getElementById('hud-credits');
const tierSelect = document.getElementById('hud-tier');
const scanBtn = document.getElementById('btn-scan');
const scanFile = document.getElementById('scan-file');
const scanCategory = document.getElementById('scan-category');
const placementHint = document.getElementById('placement-hint');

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

/* ---------------- boot sequence / diagnostic (PRD §3.1) ---------------- */

async function runBootSequence() {
  terminal.show();
  await terminal.typeLine('M.I.M.I.C. // MOLECULAR IMAGING & MODEL INTEGRATION CORE', 'sys');
  await terminal.typeLine('SIMULATION KERNEL v0.1.0 ... LOADED', 'ok');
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
    terminal.appendLine(dialogue.respond(input), 'sys');
  }
  terminal.hide();
}

function enterSimulation() {
  hudTop.classList.remove('hidden');
  hudBottom.classList.remove('hidden');
  refreshHUD();
  notify('◈ SIMULATION ONLINE. Place blueprints, or SCAN a real object into the grid.');
}

/* ---------------- HUD wiring ---------------- */

// Preset blueprint palette → tap-to-place mode.
for (const btn of document.querySelectorAll('.bp-btn')) {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bp-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    world.beginPlacement(btn.dataset.preset, btn.dataset.category);
    placementHint.classList.remove('hidden');
  });
}

world.onPlace = (presetName, category, pos) => {
  const record = state.registerAsset({ type: category, origin: 'preset', preset: presetName, position: pos });
  world.spawnPreset(presetName, category, pos[0], pos[2], record.asset_id);
  placementHint.classList.add('hidden');
  document.querySelectorAll('.bp-btn').forEach((b) => b.classList.remove('active'));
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

/* ---------------- session restore or first boot ---------------- */

async function restoreEntities() {
  for (const record of state.ledger.inventory_manifest) {
    const [x, , z] = record.position ?? [0, 0, 0];
    if (record.origin === 'preset' && record.preset) {
      world.spawnPreset(record.preset, record.type, x, z, record.asset_id);
    } else if (record.origin === 'scan' && record.thumbnail) {
      // Cross-session recovery (PRD §4): the heavy asset is rebuilt from the
      // locally cached representation, not re-fetched from the cloud.
      await world.spawnScanFromThumbnail(record);
    }
  }
}

// Debug/testing handle (harmless to leave in: all real gating is server-side
// in production, and this only exposes what's already in localStorage).
window.MIMIC = { state, world, ingestion, creditGate, dialogue };

if (state.ledger.simulation_state.diagnostic_complete) {
  world.applyRules(state.rules);
  restoreEntities().then(() => {
    enterSimulation();
    notify(`◈ LEDGER RESTORED :: ${state.ledger.inventory_manifest.length} asset(s) re-materialized.`);
  });
} else {
  runBootSequence();
}
