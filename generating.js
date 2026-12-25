import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const _box = new THREE.Box3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

// ============================================================================
// 1. PROCEDURAL PBR TEXTURE & MATERIAL SYNTHESIZER (512px)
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

    const size = 512;
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const b = document.createElement('canvas'); b.width = size; b.height = size;
    const bctx = b.getContext('2d');

    const base = new THREE.Color(hexColor);
    const baseCss = '#' + base.getHexString();
    const darkCss = '#' + base.clone().multiplyScalar(0.58).getHexString();
    const lightCss = '#' + base.clone().lerp(new THREE.Color(0xffffff), 0.34).getHexString();

    ctx.fillStyle = baseCss; ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, size, size);

    if (kind === 'grain' || kind === 'leather_grain' || kind === 'fur') {
      const n = kind === 'fur' ? 1800 : 1100;
      for (let i = 0; i < n; i++) {
        const x = Math.random() * size, y = Math.random() * size;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.07)';
        if (kind === 'fur') {
          ctx.fillRect(x, y, 2, 10 + Math.random() * 14);
          bctx.fillStyle = i % 2 === 0 ? '#5c5c5c' : '#a8a8a8';
          bctx.fillRect(x, y, 2, 12);
        } else {
          const r = 2 + Math.random() * 5.5;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          bctx.fillStyle = i % 2 === 0 ? '#5e5e5e' : '#a2a2a2';
          bctx.beginPath(); bctx.arc(x, y, r * 0.85, 0, Math.PI * 2); bctx.fill();
        }
      }
    } else if (kind === 'wood_grain' || kind === 'bark') {
      const step = kind === 'bark' ? 8 : 5;
      for (let y = 0; y < size; y += step) {
        const wave = Math.sin(y * 0.06) * 20;
        ctx.fillStyle = y % (step * 2) === 0 ? darkCss : baseCss;
        ctx.globalAlpha = kind === 'bark' ? 0.5 : 0.35;
        ctx.fillRect(0, y, size, step - 1);
        ctx.fillStyle = 'rgba(25,12,3,0.22)';
        ctx.fillRect((y * 9 + wave) % size, y, 70 + Math.random() * 110, 2);
        bctx.fillStyle = y % (step * 2) === 0 ? '#4e4e4e' : '#9c9c9c';
        bctx.fillRect(0, y, size, step - 1);
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'leaf') {
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = i % 2 === 0 ? lightCss : darkCss;
        ctx.globalAlpha = 0.25;
        ctx.beginPath();
        ctx.ellipse(Math.random() * size, Math.random() * size, 12, 5, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(size * 0.5, 0); ctx.lineTo(size * 0.5, size); ctx.stroke();
      for (let y = 40; y < size; y += 64) {
        ctx.beginPath(); ctx.moveTo(size * 0.5, y); ctx.lineTo(size * 0.15, y - 40); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(size * 0.5, y); ctx.lineTo(size * 0.85, y - 40); ctx.stroke();
      }
    } else if (kind === 'woven') {
      const step = 16;
      for (let y = 0; y < size; y += step) for (let x = 0; x < size; x += step) {
        const alt = ((x + y) / step) % 2 === 0;
        ctx.fillStyle = alt ? lightCss : darkCss; ctx.globalAlpha = 0.28;
        ctx.fillRect(x, y, step - 3, step - 3);
        bctx.fillStyle = alt ? '#b4b4b4' : '#525252';
        bctx.fillRect(x, y, step - 3, step - 3);
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'brushed') {
      for (let y = 0; y < size; y += 2) {
        const v = 0.06 + Math.random() * 0.11;
        ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${v})`;
        ctx.fillRect(0, y, size, 1.5);
        bctx.fillStyle = Math.random() > 0.5 ? '#9c9c9c' : '#646464';
        bctx.fillRect(0, y, size, 1.5);
      }
    } else if (kind === 'circuit') {
      ctx.strokeStyle = lightCss; ctx.lineWidth = 3;
      for (let i = 0; i < 42; i++) {
        let x = Math.floor(Math.random() * 16) * 32, y = Math.floor(Math.random() * 16) * 32;
        ctx.beginPath(); ctx.moveTo(x, y);
        for (let s = 0; s < 4; s++) {
          if (Math.random() > 0.5) x += (Math.random() > 0.5 ? 32 : -32);
          else y += (Math.random() > 0.5 ? 32 : -32);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
      }
    } else if (kind === 'marble') {
      for (let k = 0; k < 28; k++) {
        ctx.strokeStyle = k % 2 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(25,35,50,0.26)';
        ctx.lineWidth = 1.5 + Math.random() * 4;
        ctx.beginPath();
        let x = Math.random() * size, y = 0; ctx.moveTo(x, y);
        while (y < size) { x += (Math.random() - 0.5) * 44; y += 22; ctx.lineTo(x, y); }
        ctx.stroke();
      }
    } else if (kind === 'brick') {
      ctx.fillStyle = '#cbd5e1'; ctx.fillRect(0, 0, size, size);
      const bh = 42, bw = 85;
      for (let r = 0; r < size / bh + 1; r++) {
        const ox = (r % 2) * (bw / 2);
        for (let col = -1; col <= size / bw + 1; col++) {
          ctx.fillStyle = Math.random() > 0.5 ? baseCss : darkCss;
          ctx.fillRect(col * bw + ox + 3, r * bh + 3, bw - 6, bh - 6);
          bctx.fillStyle = '#bababa'; bctx.fillRect(col * bw + ox + 3, r * bh + 3, bw - 6, bh - 6);
        }
      }
    } else if (kind === 'checker') {
      const sq = 48;
      for (let y = 0; y < size; y += sq) for (let x = 0; x < size; x += sq) {
        ctx.fillStyle = ((x + y) / sq) % 2 === 0 ? lightCss : darkCss;
        ctx.fillRect(x, y, sq, sq);
      }
    } else if (kind === 'stripes') {
      for (let y = 0; y < size; y += 32) {
        ctx.fillStyle = y % 64 === 0 ? lightCss : baseCss;
        ctx.fillRect(0, y, size, 16);
      }
    } else if (kind === 'dots' || kind === 'scales') {
      ctx.fillStyle = lightCss;
      for (let y = 24; y < size; y += 48) for (let x = 24; x < size; x += 48) {
        ctx.beginPath(); ctx.arc(x + ((y / 48) % 2) * 24, y, kind === 'scales' ? 20 : 10, 0, Math.PI * 2); ctx.fill();
      }
    } else if (kind === 'grid') {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2.5;
      for (let i = 0; i <= size; i += 48) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
      }
    } else if (kind === 'stone') {
      for (let i = 0; i < 1400; i++) {
        const x = Math.random() * size, y = Math.random() * size, r = 2 + Math.random() * 7;
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.11)';
        ctx.fillRect(x, y, r, r);
        bctx.fillStyle = Math.random() > 0.5 ? '#4c4c4c' : '#b2b2b2';
        bctx.fillRect(x, y, r, r);
      }
    } else if (kind === 'ripple' || kind === 'galaxy') {
      for (let i = 0; i < 42; i++) {
        ctx.strokeStyle = kind === 'galaxy' ? 'rgba(200,235,255,0.4)' : 'rgba(255,255,255,0.24)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(Math.random() * size, Math.random() * size, 24 + Math.random() * 55, 10 + Math.random() * 20, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (kind === 'galaxy') {
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 200; i++) ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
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

    const opts = { color: hex, roughness: 0.42, metalness: 0.05, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide };
    if (preset === 'leather') { opts.roughness = 0.34; opts.metalness = 0.06; opts.clearcoat = 0.35; }
    else if (preset === 'fabric' || preset === 'cloth') { opts.roughness = 0.88; opts.metalness = 0; opts.side = THREE.DoubleSide; }
    else if (preset === 'wood') { opts.roughness = 0.66; opts.metalness = 0.02; }
    else if (preset === 'metal') { opts.roughness = 0.24; opts.metalness = 0.88; }
    else if (preset === 'gold') { opts.roughness = 0.18; opts.metalness = 0.95; }
    else if (preset === 'silver') { opts.roughness = 0.16; opts.metalness = 0.97; }
    else if (preset === 'rubber') { opts.roughness = 0.88; opts.metalness = 0; }
    else if (preset === 'ceramic' || preset === 'glossy') { opts.roughness = 0.12; opts.clearcoat = 0.9; }
    else if (preset === 'stone') { opts.roughness = 0.92; opts.metalness = 0; }
    else if (preset === 'glass') {
      opts.transparent = true; opts.opacity = Math.min(opacity, 0.26);
      opts.roughness = 0.05; opts.clearcoat = 1.0; opts.ior = 1.45;
      opts.depthWrite = false; opts.side = THREE.DoubleSide;
    }
    else if (preset === 'water' || preset === 'liquid') {
      opts.transparent = true; opts.opacity = Math.min(opacity, 0.86);
      opts.roughness = 0.08; opts.clearcoat = 0.85;
      opts.emissive = hex; opts.emissiveIntensity = 0.18;
      opts.depthWrite = true;
    }
    else if (preset === 'neon') { opts.emissive = hex; opts.emissiveIntensity = 1.25; opts.roughness = 0.2; }
    else if (preset === 'matte') { opts.roughness = 0.95; opts.metalness = 0; }

    if (opacity < 0.99 && preset !== 'glass' && preset !== 'water' && preset !== 'liquid') {
      opts.transparent = true; opts.opacity = opacity;
    }
    if (emissive) { opts.emissive = resolveColorHex(emissive); opts.emissiveIntensity = 0.45; }

    if (texKind) {
      const { map, bumpMap } = this._makeTexture(texKind, hex);
      opts.map = map;
      if (['grain', 'leather_grain', 'wood_grain', 'bark', 'leaf', 'woven', 'stone', 'brick', 'brushed', 'fur', 'scales'].includes(texKind)) {
        opts.bumpMap = bumpMap;
        opts.bumpScale = 0.018;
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
// 2. SEALED LIQUID VOLUME PHYSICS
// ============================================================================

export function createLiquidVessel(matLib, {
  length = 0.46, width = 0.34, height = 0.42, fill = 0.6, color = '#0ea5e9', shape = 'box'
} = {}) {
  const group = new THREE.Group();
  const state = {
    L: Math.max(0.15, length), W: Math.max(0.15, width), H: Math.max(0.15, height),
    fill: THREE.MathUtils.clamp(fill, 0, 0.95), targetFill: THREE.MathUtils.clamp(fill, 0, 0.95),
    shape: shape === 'cylinder' ? 'cylinder' : 'box',
    sloshX: 0, sloshZ: 0, sloshVelX: 0, sloshVelZ: 0,
    prevWorldPos: new THREE.Vector3(), prevVel: new THREE.Vector3(), hasPrevPos: false,
    setWaterFill(f) { this.targetFill = THREE.MathUtils.clamp(Number(f), 0, 0.95); },
    setDimensions(nl, nw, nh) {
      this.L = Math.max(0.15, nl); this.W = Math.max(0.15, nw); this.H = Math.max(0.15, nh);
      rebuild();
    }
  };

  const glassMat = matLib.getMaterial({ material: 'glass', color: '#dbeafe', opacity: 0.24 });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.75 });
  const liqMat = matLib.getMaterial({ material: 'liquid', texture: 'ripple', color, opacity: 0.86 });
  const surfMat = matLib.getMaterial({ material: 'glossy', color, opacity: 0.9, doubleSide: true });

  const glassMesh = new THREE.Mesh(new THREE.BufferGeometry(), glassMat);
  glassMesh.renderOrder = 4;
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMat);
  edges.renderOrder = 5;

  const liquidBody = new THREE.Mesh(new THREE.BufferGeometry(), liqMat);
  liquidBody.renderOrder = 1;
  const surfMesh = new THREE.Mesh(new THREE.BufferGeometry(), surfMat);
  surfMesh.renderOrder = 1;

  let bodyBase = null, surfBase = null;
  const N = 33, hNow = new Float32Array(N * N), hPrev = new Float32Array(N * N);
  let waterTime = 0, dropTime = 0;
  const stepWaves = dt => { // real wave equation: ripples travel, reflect off the walls and fade
    waterTime = Math.min(waterTime + dt, 0.1);
    while (waterTime >= 1 / 60) {
      waterTime -= 1 / 60; dropTime -= 1 / 60;
      if (dropTime <= 0) { dropTime = 0.35 + Math.random() * 0.6; hNow[(2 + Math.random() * 29 | 0) * N + (2 + Math.random() * 29 | 0)] -= 0.014; }
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        const i = z * N + x, avg = (hNow[x ? i - 1 : i] + hNow[x < N - 1 ? i + 1 : i] + hNow[z ? i - N : i] + hNow[z < N - 1 ? i + N : i]) / 4;
        hPrev[i] = (hNow[i] + (hNow[i] - hPrev[i]) + (avg - hNow[i]) * 1.4) * 0.992;
      }
      for (let i = 0; i < N * N; i++) { const v = hPrev[i]; hPrev[i] = hNow[i]; hNow[i] = v; }
    }
  };
  const heightAt = (x, z) => {
    const u = THREE.MathUtils.clamp(x / (state.L * 0.94) + 0.5, 0, 0.999) * (N - 1), v = THREE.MathUtils.clamp(z / (state.W * 0.94) + 0.5, 0, 0.999) * (N - 1);
    const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * N + i;
    return (hNow[k] * (1 - a) + hNow[k + 1] * a) * (1 - b) + (hNow[k + N] * (1 - a) + hNow[k + N + 1] * a) * b;
  };

  function rebuild() {
    glassMesh.geometry.dispose();
    edges.geometry.dispose();
    liquidBody.geometry.dispose();
    surfMesh.geometry.dispose();

    const gGeo = state.shape === 'cylinder'
      ? new THREE.CylinderGeometry(state.L * 0.5, state.L * 0.5, state.H, 28, 1, false)
      : new THREE.BoxGeometry(state.L, state.H, state.W);
    glassMesh.geometry = gGeo;
    edges.geometry = new THREE.EdgesGeometry(gGeo);

    const bGeo = state.shape === 'cylinder'
      ? new THREE.CylinderGeometry(state.L * 0.47, state.L * 0.47, 1, 24, 6)
      : new THREE.BoxGeometry(state.L * 0.94, 1, state.W * 0.94, 8, 4, 8);
    liquidBody.geometry = bGeo;
    bodyBase = bGeo.attributes.position.array.slice();

    const round = state.shape === 'cylinder', R = state.L * 0.47;
    const sGeo = new THREE.PlaneGeometry(round ? R * 2 : state.L * 0.94, round ? R * 2 : state.W * 0.94, 32, 32);
    if (round) { // squeeze the square grid into a disc
      const a = sGeo.attributes.position;
      for (let i = 0; i < a.count; i++) {
        const x = a.getX(i) / R, y = a.getY(i) / R;
        a.setXY(i, x * Math.sqrt(1 - y * y / 2) * R, y * Math.sqrt(1 - x * x / 2) * R);
      }
    }
    sGeo.rotateX(-Math.PI / 2);
    surfMesh.geometry = sGeo;
    surfBase = sGeo.attributes.position.array.slice();
  }
  rebuild();

  const bGeo = new THREE.SphereGeometry(0.0085, 7, 7);
  const bMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72 });
  const bubbles = Array.from({ length: 16 }, () => {
    const b = new THREE.Mesh(bGeo, bMat);
    b.renderOrder = 3;
    b.userData = { speed: 0.09 + Math.random() * 0.16, phase: Math.random() * 10, rx: (Math.random() - 0.5) * 0.7, rz: (Math.random() - 0.5) * 0.7 };
    group.add(b);
    return b;
  });

  group.add(liquidBody, surfMesh, glassMesh, edges);

  const _upLocal = new THREE.Vector3();
  const _invQ = new THREE.Quaternion();
  const _curVel = new THREE.Vector3();
  const _accel = new THREE.Vector3();

  return {
    group, gripType: 'two_handed', gripRadius: Math.max(state.L, state.W) * 0.5,
    dims: { L: state.L, W: state.W, H: state.H }, isLiquid: true,
    customBehavior: {
      kind: 'liquid_vessel', state,
      update(dt, elapsed) {
        state.fill = THREE.MathUtils.lerp(state.fill, state.targetFill, 1 - Math.exp(-dt * 3.5));
        const wh = Math.max(0.008, state.H * state.fill);
        const vis = state.fill > 0.015;
        liquidBody.visible = vis; surfMesh.visible = vis;

        group.getWorldPosition(_vA);
        group.getWorldQuaternion(_invQ).invert();
        _upLocal.set(0, 1, 0).applyQuaternion(_invQ);

        if (state.hasPrevPos && dt > 1e-4) {
          _curVel.copy(_vA).sub(state.prevWorldPos).divideScalar(dt).clampLength(0, 8);
          _accel.copy(_curVel).sub(state.prevVel).divideScalar(dt).clampLength(0, 25);
          state.prevVel.copy(_curVel);
          _accel.applyQuaternion(_invQ);
          state.sloshVelX -= _accel.x * 0.16 * dt;
          state.sloshVelZ -= _accel.z * 0.16 * dt;
        }
        state.prevWorldPos.copy(_vA);
        state.hasPrevPos = true;

        const tiltTargetX = THREE.MathUtils.clamp(-_upLocal.x * 0.9, -0.45, 0.45);
        const tiltTargetZ = THREE.MathUtils.clamp(-_upLocal.z * 0.9, -0.45, 0.45);

        state.sloshVelX = (state.sloshVelX - (state.sloshX - tiltTargetX) * 28 * dt) * Math.pow(0.18, dt);
        state.sloshVelZ = (state.sloshVelZ - (state.sloshZ - tiltTargetZ) * 28 * dt) * Math.pow(0.18, dt);
        state.sloshX = THREE.MathUtils.clamp(state.sloshX + state.sloshVelX * dt, -0.42, 0.42);
        state.sloshZ = THREE.MathUtils.clamp(state.sloshZ + state.sloshVelZ * dt, -0.42, 0.42);

        const yBottom = -state.H * 0.5 + 0.005;
        const yTopNominal = yBottom + wh;
        stepWaves(dt);
        const waveAt = (x, z) => {
          const slosh = x * state.sloshX * 0.85 + z * state.sloshZ * 0.85;
          const ripple = heightAt(x, z);
          return THREE.MathUtils.clamp(slosh + ripple, -wh * 0.45, (state.H - wh) * 0.85);
        };

        const bp = liquidBody.geometry.attributes.position;
        for (let i = 0; i < bp.count; i++) {
          const bx = bodyBase[i * 3], by = bodyBase[i * 3 + 1], bz = bodyBase[i * 3 + 2];
          const frac = by + 0.5;
          bp.setY(i, yBottom + frac * wh + waveAt(bx, bz) * frac);
        }
        bp.needsUpdate = true;
        liquidBody.geometry.computeVertexNormals();

        const sp = surfMesh.geometry.attributes.position;
        for (let i = 0; i < sp.count; i++) {
          const bx = surfBase[i * 3], bz = surfBase[i * 3 + 2];
          sp.setY(i, yTopNominal + waveAt(bx, bz) + 0.002);
        }
        sp.needsUpdate = true;
        surfMesh.geometry.computeVertexNormals();

        for (const b of bubbles) {
          b.visible = vis && wh > 0.05;
          if (!b.visible) continue;
          const u = (elapsed * b.userData.speed + b.userData.phase) % 1;
          b.position.set(b.userData.rx * state.L * 0.72, THREE.MathUtils.lerp(yBottom + 0.015, yTopNominal - 0.012, u), b.userData.rz * state.W * 0.72);
        }
      }
    }
  };
}

// ============================================================================
// 3. WOVEN VERLET CLOTH PHYSICS
// ============================================================================

export function createClothObject(matLib, {
  width = 0.58, height = 0.7, color = '#3b82f6', position = new THREE.Vector3(0, 1.5, -1.0)
} = {}) {
  const segsX = 18, segsY = 22, cols = segsX + 1, rows = segsY + 1, count = cols * rows;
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
  const addLink = (a, b, stiff = 1.0) => {
    const ia = a * 3, ib = b * 3;
    links.push([a, b, Math.hypot(pos[ia] - pos[ib], pos[ia + 1] - pos[ib + 1], pos[ia + 2] - pos[ib + 2]), stiff]);
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    if (c < cols - 1) addLink(i, i + 1, 1.0);
    if (r < rows - 1) addLink(i, i + cols, 1.0);
    if (c < cols - 1 && r < rows - 1) addLink(i, i + cols + 1, 0.72);
    if (c > 0 && r < rows - 1) addLink(i, i + cols - 1, 0.72);
    if (c < cols - 2) addLink(i, i + 2, 0.32);
    if (r < rows - 2) addLink(i, i + cols * 2, 0.32);
  }

  const geo = new THREE.PlaneGeometry(width, height, segsX, segsY);
  const mesh = new THREE.Mesh(geo, matLib.getMaterial({ material: 'fabric', texture: 'woven', color, doubleSide: true }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;

  const centroid = new THREE.Vector3().copy(position);
  let activeDragIdx = -1, clothTime = 0;

  const syncBounds = () => {
    const attr = geo.attributes.position;
    attr.array.set(pos);
    attr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < count; i++) { sx += pos[i * 3]; sy += pos[i * 3 + 1]; sz += pos[i * 3 + 2]; }
    centroid.set(sx / count, sy / count, sz / count);
  };
  syncBounds();

  return {
    mesh,
    getCenter(out = new THREE.Vector3()) { return out.copy(centroid); },
    setPinPosition(cornerIdx, worldPos) {
      const vIdx = cornerIdx === 0 ? 0 : cornerIdx === 1 ? cols - 1 : cornerIdx === 2 ? (rows - 1) * cols : count - 1;
      pinned[vIdx] = 1;
      pinTargets.set(vIdx, worldPos.clone());
    },
    grabNearest(worldPos) {
      let best = 0, bestD = Infinity;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const d = (pos[i3] - worldPos.x) ** 2 + (pos[i3 + 1] - worldPos.y) ** 2 + (pos[i3 + 2] - worldPos.z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
      activeDragIdx = best;
      pinned[best] = 1;
      pinTargets.set(best, worldPos.clone());
      return best;
    },
    moveGrabbed(worldPos) {
      if (activeDragIdx >= 0) pinTargets.set(activeDragIdx, worldPos.clone());
    },
    releaseGrabbed(keepTopCorners = false) {
      if (activeDragIdx >= 0) {
        if (!keepTopCorners || (activeDragIdx !== 0 && activeDragIdx !== cols - 1)) {
          pinned[activeDragIdx] = 0;
          pinTargets.delete(activeDragIdx);
        }
        activeDragIdx = -1;
      }
    },
    unpinAll() { pinned.fill(0); pinTargets.clear(); activeDragIdx = -1; },
    applyImpulse(vec) {
      for (let i = 0; i < count; i++) if (!pinned[i]) {
        prev[i * 3] -= vec.x * 0.015;
        prev[i * 3 + 1] -= vec.y * 0.015;
        prev[i * 3 + 2] -= vec.z * 0.015;
      }
    },
    update(dt, elapsed) {
      const h = 1 / 90, dt2 = h * h; // fixed time step: smooth at any frame rate
      clothTime = Math.min(clothTime + dt, 3 * h);
      const windX = Math.sin(elapsed * 1.9) * 1.15 + Math.cos(elapsed * 3.7) * 0.45;
      const windZ = Math.cos(elapsed * 1.4) * 1.45 + Math.sin(elapsed * 2.9) * 0.55;
      const nrm = geo.attributes.normal.array;

      while (clothTime >= h) {
      clothTime -= h;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        if (pinned[i]) {
          const t = pinTargets.get(i);
          if (t) { pos[i3] = prev[i3] = t.x; pos[i3 + 1] = prev[i3 + 1] = t.y; pos[i3 + 2] = prev[i3 + 2] = t.z; }
          continue;
        }
        const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
        const vx = (x - prev[i3]) * 0.982, vy = (y - prev[i3 + 1]) * 0.982, vz = (z - prev[i3 + 2]) * 0.982;
        const dot = Math.abs(nrm[i3] * windX + nrm[i3 + 2] * windZ);
        pos[i3] = x + vx + windX * (0.25 + dot * 0.75) * dt2;
        pos[i3 + 1] = y + vy - 8.6 * dt2;
        pos[i3 + 2] = z + vz + windZ * (0.25 + dot * 0.75) * dt2;
        prev[i3] = x; prev[i3 + 1] = y; prev[i3 + 2] = z;
      }

      for (let it = 0; it < 5; it++) {
        for (const [a, b, rest, stiff] of links) {
          const ia = a * 3, ib = b * 3;
          const dxC = pos[ib] - pos[ia], dyC = pos[ib + 1] - pos[ia + 1], dzC = pos[ib + 2] - pos[ia + 2];
          const dist = Math.hypot(dxC, dyC, dzC) || 1e-5;
          const diff = ((dist - rest) / dist) * stiff;
          const wA = pinned[a] ? 0 : pinned[b] ? 1 : 0.5;
          const wB = pinned[b] ? 0 : pinned[a] ? 1 : 0.5;
          pos[ia] += dxC * diff * wA; pos[ia + 1] += dyC * diff * wA; pos[ia + 2] += dzC * diff * wA;
          pos[ib] -= dxC * diff * wB; pos[ib + 1] -= dyC * diff * wB; pos[ib + 2] -= dzC * diff * wB;
        }
        const body = mesh.userData.body; // cloth slides around the teacher instead of passing through
        if (body) for (let i = 0; i < count; i++) {
          const x = pos[i * 3] - body.x, z = pos[i * 3 + 2] - body.z, d = Math.hypot(x, z);
          if (d < 0.36 && d > 1e-4 && pos[i * 3 + 1] < 1.85) { pos[i * 3] = body.x + x / d * 0.36; pos[i * 3 + 2] = body.z + z / d * 0.36; }
        }
        for (let i = 0; i < count; i++) if (pos[i * 3 + 1] < 0.015) pos[i * 3 + 1] = 0.015;
      }
      }
      syncBounds();
    },
    dispose() { mesh.parent?.remove(mesh); geo.dispose(); }
  };
}

// ============================================================================
// 4. GLOWING 3D CATMULL-ROM AIR DRAWING ENGINE
// ============================================================================

export class AirDrawingSystem {
  constructor(scene) { this.scene = scene; this.strokes = []; }

  draw({ points, color = '#7ce3c4', duration = 2.0, hold = 5.0, radius = 0.011 } = {}) {
    if (!Array.isArray(points) || points.length < 2) return [];
    const rawPts = [];
    for (const p of points) {
      if (!Array.isArray(p) || p.length < 3) continue;
      const v = new THREE.Vector3(Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0);
      if (!rawPts.length || rawPts[rawPts.length - 1].distanceToSquared(v) > 1e-4) rawPts.push(v);
    }
    if (rawPts.length < 2) return [];

    const curve = new THREE.CatmullRomCurve3(rawPts);
    const tubeGeo = new THREE.TubeGeometry(curve, Math.max(28, rawPts.length * 5), radius, 7, false);
    const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count;
    tubeGeo.setDrawRange(0, 0);
    const hex = resolveColorHex(color, '#7ce3c4');
    const mesh = new THREE.Mesh(tubeGeo, new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    mesh.renderOrder = 32;
    this.scene.add(mesh);

    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 2.8, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    orb.position.copy(rawPts[0]);
    orb.renderOrder = 33;
    this.scene.add(orb);
    this.strokes.push({ mesh, orb, curve, totalIndices, elapsed: 0, drawDur: Math.max(0.45, duration), holdDur: hold });
    return rawPts;
  }

  update(dt) {
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      s.elapsed += dt;
      const u = Math.min(1, s.elapsed / s.drawDur);
      s.mesh.geometry.setDrawRange(0, Math.floor(u * s.totalIndices));
      s.orb.position.copy(s.curve.getPointAt(u));
      if (s.elapsed > s.drawDur) {
        const fade = (s.elapsed - s.drawDur) / s.holdDur;
        s.mesh.material.opacity = Math.max(0, 1 - fade);
        s.orb.visible = false;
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
// 5. AUTO-DISCOVERING FUZZY GLB ASSET PICKER (Works on multi-word/messy filenames!)
// ============================================================================

const AR_CONCEPT_MAP = {
  'شجرة': ['tree'], 'نخلة': ['palm', 'tree'], 'تفاحة': ['apple'], 'قلب': ['heart'],
  'شمس': ['sun'], 'قمر': ['moon'], 'كوكب': ['planet'], 'ذرة': ['atom'], 'بركان': ['volcano'],
  'بطارية': ['battery'], 'مصباح': ['lamp', 'bulb'], 'زهرة': ['flower'], 'وردة': ['flower'],
  'نبات': ['plant'], 'مجهر': ['microscope'], 'صاروخ': ['rocket'], 'مغناطيس': ['magnet'],
  'ميزان': ['balance', 'scale'], 'كتلة': ['balance', 'mass'], 'وزن': ['balance'],
  'صندوق': ['box', 'cardboard'], 'علبة': ['box', 'cardboard'], 'مكعب': ['cube', 'box'],
  'كوب': ['cup', 'coffee'], 'فنجان': ['cup', 'coffee'], 'قهوة': ['coffee', 'cup'],
  'مخبار': ['graduated', 'cylinder'], 'مدرج': ['graduated', 'cylinder'], 'أنبوب': ['cylinder', 'tube'],
  'ثلج': ['ice', 'cube'], 'جليد': ['ice', 'cube'], 'شمعة': ['candle'], 'نار': ['candle', 'fire'],
  'بركار': ['compas', 'compass'], 'فرجار': ['compas', 'compass'], 'دائرة': ['compas', 'circle'],
  'حجر': ['rock', 'stone'], 'صخرة': ['rock', 'stone'], 'قارورة': ['bottle', 'water', 'plastic'],
  'زجاجة': ['bottle', 'water'], 'ماء': ['water', 'bottle'], 'منقلة': ['protractor'],
  'زاوية': ['protractor'], 'مسطرة': ['ruler'], 'طول': ['ruler'], 'بيتزا': ['pizza'],
  'بالون': ['ballon', 'balloon'], 'أناناس': ['pineapple']
};

const QUERY_SYNONYMS = {
  scale: ['balance'], weighing: ['balance'], mass: ['balance'],
  beaker: ['graduated', 'cylinder'], flask: ['graduated', 'cylinder'],
  compass: ['compas'], stone: ['rock'], pebble: ['rock'], boulder: ['rock'],
  balloon: ['ballon'], flame: ['candle'], fire: ['candle'], light: ['candle'],
  mug: ['cup', 'coffee'], tea: ['cup'], drink: ['bottle', 'cup'],
  carton: ['cardboard', 'box'], cube: ['box', 'ice']
};

const FILE_NOISE = new Set(['glb', 'just', 'a', 'an', 'the', 'of', 'on', 'in', 'with', 'and', 'texture', 'lowpoly', 'low', 'poly', 'model', '3d', 'l']);

function editDist(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function tokenizeFile(filename) {
  return String(filename || '')
    .replace(/\.glb$/i, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t && !FILE_NOISE.has(t) && !/^\d+$/.test(t));
}

function tokenSim(q, t) {
  if (q === t) return 1.0;
  if (q + 's' === t || t + 's' === q || q + 'es' === t || t + 'es' === q) return 0.96;
  if (q.length >= 4 && t.length >= 4 && (t.startsWith(q) || q.startsWith(t))) return 0.85;
  if (q.length >= 5 && t.length >= 5 && editDist(q, t) <= 1) return 0.8;
  return 0;
}

export class GlbModelLibrary {
  constructor(repoBaseUrl = './') {
    this.setBaseUrl(repoBaseUrl);
    this.loader = new GLTFLoader();
    this._cache = new Map();
    this._missing = new Set();
    this._availableFiles = null;
    this._aliasMap = null;
    this._discoverPromise = null;
  }

  setBaseUrl(url) {
    this.repoBaseUrl = (url || './').replace(/\/?$/, '/');
  }

  async discoverModels() {
    if (this._availableFiles !== null) return this._availableFiles;
    if (this._discoverPromise) return this._discoverPromise;

    this._discoverPromise = (async () => {
      const files = new Set();
      // 1. Optional models/manifest.json
      try {
        const res = await fetch(`${this.repoBaseUrl}models/manifest.json`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            for (const f of data) if (typeof f === 'string' && /\.glb$/i.test(f)) files.add(f.split('/').pop());
          } else if (data && typeof data === 'object') {
            this._aliasMap = data;
            for (const f of Object.values(data)) if (typeof f === 'string' && /\.glb$/i.test(f)) files.add(f.split('/').pop());
          }
        }
      } catch {}

      // 2. HTML directory index (local dev servers / Apache / Nginx / Vite)
      if (!files.size) {
        try {
          const res = await fetch(`${this.repoBaseUrl}models/`);
          if (res.ok) {
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('text/html')) {
              const html = await res.text();
              for (const m of html.matchAll(/href=["']([^"']*\.glb)["']/gi)) {
                const name = decodeURIComponent(m[1].split('/').pop());
                if (name) files.add(name);
              }
            }
          }
        } catch {}
      }

      // 3. Automatic GitHub Repository Contents API (works out-of-the-box on GitHub Pages!)
      if (!files.size) {
        try {
          let owner = '', repo = '', pathPrefix = '';
          const absUrl = new URL(this.repoBaseUrl, location.href);
          if (absUrl.hostname.endsWith('.github.io')) {
            owner = absUrl.hostname.split('.')[0];
            const segs = absUrl.pathname.split('/').filter(Boolean);
            repo = segs[0] || `${owner}.github.io`;
            pathPrefix = segs.slice(1).join('/');
          } else if (absUrl.hostname === 'raw.githubusercontent.com') {
            const segs = absUrl.pathname.split('/').filter(Boolean);
            owner = segs[0]; repo = segs[1];
            pathPrefix = segs.slice(3).join('/');
          }
          if (owner && repo) {
            const apiPath = (pathPrefix ? `${pathPrefix}/models` : 'models').replace(/^\/+/, '');
            const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${apiPath}`);
            if (res.ok) {
              const list = await res.json();
              if (Array.isArray(list)) {
                for (const item of list) if (item?.name && /\.glb$/i.test(item.name)) files.add(item.name);
              }
            }
          }
        } catch {}
      }

      this._availableFiles = Array.from(files).map(name => ({
        filename: name,
        tokens: tokenizeFile(name)
      }));
      return this._availableFiles;
    })();

    return this._discoverPromise;
  }

  getAvailableFilenames() {
    return (this._availableFiles || []).map(f => f.filename);
  }

  _extractQueryTokens(concept, altName = '') {
    const qTokens = new Set();
    const combined = `${concept || ''} ${altName || ''}`;

    for (const [ar, list] of Object.entries(AR_CONCEPT_MAP)) {
      if (combined.includes(ar)) for (const w of list) qTokens.add(w);
    }

    const words = combined.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !FILE_NOISE.has(w));
    for (const w of words) {
      qTokens.add(w);
      if (QUERY_SYNONYMS[w]) for (const s of QUERY_SYNONYMS[w]) qTokens.add(s);
    }
    return Array.from(qTokens);
  }

  async _fetchGlbFilename(filename) {
    if (this._cache.has(filename)) return this._cache.get(filename);
    if (this._missing.has(filename)) return null;

    const url = `${this.repoBaseUrl}models/${encodeURIComponent(filename)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 900);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) { this._missing.add(filename); return null; }
      const ab = await res.arrayBuffer();
      if (ab.byteLength < 12) { this._missing.add(filename); return null; }
      const magic = new TextDecoder().decode(new Uint8Array(ab, 0, 4));
      if (magic !== 'glTF') { this._missing.add(filename); return null; }
      const tmpl = await new Promise((resolve, reject) => this.loader.parse(ab, `${this.repoBaseUrl}models/`, resolve, reject));
      this._cache.set(filename, tmpl);
      return tmpl;
    } catch {
      this._missing.add(filename);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async tryLoadConcept(conceptName, targetSize = 0.54, altName = '') {
    const qTokens = this._extractQueryTokens(conceptName, altName);
    if (!qTokens.length) return null;

    const available = await this.discoverModels();
    let chosenFile = null;

    // Explicit alias match in manifest object if supplied
    if (this._aliasMap) {
      for (const q of qTokens) {
        if (typeof this._aliasMap[q] === 'string') { chosenFile = this._aliasMap[q]; break; }
      }
    }

    // Smart fuzzy multi-word matcher over ALL discovered files in models/
    if (!chosenFile && available.length) {
      let bestScore = 0;
      for (const entry of available) {
        let score = 0;
        for (const q of qTokens) {
          let bestTok = 0;
          for (const t of entry.tokens) bestTok = Math.max(bestTok, tokenSim(q, t));
          score += bestTok;
        }
        // Small bonus for exact full-phrase alignment
        if (score >= 0.78 && score > bestScore) {
          bestScore = score;
          chosenFile = entry.filename;
        }
      }
    }

    // Direct slug fallback ONLY if directory auto-discovery returned empty (e.g. restrictive offline server)
    let tmpl = null;
    if (chosenFile) {
      tmpl = await this._fetchGlbFilename(chosenFile);
    } else if (!available.length) {
      const slug = qTokens.join('_');
      const guesses = Array.from(new Set([slug, `${qTokens[0]}.glb`, `${slug}.glb`].map(s => s.endsWith('.glb') ? s : `${s}.glb`)));
      const res = await Promise.all(guesses.map(async g => ({ g, t: await this._fetchGlbFilename(g) })));
      const hit = res.find(r => r.t);
      if (hit) { chosenFile = hit.g; tmpl = hit.t; }
    }

    if (!tmpl || !chosenFile) return null;

    const cloned = SkeletonUtils.clone(tmpl.scene);
    cloned.traverse(n => {
      n.frustumCulled = false;
      n.renderOrder = 0;
      const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
      for (const m of mats) {
        m.depthTest = true;
        if (!m.transparent) m.depthWrite = true;
      }
    });

    const group = new THREE.Group();
    group.name = `glb_${chosenFile.replace(/\.glb$/i, '')}`;
    group.add(cloned);

    group.updateMatrixWorld(true);
    _box.setFromObject(group);
    const sz = _box.getSize(_vA);
    const maxD = Math.max(sz.x, sz.y, sz.z) || 1;
    const sc = Number(targetSize || 0.54) / maxD;
    cloned.scale.multiplyScalar(sc);
    group.updateMatrixWorld(true);
    _box.setFromObject(group);
    const center = _box.getCenter(_vB);
    cloned.position.sub(center);
    _box.setFromObject(group);
    const finalSize = _box.getSize(_vA);

    let mixer = null;
    if (tmpl.animations?.length) {
      mixer = new THREE.AnimationMixer(cloned);
      mixer.clipAction(tmpl.animations[0]).play();
    }

    return {
      group,
      fromGlb: chosenFile,
      gripType: Math.max(finalSize.x, finalSize.z) > 0.36 ? 'two_handed' : 'sides',
      gripRadius: Math.max(finalSize.x, finalSize.y, finalSize.z) * 0.5,
      dims: { L: finalSize.x, H: finalSize.y, W: finalSize.z },
      customBehavior: mixer ? { kind: 'glb_anim', update(dt) { mixer.update(dt); } } : null
    };
  }
}

// ============================================================================
// 6. RICH PROCEDURAL 3D GEOMETRY SYNTHESIZER
// ============================================================================

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

function buildGeometryFromSpec(part) {
  const s = String(part.shape || 'box').toLowerCase().trim();
  const sz = Array.isArray(part.size) ? part.size.map(v => Math.max(0.005, num(v, 0.15))) : [0.2, 0.2, 0.2];

  if (s === 'sphere') return new THREE.SphereGeometry(sz[0] || 0.12, 24, 18);
  if (s === 'hemisphere') return new THREE.SphereGeometry(sz[0] || 0.14, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
  if (s === 'ellipsoid') {
    const g = new THREE.SphereGeometry(1, 24, 18);
    g.scale(sz[0] || 0.12, sz[1] || sz[0] || 0.12, sz[2] || sz[0] || 0.12);
    return g;
  }
  if (s === 'icosahedron' || s === 'rock' || s === 'crystal') return new THREE.IcosahedronGeometry(sz[0] || 0.12, s === 'crystal' ? 0 : 1);
  if (s === 'dodecahedron') return new THREE.DodecahedronGeometry(sz[0] || 0.12, 0);
  if (s === 'cylinder') return new THREE.CylinderGeometry(sz[0] || 0.08, sz[1] ?? sz[0] ?? 0.08, sz[2] || 0.2, 24);
  if (s === 'cone') return new THREE.ConeGeometry(sz[0] || 0.1, sz[1] || 0.22, 24);
  if (s === 'pyramid') return new THREE.ConeGeometry((sz[0] || 0.26) * 0.72, sz[1] || 0.32, Math.max(3, Math.round(sz[2] || 4)));
  if (s === 'torus') return new THREE.TorusGeometry(sz[0] || 0.1, Math.min(sz[0] * 0.45, sz[1] || 0.024), 14, 32);
  if (s === 'torus_knot') return new THREE.TorusKnotGeometry(sz[0] || 0.1, sz[1] || 0.022, 64, 10);
  if (s === 'capsule') return new THREE.CapsuleGeometry(sz[0] || 0.08, sz[1] || 0.18, 10, 16);
  if (s === 'ring') return new THREE.RingGeometry(sz[0] || 0.08, Math.max((sz[0] || 0.08) + 0.01, sz[1] || 0.14), 32);
  if (s === 'plane') return new THREE.PlaneGeometry(sz[0] || 0.3, sz[1] || 0.3);

  if (s === 'rounded_box') {
    const w = sz[0] || 0.2, h = sz[1] || w, d = sz[2] || w;
    const r = Math.min(w, h, d) * 0.14;
    const hw = Math.max(0.005, w * 0.5 - r), hh = Math.max(0.005, h * 0.5 - r);
    const sh = new THREE.Shape();
    sh.moveTo(-hw, -hh - r);
    sh.lineTo(hw, -hh - r);
    sh.quadraticCurveTo(hw + r, -hh - r, hw + r, -hh);
    sh.lineTo(hw + r, hh);
    sh.quadraticCurveTo(hw + r, hh + r, hw, hh + r);
    sh.lineTo(-hw, hh + r);
    sh.quadraticCurveTo(-hw - r, hh + r, -hw - r, hh);
    sh.lineTo(-hw - r, -hh);
    sh.quadraticCurveTo(-hw - r, -hh - r, -hw, -hh - r);
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: Math.max(0.01, d - r * 2),
      bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3
    });
    g.center();
    return g;
  }

  if (s === 'lathe' && Array.isArray(part.profile) && part.profile.length >= 2) {
    const pts = part.profile
      .filter(p => Array.isArray(p) && p.length >= 2)
      .map(p => new THREE.Vector2(Math.max(0.001, num(p[0], 0.02)), num(p[1], 0)));
    if (pts.length >= 2) {
      const g = new THREE.LatheGeometry(pts, 32);
      g.computeVertexNormals();
      return g;
    }
  }

  if (s === 'extrude_polygon' && Array.isArray(part.pts) && part.pts.length >= 3) {
    const pts = part.pts.filter(p => Array.isArray(p) && p.length >= 2).map(p => [num(p[0], 0), num(p[1], 0)]);
    if (pts.length >= 3) {
      const sh = new THREE.Shape();
      sh.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
      sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, {
        depth: Math.max(0.008, num(part.depth, 0.04)),
        bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.007, bevelSegments: 2
      });
      g.clearGroups();
      g.center();
      return g;
    }
  }

  if (s === 'helix' || s === 'spring') {
    const R = sz[0] || 0.08, H = sz[1] || 0.24, turns = Math.max(2, num(part.turns, 5));
    const pts = [];
    for (let i = 0; i <= turns * 16; i++) {
      const u = i / (turns * 16);
      const a = u * turns * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * R, (u - 0.5) * H, Math.sin(a) * R));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 18, Math.max(0.004, num(part.radius, 0.012)), 8, false);
  }

  if (s === 'tube' && Array.isArray(part.path) && part.path.length >= 2) {
    const pts = [];
    for (const p of part.path) {
      if (!Array.isArray(p) || p.length < 3) continue;
      const v = new THREE.Vector3(num(p[0], 0), num(p[1], 0), num(p[2], 0));
      if (!pts.length || pts[pts.length - 1].distanceToSquared(v) > 1e-5) pts.push(v);
    }
    if (pts.length >= 2) {
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(16, pts.length * 6), Math.max(0.004, num(part.radius, 0.014)), 10, Boolean(part.closed));
    }
  }

  return new THREE.BoxGeometry(sz[0] || 0.2, sz[1] || sz[0] || 0.2, sz[2] || sz[0] || 0.2);
}

function makePartMesh(matLib, part) {
  const geo = buildGeometryFromSpec(part);
  const s = String(part.shape || 'box').toLowerCase();
  const mat = matLib.getMaterial({
    material: part.material || 'plastic',
    texture: part.texture || '',
    color: part.color || '#38bdf8',
    opacity: part.opacity ?? 1,
    emissive: part.emissive || null,
    doubleSide: s === 'plane' || s === 'ring' || s === 'lathe' || s === 'hemisphere'
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  if (Array.isArray(part.pos)) mesh.position.set(num(part.pos[0], 0), num(part.pos[1], 0), num(part.pos[2], 0));
  if (Array.isArray(part.rot)) {
    mesh.rotation.set(
      THREE.MathUtils.degToRad(num(part.rot[0], 0)),
      THREE.MathUtils.degToRad(num(part.rot[1], 0)),
      THREE.MathUtils.degToRad(num(part.rot[2], 0))
    );
  }
  if (Array.isArray(part.scale)) mesh.scale.set(num(part.scale[0], 1), num(part.scale[1], 1), num(part.scale[2], 1));
  return mesh;
}

export function compileDynamicObject(matLib, spec = {}) {
  let parts = spec.parts;
  if (typeof parts === 'string') {
    try { parts = JSON.parse(parts); } catch { parts = []; }
  }
  if (!Array.isArray(parts) || !parts.length) return null;

  const group = new THREE.Group();
  group.name = spec.name || 'generated_object';
  const animatedParts = [];

  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    const radialCount = Math.max(1, Math.min(24, Math.round(num(part.radial_count, 1))));
    const mirror = String(part.mirror || '').toLowerCase();

    const instances = [];
    if (radialCount > 1) {
      const basePos = Array.isArray(part.pos) ? [num(part.pos[0], 0), num(part.pos[1], 0), num(part.pos[2], 0)] : [0.1, 0, 0];
      const rad = Math.hypot(basePos[0], basePos[2]) || 0.12;
      const baseAng = Math.atan2(basePos[2], basePos[0]);
      for (let k = 0; k < radialCount; k++) {
        const ang = baseAng + (k / radialCount) * Math.PI * 2;
        const clonePart = {
          ...part,
          pos: [Math.cos(ang) * rad, basePos[1], Math.sin(ang) * rad],
          rot: Array.isArray(part.rot)
            ? [num(part.rot[0]), num(part.rot[1]) - THREE.MathUtils.radToDeg(ang), num(part.rot[2])]
            : [0, -THREE.MathUtils.radToDeg(ang), 0]
        };
        instances.push(makePartMesh(matLib, clonePart));
      }
    } else {
      instances.push(makePartMesh(matLib, part));
      if (mirror === 'x' || mirror === 'z') {
        const mp = { ...part, pos: Array.isArray(part.pos) ? [...part.pos] : [0, 0, 0] };
        if (mirror === 'x') mp.pos[0] = -num(mp.pos[0], 0);
        if (mirror === 'z') mp.pos[2] = -num(mp.pos[2], 0);
        instances.push(makePartMesh(matLib, mp));
      }
    }

    for (const mesh of instances) {
      group.add(mesh);
      if (part.anim && typeof part.anim === 'object') {
        animatedParts.push({ mesh, anim: part.anim });
      }
    }
  }

  if (!group.children.length) return null;

  group.updateMatrixWorld(true);
  _box.setFromObject(group);
  const sz = _box.getSize(_vA);
  const maxD = Math.max(sz.x, sz.y, sz.z) || 1;
  const targetSize = num(spec.targetSize, 0.52);
  const sc = THREE.MathUtils.clamp(targetSize / maxD, 0.08, 4.0);
  if (Math.abs(sc - 1) > 0.05) group.scale.multiplyScalar(sc);

  group.updateMatrixWorld(true);
  _box.setFromObject(group);
  const center = _box.getCenter(_vB);
  const localShift = center.clone().divide(group.scale);
  for (const ch of group.children) ch.position.sub(localShift);

  group.updateMatrixWorld(true);
  _box.setFromObject(group);
  const finalSize = _box.getSize(_vA);

  for (const ap of animatedParts) {
    ap.basePos = ap.mesh.position.clone();
    ap.baseRot = ap.mesh.rotation.clone();
    ap.baseScale = ap.mesh.scale.clone();
    ap.orbitRadius = Math.hypot(ap.basePos.x, ap.basePos.z);
    ap.orbitAngle0 = Math.atan2(ap.basePos.z, ap.basePos.x);
  }

  const customBehavior = (animatedParts.length || spec.animate) ? {
    kind: 'dynamic_motion',
    update(dt, elapsed) {
      if (spec.animate?.spin) group.rotation.y += num(spec.animate.spin, 0) * dt;
      if (spec.animate?.bob) group.position.y += Math.sin(elapsed * 2.2) * num(spec.animate.bob, 0) * dt;
      for (const ap of animatedParts) {
        if (ap.anim.spin_x) ap.mesh.rotation.x += num(ap.anim.spin_x, 0) * dt;
        if (ap.anim.spin_y) ap.mesh.rotation.y += num(ap.anim.spin_y, 0) * dt;
        if (ap.anim.spin_z) ap.mesh.rotation.z += num(ap.anim.spin_z, 0) * dt;
        if (ap.anim.pulse) {
          const p = 1 + Math.sin(elapsed * num(ap.anim.speed, 4)) * num(ap.anim.pulse, 0);
          ap.mesh.scale.copy(ap.baseScale).multiplyScalar(p);
        }
        if (ap.anim.pendulum) {
          ap.mesh.rotation.z = ap.baseRot.z + Math.sin(elapsed * num(ap.anim.speed, 3)) * num(ap.anim.pendulum, 0);
        }
        if (ap.anim.orbit && ap.orbitRadius > 1e-3) {
          const a = ap.orbitAngle0 + elapsed * num(ap.anim.orbit, 1);
          ap.mesh.position.x = Math.cos(a) * ap.orbitRadius;
          ap.mesh.position.z = Math.sin(a) * ap.orbitRadius;
        }
        if (ap.anim.bob) {
          ap.mesh.position.y = ap.basePos.y + Math.sin(elapsed * num(ap.anim.speed, 2.5)) * num(ap.anim.bob, 0);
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