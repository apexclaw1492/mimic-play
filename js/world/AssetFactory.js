/**
 * AssetFactory — procedural mesh construction for every entity class.
 *
 * In the simulated pipeline, "generated 3D assets" are procedural forms
 * textured with the user's actual photo — the same category rules (PRD §3.3)
 * and material budget that real API-returned .glb meshes will obey. All
 * geometry stays far under the 10k-triangle envelope.
 */
import * as THREE from 'three';

const HOLO_COLOR = 0x29e6ff;

export class AssetFactory {
  /**
   * The instant placeholder: a pulsing wireframe "Holographic Containment
   * Field" sized for its category footprint.
   */
  createHologram(category) {
    let geo;
    if (category === 'structure') geo = new THREE.BoxGeometry(6, 4, 6, 2, 2, 2);
    else if (category === 'companion') geo = new THREE.CapsuleGeometry(0.7, 0.9, 3, 8);
    else geo = new THREE.IcosahedronGeometry(0.9, 1);

    const mat = new THREE.MeshBasicMaterial({
      color: HOLO_COLOR,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = category === 'structure' ? 2 : 1.1;

    const group = new THREE.Group();
    group.add(mesh);
    // Ground ring marking the containment perimeter.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(category === 'structure' ? 4 : 1.1, category === 'structure' ? 4.3 : 1.3, 32),
      new THREE.MeshBasicMaterial({ color: HOLO_COLOR, transparent: true, opacity: 0.4, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    group.add(ring);
    group.userData.holoPulse = { mesh, ring };
    return group;
  }

  /** Build the "cloud-generated" asset for a photo texture. */
  createFromPhoto(texture, category) {
    if (!texture) return this.createPreset('crystal');
    texture.colorSpace = THREE.SRGBColorSpace;
    const photoMat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.7, metalness: 0.05 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1b2b36, roughness: 0.9 });

    if (category === 'companion') return this.#photoCompanion(photoMat, trimMat);
    if (category === 'structure') return this.#photoStructure(photoMat, trimMat);
    return this.#photoProp(photoMat, trimMat);
  }

  /** A chunky slab prop: photo on the large faces, dark trim on the edges. */
  #photoProp(photoMat, trimMat) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 1.6, 0.5),
      // face order: +x, -x, +y, -y, +z, -z
      [trimMat, trimMat, trimMat, trimMat, photoMat, photoMat],
    );
    body.position.y = 0.95;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.3, 12), trimMat);
    base.position.y = 0.15;
    group.add(body, base);
    return group;
  }

  /** A little four-legged creature whose "face" cube wears the photo. */
  #photoCompanion(photoMat, trimMat) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.0, 1.5), [
      photoMat, photoMat, trimMat, trimMat, photoMat, trimMat,
    ]);
    body.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.4), [
      trimMat, trimMat, trimMat, trimMat, photoMat, trimMat,
    ]);
    head.position.set(0, 1.55, 0.85);
    const legGeo = new THREE.CylinderGeometry(0.12, 0.1, 0.5, 8);
    for (const [x, z] of [[-0.4, 0.5], [0.4, 0.5], [-0.4, -0.5], [0.4, -0.5]]) {
      const leg = new THREE.Mesh(legGeo, trimMat);
      leg.position.set(x, 0.25, z);
      group.add(leg);
    }
    group.add(body, head);
    group.userData.bobs = true; // world loop animates a gentle walk-bob
    return group;
  }

  /** A hab-style building: photo becomes the facade, prism roof on top. */
  #photoStructure(photoMat, trimMat) {
    const group = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(6, 3.4, 6), [
      photoMat, photoMat, trimMat, trimMat, photoMat, photoMat,
    ]);
    walls.position.y = 1.7;
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(4.6, 2.0, 4),
      new THREE.MeshStandardMaterial({ color: 0x3a5666, roughness: 0.8 }),
    );
    roof.position.y = 4.4;
    roof.rotation.y = Math.PI / 4;
    group.add(walls, roof);
    return group;
  }

  /* ------------------------------------------------------------------ *
   *  Pre-set Mimic Blueprints (free tier, PRD §5)
   * ------------------------------------------------------------------ */

  createPreset(name) {
    switch (name) {
      case 'crate': {
        const g = new THREE.Group();
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(1.2, 1.2, 1.2),
          new THREE.MeshStandardMaterial({ color: 0x8a6a3b, roughness: 0.95 }),
        );
        m.position.y = 0.6;
        g.add(m);
        return g;
      }
      case 'flora': {
        const g = new THREE.Group();
        const trunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.24, 1.4, 8),
          new THREE.MeshStandardMaterial({ color: 0x5c4327, roughness: 1 }),
        );
        trunk.position.y = 0.7;
        const crown = new THREE.Mesh(
          new THREE.ConeGeometry(1.0, 2.2, 8),
          new THREE.MeshStandardMaterial({ color: 0x2f9e5f, roughness: 0.9 }),
        );
        crown.position.y = 2.3;
        g.add(trunk, crown);
        return g;
      }
      case 'drone': {
        const g = new THREE.Group();
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.5, 16, 12),
          new THREE.MeshStandardMaterial({ color: 0xd8e6ee, roughness: 0.3, metalness: 0.6 }),
        );
        core.position.y = 1.4;
        const eye = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 10, 8),
          new THREE.MeshStandardMaterial({ color: HOLO_COLOR, emissive: HOLO_COLOR, emissiveIntensity: 1.2 }),
        );
        eye.position.set(0, 1.4, 0.42);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.75, 0.06, 8, 24),
          new THREE.MeshStandardMaterial({ color: 0x4a6a7a, metalness: 0.7, roughness: 0.4 }),
        );
        ring.position.y = 1.4;
        ring.rotation.x = Math.PI / 2;
        g.add(core, eye, ring);
        g.userData.hovers = true; // drones float instead of walk-bobbing
        return g;
      }
      case 'habmodule': {
        const g = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(3, 3, 3, 12),
          new THREE.MeshStandardMaterial({ color: 0x9fb4c0, roughness: 0.6, metalness: 0.25 }),
        );
        body.position.y = 1.5;
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
          new THREE.MeshStandardMaterial({ color: 0x6e8ea0, roughness: 0.5, metalness: 0.3 }),
        );
        dome.position.y = 3;
        const door = new THREE.Mesh(
          new THREE.BoxGeometry(1.2, 1.8, 0.2),
          new THREE.MeshStandardMaterial({ color: 0x22333e, roughness: 0.8 }),
        );
        door.position.set(0, 0.9, 2.95);
        g.add(body, dome, door);
        return g;
      }
      case 'crystal':
      default: {
        const g = new THREE.Group();
        const m = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.8, 0),
          new THREE.MeshStandardMaterial({
            color: 0x9b6bff, emissive: 0x5b2bd0, emissiveIntensity: 0.5, roughness: 0.2, metalness: 0.1,
          }),
        );
        m.position.y = 0.9;
        m.rotation.z = 0.4;
        g.add(m);
        return g;
      }
    }
  }

  /** Recursively dispose geometry + materials for a removed entity. */
  disposeObject(root) {
    root.traverse((obj) => {
      if (obj.isMesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m?.map?.dispose();
          m?.dispose();
        }
      }
    });
  }
}
