import * as THREE from 'three';

const _box = new THREE.Box3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

// ============================================================================
// 1. PURE PROCEDURAL PBR TEXTURE & MATERIAL SYNTHESIZER (Cached, No Assets)
// ============================================================================

export function resolveColorHex(val, fallback = '#38bdf8') {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    try { return new THREE.Color(val.trim()).getHex(); } catch {}
  }
  return new THREE.Color(fallback).getHex();
}

export class MaterialLibrary {
  constructor() {
    this._texCache = new Map();
    this._matCache = new Map();
  }

  _makeTexture(kind, hexColor) {
    const key = `${kind}_${hexColor}`;
    if (this._texCache.has(key)) return this._texCache.get(key);

    const size = 256;
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const b = document.createElement('canvas'); b.width = size; b.height = size;
    const bctx = b.getContext('2d');

    const base = new THREE.Color(hexColor);
    const baseCss = '#' + base.getHexString();
    const darkCss = '#' + base.clone().multiplyScalar(0.65).getHexString();
    const lightCss = '#' + base.clone().lerp(new THREE.Color(0xffffff), 0.3).getHexString();

    ctx.fillStyle = baseCss; ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, size, size);

    if (kind === 'grain' || kind === 'leather_grain') {
      for (let i = 0; i < 650; i++) {
        const x = Math.random() * size, y = Math.random() * size, r = 1.5 + Math.random() * 4.5;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.06)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        bctx.fillStyle = i % 2 === 0 ? '#626262' : '#9e9e9e';
        bctx.beginPath(); bctx.arc(x, y, r * 0.85, 0, Math.PI * 2); bctx.fill();
      }
    } else if (kind === 'wood_grain') {
      for (let y = 0; y < size; y += 4) {
        const wave = Math.sin(y * 0.08) * 14;
        ctx.fillStyle = y % 8 === 0 ? darkCss : baseCss;
        ctx.globalAlpha = y % 8 === 0 ? 0.3 : 0.45;
        ctx.fillRect(0, y, size, 3);
        ctx.fillStyle = 'rgba(35,18,4,0.18)';
        ctx.fillRect((y * 7 + wave) % size, y, 55 + Math.random() * 80, 1.5);
        bctx.fillStyle = y % 8 === 0 ? '#646464' : '#8e8e8e';
        bctx.fillRect(0, y, size, 3);
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'woven') {
      const step = 12;
      for (let y = 0; y < size; y += step) for (let x = 0; x < size; x += step) {
        const alt = ((x + y) / step) % 2 === 0;
        ctx.fillStyle = alt ? lightCss : darkCss; ctx.globalAlpha = 0.24;
        ctx.fillRect(x, y, step - 2, step - 2);
        bctx.fillStyle = alt ? '#aaaaaa' : '#585858';
        bctx.fillRect(x, y, step - 2, step - 2);
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'brushed') {
      for (let y = 0; y < size; y += 2) {
        const v = 0.06 + Math.random() * 0.1;
        ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${v})`;
        ctx.fillRect(0, y, size, 1);
        bctx.fillStyle = Math.random() > 0.5 ? '#969696' : '#6c6c6c';
        bctx.fillRect(0, y, size, 1);
      }
    } else if (kind === 'marble') {
      for (let k = 0; k < 18; k++) {
        ctx.strokeStyle = k % 2 === 0 ? 'rgba(255,255,255,0.24)' : 'rgba(25,35,50,0.24)';
        ctx.lineWidth = 1 + Math.random() * 3;
        ctx.beginPath();
        let x = Math.random() * size, y = 0; ctx.moveTo(x, y);
        while (y < size) { x += (Math.random() - 0.5) * 34; y += 16; ctx.lineTo(x, y); }
        ctx.stroke();
      }
    } else if (kind === 'brick') {
      ctx.fillStyle = '#cbd5e1'; ctx.fillRect(0, 0, size, size);
      const bh = 32, bw = 64;
      for (let r = 0; r < size / bh; r++) {
        const ox = (r % 2) * (bw / 2);
        for (let col = -1; col <= size / bw; col++) {
          ctx.fillStyle = Math.random() > 0.5 ? baseCss : darkCss;
          ctx.fillRect(col * bw + ox + 2, r * bh + 2, bw - 4, bh - 4);
          bctx.fillStyle = '#b4b4b4'; bctx.fillRect(col * bw + ox + 2, r * bh + 2, bw - 4, bh - 4);
        }
      }
    } else if (kind === 'checker') {
      const sq = 32;
      for (let y = 0; y < size; y += sq) for (let x = 0; x < size; x += sq) {
        ctx.fillStyle = ((x + y) / sq) % 2 === 0 ? lightCss : darkCss;
        ctx.fillRect(x, y, sq, sq);
      }
    } else if (kind === 'stripes') {
      for (let y = 0; y < size; y += 24) {
        ctx.fillStyle = y % 48 === 0 ? lightCss : baseCss;
        ctx.fillRect(0, y, size, 12);
      }
    } else if (kind === 'dots') {
      ctx.fillStyle = lightCss;
      for (let y = 16; y < size; y += 32) for (let x = 16; x < size; x += 32) {
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
      }
    } else if (kind === 'grid') {
      ctx.strokeStyle = 'rgba(255,255,255,0.48)'; ctx.lineWidth = 2;
      for (let i = 0; i <= size; i += 32) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
      }
    } else if (kind === 'stone') {
      for (let i = 0; i < 820; i++) {
        const x = Math.random() * size, y = Math.random() * size, r = 1 + Math.random() * 5;
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.1)';
        ctx.fillRect(x, y, r, r);
        bctx.fillStyle = Math.random() > 0.5 ? '#525252' : '#adadad';
        bctx.fillRect(x, y, r, r);
      }
    } else if (kind === 'ripple') {
      for (let i = 0; i < 24; i++) {
        ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(Math.random() * size, Math.random() * size, 18 + Math.random() * 34, 8 + Math.random() * 14, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const map = new THREE.CanvasTexture(c);
    map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace;
    const bumpMap = new THREE.CanvasTexture(b);
    bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
    const entry = { map, bumpMap };
    this._texCache.set(key, entry);
    return entry;
  }

  getMaterial({ material = 'plastic', texture = '', color = '#38bdf8', opacity = 1, emissive = null, doubleSide = false } = {}) {
    const hex = resolveColorHex(color, '#38bdf8');
    const mKey = `${material}_${texture}_${hex}_${opacity}_${emissive}_${doubleSide}`;
    if (this._matCache.has(mKey)) return this._matCache.get(mKey);

    const preset = String(material || 'plastic').toLowerCase();
    let texKind = texture || '';
    if (!texKind) {
      if (preset === 'leather') texKind = 'grain';
      else if (preset === 'wood') texKind = 'wood_grain';
      else if (preset === 'fabric' || preset === 'cloth') texKind = 'woven';
      else if (preset === 'metal' || preset === 'gold' || preset === 'silver') texKind = 'brushed';
      else if (preset === 'stone') texKind = 'stone';
      else if (preset === 'water' || preset === 'liquid') texKind = 'ripple';
    }

    const opts = { color: hex, roughness: 0.45, metalness: 0.05, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide };
    if (preset === 'leather') { opts.roughness = 0.34; opts.metalness = 0.06; opts.clearcoat = 0.35; }
    else if (preset === 'fabric' || preset === 'cloth') { opts.roughness = 0.9; opts.metalness = 0; opts.side = THREE.DoubleSide; }
    else if (preset === 'wood') { opts.roughness = 0.68; opts.metalness = 0.02; }
    else if (preset === 'metal') { opts.roughness = 0.28; opts.metalness = 0.85; }
    else if (preset === 'gold') { opts.roughness = 0.2; opts.metalness = 0.94; }
    else if (preset === 'silver') { opts.roughness = 0.18; opts.metalness = 0.96; }
    else if (preset === 'rubber') { opts.roughness = 0.88; opts.metalness = 0; }
    else if (preset === 'ceramic' || preset === 'glossy') { opts.roughness = 0.14; opts.clearcoat = 0.85; }
    else if (preset === 'stone') { opts.roughness = 0.92; opts.metalness = 0; }
    else if (preset === 'glass') { opts.transparent = true; opts.opacity = Math.min(opacity, 0.28); opts.roughness = 0.05; opts.depthWrite = false; opts.side = THREE.DoubleSide; }
    else if (preset === 'water' || preset === 'liquid') { opts.transparent = true; opts.opacity = Math.min(opacity, 0.72); opts.roughness = 0.1; opts.emissive = hex; opts.emissiveIntensity = 0.18; }
    else if (preset === 'neon') { opts.emissive = hex; opts.emissiveIntensity = 1.15; opts.roughness = 0.2; }
    else if (preset === 'matte') { opts.roughness = 0.96; opts.metalness = 0; }

    if (opacity < 0.99) { opts.transparent = true; opts.opacity = opacity; }
    if (emissive) { opts.emissive = resolveColorHex(emissive); opts.emissiveIntensity = 0.45; }

    if (texKind) {
      const { map, bumpMap } = this._makeTexture(texKind, hex);
      opts.map = map;
      if (['grain', 'leather_grain', 'wood_grain', 'woven', 'stone', 'brick', 'brushed'].includes(texKind)) {
        opts.bumpMap = bumpMap;
        opts.bumpScale = 0.016;
      }
    }

    const mat = new THREE.MeshPhysicalMaterial(opts);
    this._matCache.set(mKey, mat);
    return mat;
  }

  dispose() {
    for (const m of this._matCache.values()) m.dispose();
    for (const t of this._texCache.values()) { t.map.dispose(); t.bumpMap.dispose(); }
    this._matCache.clear(); this._texCache.clear();
  }
}

// ============================================================================
// 2. PURE LIQUID VOLUME PHYSICS (Sloshing Inertia + Wave Surface + Bubbles)
// ============================================================================

export function createLiquidVessel(matLib, { length = 0.48, width = 0.34, height = 0.4, fill = 0.6, color = '#0ea5e9' } = {}) {
  const group = new THREE.Group();
  const state = {
    L: Math.max(0.15, length), W: Math.max(0.15, width), H: Math.max(0.15, height),
    fill: THREE.MathUtils.clamp(fill, 0, 0.97), targetFill: THREE.MathUtils.clamp(fill, 0, 0.97),
    sloshX: 0, sloshZ: 0, sloshVelX: 0, sloshVelZ: 0,
    prevWorldPos: new THREE.Vector3(), hasPrevPos: false,
    setWaterFill(f) { this.targetFill = THREE.MathUtils.clamp(Number(f), 0, 0.97); },
    setDimensions(nl, nw, nh) {
      this.L = Math.max(0.15, nl); this.W = Math.max(0.15, nw); this.H = Math.max(0.15, nh);
      rebuild();
    }
  };

  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(state.L, state.H, state.W), matLib.getMaterial({ material: 'glass', color: '#dbeafe', opacity: 0.24 }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(glassMesh.geometry), new THREE.LineBasicMaterial({ color: 0x7dd3fc }));
  const liquidBody = new THREE.Mesh(new THREE.BoxGeometry(state.L * 0.95, 1, state.W * 0.95), matLib.getMaterial({ material: 'liquid', texture: 'ripple', color, opacity: 0.72 }));
  const surfGeo = new THREE.PlaneGeometry(state.L * 0.95, state.W * 0.95, 10, 10); surfGeo.rotateX(-Math.PI / 2);
  const surfMesh = new THREE.Mesh(surfGeo, matLib.getMaterial({ material: 'glossy', color, opacity: 0.65, doubleSide: true }));
  let surfBase = surfGeo.attributes.position.array.slice();

  const bGeo = new THREE.SphereGeometry(0.008, 6, 6);
  const bMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.68 });
  const bubbles = Array.from({ length: 14 }, () => {
    const b = new THREE.Mesh(bGeo, bMat);
    b.userData = { speed: 0.08 + Math.random() * 0.14, phase: Math.random() * 10, rx: (Math.random() - 0.5) * 0.72, rz: (Math.random() - 0.5) * 0.72 };
    group.add(b); return b;
  });

  function rebuild() {
    glassMesh.geometry.dispose(); glassMesh.geometry = new THREE.BoxGeometry(state.L, state.H, state.W);
    edges.geometry.dispose(); edges.geometry = new THREE.EdgesGeometry(glassMesh.geometry);
    liquidBody.geometry.dispose(); liquidBody.geometry = new THREE.BoxGeometry(state.L * 0.95, 1, state.W * 0.95);
    const ng = new THREE.PlaneGeometry(state.L * 0.95, state.W * 0.95, 10, 10); ng.rotateX(-Math.PI / 2);
    surfMesh.geometry.dispose(); surfMesh.geometry = ng; surfBase = ng.attributes.position.array.slice();
  }

  group.add(glassMesh, edges, liquidBody, surfMesh);

  return {
    group, gripType: 'two_handed', gripRadius: Math.max(state.L, state.W) * 0.5,
    dims: { L: state.L, W: state.W, H: state.H }, isLiquid: true,
    customBehavior: {
      kind: 'liquid_vessel', state,
      update(dt, elapsed) {
        state.fill = THREE.MathUtils.lerp(state.fill, state.targetFill, 1 - Math.exp(-dt * 2.8));
        const wh = Math.max(0.006, state.H * state.fill);
        const vis = state.fill > 0.015;
        liquidBody.visible = vis; surfMesh.visible = vis;

        group.getWorldPosition(_vA);
        if (state.hasPrevPos && dt > 1e-4) {
          state.sloshVelX -= THREE.MathUtils.clamp((_vA.x - state.prevWorldPos.x) / dt, -5, 5) * 0.45 * dt;
          state.sloshVelZ -= THREE.MathUtils.clamp((_vA.z - state.prevWorldPos.z) / dt, -5, 5) * 0.45 * dt;
        }
        state.prevWorldPos.copy(_vA); state.hasPrevPos = true;
        state.sloshVelX = (state.sloshVelX - state.sloshX * 26 * dt) * Math.pow(0.25, dt);
        state.sloshVelZ = (state.sloshVelZ - state.sloshZ * 26 * dt) * Math.pow(0.25, dt);
        state.sloshX = THREE.MathUtils.clamp(state.sloshX + state.sloshVelX * dt, -0.25, 0.25);
        state.sloshZ = THREE.MathUtils.clamp(state.sloshZ + state.sloshVelZ * dt, -0.25, 0.25);

        liquidBody.scale.y = wh;
        liquidBody.position.y = -state.H * 0.5 + wh * 0.5 + 0.004;
        const p = surfMesh.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const bx = surfBase[i * 3], bz = surfBase[i * 3 + 2];
          p.setY(i, Math.sin(bx * 18 + elapsed * 3.8) * 0.005 + Math.cos(bz * 16 + elapsed * 3.1) * 0.004 + bx * state.sloshX * 0.35 + bz * state.sloshZ * 0.35);
        }
        p.needsUpdate = true; surfMesh.geometry.computeVertexNormals();
        surfMesh.position.y = -state.H * 0.5 + wh + 0.005;

        const y0 = -state.H * 0.5 + 0.015, y1 = -state.H * 0.5 + wh - 0.01;
        for (const b of bubbles) {
          b.visible = vis && wh > 0.05; if (!b.visible) continue;
          const u = (elapsed * b.userData.speed + b.userData.phase) % 1;
          b.position.set(b.userData.rx * state.L, THREE.MathUtils.lerp(y0, y1, u), b.userData.rz * state.W);
        }
      }
    }
  };
}

// ============================================================================
// 3. PURE WOVEN VERLET CLOTH PHYSICS
// ============================================================================

export function createClothObject(matLib, scene, { width = 0.58, height = 0.72, color = '#3b82f6', position = new THREE.Vector3(0, 1.5, -1.0) } = {}) {
  const segsX = 10, segsY = 12, cols = segsX + 1, rows = segsY + 1, count = cols * rows;
  const dx = width / segsX, dy = height / segsY;
  const pos = new Float32Array(count * 3), prev = new Float32Array(count * 3), pinned = new Uint8Array(count);
  const pinTargets = new Map();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = (r * cols + c) * 3;
    pos[i] = prev[i] = position.x + (c - segsX * 0.5) * dx;
    pos[i + 1] = prev[i + 1] = position.y - r * dy;
    pos[i + 2] = prev[i + 2] = position.z;
  }
  pinned[0] = 1; pinned[cols - 1] = 1;
  const links = [];
  const addLink = (a, b) => {
    const ia = a * 3, ib = b * 3;
    links.push([a, b, Math.hypot(pos[ia] - pos[ib], pos[ia + 1] - pos[ib + 1], pos[ia + 2] - pos[ib + 2])]);
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    if (c < cols - 1) addLink(i, i + 1);
    if (r < rows - 1) addLink(i, i + cols);
    if (c < cols - 1 && r < rows - 1) addLink(i, i + cols + 1);
  }
  const geo = new THREE.PlaneGeometry(width, height, segsX, segsY);
  const mesh = new THREE.Mesh(geo, matLib.getMaterial({ material: 'fabric', texture: 'woven', color, doubleSide: true }));
  mesh.frustumCulled = false; mesh.renderOrder = 18; scene.add(mesh);

  return {
    mesh,
    setPinPosition(cornerIdx, worldPos) {
      const vIdx = cornerIdx === 0 ? 0 : cornerIdx === 1 ? cols - 1 : cornerIdx === 2 ? (rows - 1) * cols : count - 1;
      pinned[vIdx] = 1; pinTargets.set(vIdx, worldPos.clone());
    },
    unpinAll() { pinned.fill(0); pinTargets.clear(); },
    applyImpulse(vec) {
      for (let i = 0; i < count; i++) if (!pinned[i]) { prev[i * 3] -= vec.x * 0.016; prev[i * 3 + 1] -= vec.y * 0.016; prev[i * 3 + 2] -= vec.z * 0.016; }
    },
    update(dt, elapsed) {
      const h = Math.min(dt, 0.025), dt2 = h * h, wx = Math.sin(elapsed * 1.7) * 0.28, wz = Math.cos(elapsed * 1.2) * 0.2;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        if (pinned[i]) { const t = pinTargets.get(i); if (t) { pos[i3] = prev[i3] = t.x; pos[i3 + 1] = prev[i3 + 1] = t.y; pos[i3 + 2] = prev[i3 + 2] = t.z; } continue; }
        const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
        pos[i3] = x + (x - prev[i3]) * 0.985 + wx * dt2; pos[i3 + 1] = y + (y - prev[i3 + 1]) * 0.985 - 7.8 * dt2; pos[i3 + 2] = z + (z - prev[i3 + 2]) * 0.985 + wz * dt2;
        prev[i3] = x; prev[i3 + 1] = y; prev[i3 + 2] = z;
      }
      for (let it = 0; it < 5; it++) {
        for (const [a, b, rest] of links) {
          const ia = a * 3, ib = b * 3, dxC = pos[ib] - pos[ia], dyC = pos[ib + 1] - pos[ia + 1], dzC = pos[ib + 2] - pos[ia + 2];
          const dist = Math.hypot(dxC, dyC, dzC) || 1e-5, diff = (dist - rest) / dist;
          const wA = pinned[a] ? 0 : pinned[b] ? 1 : 0.5, wB = pinned[b] ? 0 : pinned[a] ? 1 : 0.5;
          pos[ia] += dxC * diff * wA; pos[ia + 1] += dyC * diff * wA; pos[ia + 2] += dzC * diff * wA;
          pos[ib] -= dxC * diff * wB; pos[ib + 1] -= dyC * diff * wB; pos[ib + 2] -= dzC * diff * wB;
        }
        for (let i = 0; i < count; i++) if (pos[i * 3 + 1] < 0.015) pos[i * 3 + 1] = 0.015;
      }
      const attr = geo.attributes.position; attr.array.set(pos); attr.needsUpdate = true; geo.computeVertexNormals();
    },
    dispose() { scene.remove(mesh); geo.dispose(); }
  };
}

// ============================================================================
// 4. GLOWING 3D CATMULL-ROM AIR DRAWING ENGINE
// ============================================================================

export class AirDrawingSystem {
  constructor(scene) { this.scene = scene; this.strokes = []; }

  draw({ points, color = '#7ce3c4', duration = 2.2, hold = 4.5, radius = 0.009 } = {}) {
    if (!Array.isArray(points) || points.length < 2) return [];
    const rawPts = points.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(rawPts);
    const tubeGeo = new THREE.TubeGeometry(curve, Math.max(24, rawPts.length * 4), radius, 6, false);
    const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count;
    tubeGeo.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(tubeGeo, new THREE.MeshBasicMaterial({ color: resolveColorHex(color, '#7ce3c4'), transparent: true, opacity: 0.95 }));
    mesh.renderOrder = 32; this.scene.add(mesh);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(radius * 2.6, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    orb.position.copy(rawPts[0]); this.scene.add(orb);
    this.strokes.push({ mesh, orb, curve, totalIndices, elapsed: 0, drawDur: Math.max(0.5, duration), holdDur: hold });
    return rawPts;
  }

  update(dt) {
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i]; s.elapsed += dt;
      const u = Math.min(1, s.elapsed / s.drawDur);
      s.mesh.geometry.setDrawRange(0, Math.floor(u * s.totalIndices));
      s.orb.position.copy(s.curve.getPointAt(u));
      if (s.elapsed > s.drawDur) {
        const fade = (s.elapsed - s.drawDur) / s.holdDur;
        s.mesh.material.opacity = Math.max(0, 1 - fade); s.orb.visible = false;
        if (fade >= 1) {
          this.scene.remove(s.mesh); this.scene.remove(s.orb);
          s.mesh.geometry.dispose(); s.mesh.material.dispose();
          s.orb.geometry.dispose(); s.orb.material.dispose();
          this.strokes.splice(i, 1);
        }
      }
    }
  }

  dispose() {
    for (const s of this.strokes) {
      this.scene.remove(s.mesh); this.scene.remove(s.orb);
      s.mesh.geometry.dispose(); s.mesh.material.dispose();
      s.orb.geometry.dispose(); s.orb.material.dispose();
    }
    this.strokes = [];
  }
}

// ============================================================================
// 5. PURE PROCEDURAL 3D GEOMETRY SYNTHESIZER (NO PREWRITTEN OBJECT RECIPES!)
// ============================================================================

function buildGeometryFromSpec(part) {
  const s = String(part.shape || 'box').toLowerCase();
  const sz = Array.isArray(part.size) ? part.size : [0.2, 0.2, 0.2];
  if (s === 'sphere') return new THREE.SphereGeometry(sz[0] || 0.12, 22, 16);
  if (s === 'ellipsoid') {
    const g = new THREE.SphereGeometry(1, 22, 16);
    g.scale(sz[0] || 0.12, sz[1] || 0.12, sz[2] || 0.12);
    return g;
  }
  if (s === 'cylinder') return new THREE.CylinderGeometry(sz[0] || 0.08, sz[1] ?? sz[0] ?? 0.08, sz[2] || 0.2, 20);
  if (s === 'cone') return new THREE.ConeGeometry(sz[0] || 0.1, sz[1] || 0.22, 20);
  if (s === 'pyramid') return new THREE.ConeGeometry((sz[0] || 0.3) * 0.72, sz[1] || 0.35, Math.max(3, Math.round(sz[2] || 4)));
  if (s === 'torus') return new THREE.TorusGeometry(sz[0] || 0.1, sz[1] || 0.02, 12, 28);
  if (s === 'capsule') return new THREE.CapsuleGeometry(sz[0] || 0.08, sz[1] || 0.18, 8, 14);
  if (s === 'ring') return new THREE.RingGeometry(sz[0] || 0.08, sz[1] || 0.14, 28);
  if (s === 'plane') return new THREE.PlaneGeometry(sz[0] || 0.3, sz[1] || 0.3);
  if (s === 'lathe' && Array.isArray(part.profile) && part.profile.length >= 2) {
    return new THREE.LatheGeometry(part.profile.map(p => new THREE.Vector2(Math.max(0.001, Number(p[0])), Number(p[1]))), 28);
  }
  if (s === 'extrude_polygon' && Array.isArray(part.pts) && part.pts.length >= 3) {
    const sh = new THREE.Shape();
    sh.moveTo(Number(part.pts[0][0]), Number(part.pts[0][1]));
    for (let i = 1; i < part.pts.length; i++) sh.lineTo(Number(part.pts[i][0]), Number(part.pts[i][1]));
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: Number(part.depth || 0.04),
      bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2
    });
    g.clearGroups();
    return g;
  }
  if (s === 'tube' && Array.isArray(part.path) && part.path.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(part.path.map(p => new THREE.Vector3(Number(p[0]), Number(p[1]), Number(p[2]))));
    return new THREE.TubeGeometry(curve, 24, Number(part.radius || 0.014), 8, false);
  }
  return new THREE.BoxGeometry(sz[0] || 0.2, sz[1] || sz[0] || 0.2, sz[2] || sz[0] || 0.2);
}

/**
 * Compiles ANY live improvised multi-part 3D specification generated by Gemini.
 * Zero prewritten object templates!
 */
export function compileDynamicObject(matLib, spec = {}) {
  const parts = Array.isArray(spec.parts) ? spec.parts : [];
  if (!parts.length) return null;

  const group = new THREE.Group();
  group.name = spec.name || 'generated_object';
  const animatedParts = [];

  for (const part of parts) {
    const geo = buildGeometryFromSpec(part);
    const mat = matLib.getMaterial({
      material: part.material || 'plastic',
      texture: part.texture || '',
      color: part.color || '#38bdf8',
      opacity: part.opacity ?? 1,
      emissive: part.emissive || null,
      doubleSide: part.shape === 'plane' || part.shape === 'ring' || part.shape === 'lathe'
    });
    const mesh = new THREE.Mesh(geo, mat);
    if (Array.isArray(part.pos)) mesh.position.set(Number(part.pos[0]) || 0, Number(part.pos[1]) || 0, Number(part.pos[2]) || 0);
    if (Array.isArray(part.rot)) {
      mesh.rotation.set(
        THREE.MathUtils.degToRad(Number(part.rot[0]) || 0),
        THREE.MathUtils.degToRad(Number(part.rot[1]) || 0),
        THREE.MathUtils.degToRad(Number(part.rot[2]) || 0)
      );
    }
    if (Array.isArray(part.scale)) mesh.scale.set(Number(part.scale[0]) || 1, Number(part.scale[1]) || 1, Number(part.scale[2]) || 1);
    group.add(mesh);

    if (part.anim) {
      animatedParts.push({ mesh, basePos: mesh.position.clone(), baseRot: mesh.rotation.clone(), baseScale: mesh.scale.clone(), anim: part.anim });
    }
  }

  // Normalize to comfortable classroom scale
  group.updateMatrixWorld(true);
  _box.setFromObject(group);
  const sz = _box.getSize(_vA);
  const maxD = Math.max(sz.x, sz.y, sz.z) || 1;
  const targetSize = Number(spec.targetSize || 0.5);
  if (maxD > targetSize * 1.4 || maxD < targetSize * 0.4) {
    const sc = targetSize / maxD;
    group.scale.multiplyScalar(sc);
  }
  _box.setFromObject(group);
  const center = _box.getCenter(_vB);
  const finalSize = _box.getSize(_vA);
  // Shift children around local center so rotation & explode work cleanly
  for (const ch of group.children) ch.position.sub(center.clone().divide(group.scale));

  const customBehavior = (animatedParts.length || spec.animate) ? {
    kind: 'dynamic_motion',
    update(dt, elapsed) {
      if (spec.animate?.spin) group.rotation.y += Number(spec.animate.spin) * dt;
      if (spec.animate?.bob) group.position.y += Math.sin(elapsed * 2.2) * Number(spec.animate.bob) * dt;
      for (const ap of animatedParts) {
        if (ap.anim.spin_y) ap.mesh.rotation.y += Number(ap.anim.spin_y) * dt;
        if (ap.anim.spin_z) ap.mesh.rotation.z += Number(ap.anim.spin_z) * dt;
        if (ap.anim.pulse) {
          const p = 1 + Math.sin(elapsed * (ap.anim.speed || 4)) * Number(ap.anim.pulse);
          ap.mesh.scale.copy(ap.baseScale).multiplyScalar(p);
        }
        if (ap.anim.pendulum) {
          ap.mesh.rotation.z = ap.baseRot.z + Math.sin(elapsed * (ap.anim.speed || 3)) * Number(ap.anim.pendulum);
        }
      }
    }
  } : null;

  return {
    group,
    gripType: Math.max(finalSize.x, finalSize.z) > 0.36 ? 'two_handed' : 'sides',
    gripRadius: Math.max(finalSize.x, finalSize.y, finalSize.z) * 0.5,
    dims: { L: finalSize.x, H: finalSize.y, W: finalSize.z },
    customBehavior
  };
}