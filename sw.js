/**
 * Project M.I.M.I.C. service worker — offline-first app shell.
 *
 * Strategy:
 *   • Precache the entire app shell on install (the game is fully static).
 *   • Cache-first for same-origin requests and the pinned three.js CDN
 *     modules, falling back to network and back-filling the cache.
 * Bump CACHE_NAME on every release so clients pick up new builds.
 */
const CACHE_NAME = 'mimic-v0.3.0';

const APP_SHELL = [
  './',
  './index.html',
  './roadmap.html',
  './manifest.webmanifest',
  './css/main.css',
  './js/config.js',
  './js/main.js',
  './js/managers/SimulationStateManager.js',
  './js/managers/CloudCreditGate.js',
  './js/managers/LocalDialogueEngine.js',
  './js/managers/AssetIngestionManager.js',
  './js/managers/AudioEngine.js',
  './js/managers/MeshyProvider.js',
  './js/managers/AssetCache.js',
  './js/world/SandboxWorld.js',
  './js/world/AssetFactory.js',
  './js/world/WeatherSystem.js',
  './js/ui/TerminalUI.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const cacheable = url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net';
  if (!cacheable) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return res;
      });
    }),
  );
});
