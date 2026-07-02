/**
 * WeatherSystem — rule-driven atmospheric particles (Phase 1: The Living Grid).
 *
 * The diagnostic's ruleset decides the weather personality:
 *   always_twilight  → drifting fireflies / mana motes
 *   decay_rate > 0   → rain (the survival world is a hostile one)
 *   otherwise        → faint ambient dust
 * One THREE.Points cloud, recycled in place — no allocations per frame.
 */
import * as THREE from 'three';
import { CONFIG } from '../config.js';

const COUNT = 700;
const HALF = CONFIG.GRID_SIZE / 2;
const HEIGHT = 26;

export class WeatherSystem {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.mode = 'none';
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(COUNT * 3);
    this.velocities = new Float32Array(COUNT * 3);
    this.phases = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      this.#respawn(i, true);
      this.phases[i] = Math.random() * Math.PI * 2;
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.PointsMaterial({
      size: 0.18,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      blending: THREE.AdditiveBlending, // soft glow instead of hard squares
      color: 0xffffff,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.visible = false;
    scene.add(this.points);
  }

  /** Reconfigure for the active ruleset. */
  applyRules(rules) {
    if (rules.day_night_cycle === 'always_twilight') {
      this.mode = 'fireflies';
      this.material.color.set(0xffd9a0);
      this.material.size = 0.22;
      this.material.opacity = 0.9;
    } else if ((rules.decay_rate ?? 0) > 0.02) {
      this.mode = 'rain';
      this.material.color.set(0x6fa8d8);
      this.material.size = 0.1;
      this.material.opacity = 0.4;
    } else {
      this.mode = 'dust';
      this.material.color.set(0xbfe8ff);
      this.material.size = 0.12;
      this.material.opacity = 0.3;
    }
    for (let i = 0; i < COUNT; i++) this.#respawn(i, true);
    this.points.visible = true;
  }

  #respawn(i, anywhere = false) {
    const j = i * 3;
    this.positions[j] = (Math.random() * 2 - 1) * HALF;
    this.positions[j + 1] = anywhere ? Math.random() * HEIGHT : HEIGHT;
    this.positions[j + 2] = (Math.random() * 2 - 1) * HALF;
    if (this.mode === 'rain') {
      this.velocities[j] = 0;
      this.velocities[j + 1] = -(14 + Math.random() * 8);
      this.velocities[j + 2] = 0;
    } else {
      this.velocities[j] = (Math.random() - 0.5) * 0.6;
      this.velocities[j + 1] = this.mode === 'fireflies' ? (Math.random() - 0.5) * 0.4 : -(0.2 + Math.random() * 0.3);
      this.velocities[j + 2] = (Math.random() - 0.5) * 0.6;
    }
  }

  update(dt, elapsed) {
    if (!this.points.visible) return;
    for (let i = 0; i < COUNT; i++) {
      const j = i * 3;
      this.positions[j] += this.velocities[j] * dt;
      this.positions[j + 1] += this.velocities[j + 1] * dt;
      this.positions[j + 2] += this.velocities[j + 2] * dt;
      if (this.mode === 'fireflies') {
        // gentle sinusoidal drift so motes feel alive, not ballistic
        this.positions[j] += Math.sin(elapsed * 0.8 + this.phases[i]) * dt * 0.4;
        if (this.positions[j + 1] < 0.3) this.positions[j + 1] = 0.3;
        if (this.positions[j + 1] > HEIGHT) this.positions[j + 1] = HEIGHT;
      }
      if (this.positions[j + 1] < 0 || Math.abs(this.positions[j]) > HALF || Math.abs(this.positions[j + 2]) > HALF) {
        this.#respawn(i);
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
  }
}
