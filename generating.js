import * as THREE from 'three';

const _box = new THREE.Box3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

// ============================================================================
// 1. PROCEDURAL PBR TEXTURE & MATERIAL LIBRARY (Cached, Quest-friendly)
// ============================================================================

const COLOR_NAMES = {
  red: '#dc2626', blue: '#2563eb', solid_blue: '#2563eb', green: '#16a34a',
  yellow: '#eab308', gold: '#d97706', silver: '#cbd5e1', black: '#1f2937',
  white: '#f8fafc', brown: '#78350f', leather: '#7c2d12', orange: '#ea580c',
  pink: '#ec4899', purple: '#7c3aed', teal: '#0d9488', gray: '#64748b',
  grey: '#64748b', cream: '#fef3c7', sky: '#38bdf8', glass: '#bae6fd',
  water: '#0ea5e9', wood: '#92623a', dark_wood: '#5c3a21', terracotta: '#c2410c'
};

export function resolveColorHex(val, fallback = '#38bdf8') {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const k = val.toLowerCase().trim();
    if (COLOR_NAMES[k]) return new THREE.Color(COLOR_NAMES[k]).getHex();
    try { return new THREE.Color(val).getHex(); } catch {}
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
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');

    const b = document.createElement('canvas');
    b.width = size; b.height = size;
    const bctx = b.getContext('2d');

    const base = new THREE.Color(hexColor);
    const baseCss = '#' + base.getHexString();
    const darkCss = '#' + base.clone().multiplyScalar(0.68).getHexString();
    const lightCss = '#' + base.clone().lerp(new THREE.Color(0xffffff), 0.28).getHexString();

    ctx.fillStyle = baseCss; ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, size, size);

    if (kind === 'leather_grain') {
      for (let i = 0; i < 650; i++) {
        const x = Math.random() * size, y = Math.random() * size, r = 2 + Math.random() * 5;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        bctx.fillStyle = i % 2 === 0 ? '#656565' : '#9c9c9c';
        bctx.beginPath(); bctx.arc(x, y, r * 0.85, 0, Math.PI * 2); bctx.fill();
      }
      // Subtle leather sheen highlight
      const g = ctx.createLinearGradient(0, 0, size, size);
      g.addColorStop(0, 'rgba(255,255,255,0.12)');
      g.addColorStop(0.5, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.12)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
    } else if (kind === 'wood_grain') {
      for (let y = 0; y < size; y += 4) {
        const wave = Math.sin(y * 0.08) * 14;
        ctx.fillStyle = y % 8 === 0 ? darkCss : baseCss;
        ctx.globalAlpha = y % 8 === 0 ? 0.28 : 0.45;
        ctx.fillRect(0, y, size, 3);
        ctx.fillStyle = 'rgba(40,20,5,0.18)';
        ctx.fillRect((y * 7 + wave) % size, y, 60 + Math.random() * 70, 1.5);
        bctx.fillStyle = y % 8 === 0 ? '#666' : '#8c8c8c';
        bctx.fillRect(0, y, size, 3);
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'woven') {
      const step = 12;
      for (let y = 0; y < size; y += step) {
        for (let x = 0; x < size; x += step) {
          const alt = ((x + y) / step) % 2 === 0;
          ctx.fillStyle = alt ? lightCss : darkCss;
          ctx.globalAlpha = 0.22;
          ctx.fillRect(x, y, step - 2, step - 2);
          bctx.fillStyle = alt ? '#a8a8a8' : '#5c5c5c';
          bctx.fillRect(x, y, step - 2, step - 2);
        }
      }
      ctx.globalAlpha = 1;
    } else if (kind === 'brushed_metal') {
      for (let y = 0; y < size; y += 2) {
        const v = 0.06 + Math.random() * 0.1;
        ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${v})`;
        ctx.fillRect(0, y, size, 1);
        bctx.fillStyle = Math.random() > 0.5 ? '#969696' : '#6c6c6c';
        bctx.fillRect(0, y, size, 1);
      }
    } else if (kind === 'marble') {
      for (let k = 0; k < 18; k++) {
        ctx.strokeStyle = k % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(30,41,59,0.22)';
        ctx.lineWidth = 1 + Math.random() * 3;
        ctx.beginPath();
        let x = Math.random() * size, y = 0; ctx.moveTo(x, y);
        while (y < size) { x += (Math.random() - 0.5) * 34; y += 16; ctx.lineTo(x, y); }
        ctx.stroke();
      }
    } else if (kind === 'brick') {
      ctx.fillStyle = '#d1d5db'; ctx.fillRect(0, 0, size, size);
      const bh = 32, bw = 64;
      for (let r = 0; r < size / bh; r++) {
        const ox = (r % 2) * (bw / 2);
        for (let col = -1; col <= size / bw; col++) {
          ctx.fillStyle = Math.random() > 0.5 ? baseCss : darkCss;
          ctx.fillRect(col * bw + ox + 2, r * bh + 2, bw - 4, bh - 4);
          bctx.fillStyle = '#b0b0b0';
          bctx.fillRect(col * bw + ox + 2, r * bh + 2, bw - 4, bh - 4);
        }
      }
    } else if (kind === 'checker') {
      const sq = 32;
      for (let y = 0; y < size; y += sq) for (let x = 0; x < size; x += sq) {
        if (((x + y) / sq) % 2 === 0) { ctx.fillStyle = lightCss; ctx.fillRect(x, y, sq, sq); }
        else { ctx.fillStyle = darkCss; ctx.fillRect(x, y, sq, sq); }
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
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 2;
      for (let i = 0; i <= size; i += 32) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
      }
    } else if (kind === 'stone') {
      for (let i = 0; i < 800; i++) {
        const x = Math.random() * size, y = Math.random() * size, r = 1 + Math.random() * 5;
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.1)';
        ctx.fillRect(x, y, r, r);
        bctx.fillStyle = Math.random() > 0.5 ? '#555' : '#aaa';
        bctx.fillRect(x, y, r, r);
      }
    } else if (kind === 'water_ripple') {
      for (let i = 0; i < 24; i++) {
        ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(Math.random() * size, Math.random() * size, 18 + Math.random() * 34, 8 + Math.random() * 14, Math.random() * Math.PI, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const map = new THREE.CanvasTexture(c);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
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
      if (preset === 'leather') texKind = 'leather_grain';
      else if (preset === 'wood') texKind = 'wood_grain';
      else if (preset === 'fabric' || preset === 'cloth') texKind = 'woven';
      else if (preset === 'metal' || preset === 'gold' || preset === 'silver') texKind = 'brushed_metal';
      else if (preset === 'stone') texKind = 'stone';
      else if (preset === 'water') texKind = 'water_ripple';
    }

    const opts = {
      color: hex,
      roughness: 0.45,
      metalness: 0.05,
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide
    };

    if (preset === 'leather') { opts.roughness = 0.36; opts.metalness = 0.08; opts.clearcoat = 0.35; }
    else if (preset === 'fabric' || preset === 'cloth') { opts.roughness = 0.88; opts.metalness = 0.0; opts.side = THREE.DoubleSide; }
    else if (preset === 'wood') { opts.roughness = 0.68; opts.metalness = 0.02; }
    else if (preset === 'metal') { opts.roughness = 0.28; opts.metalness = 0.82; }
    else if (preset === 'gold') { opts.color = resolveColorHex(color || '#f59e0b'); opts.roughness = 0.2; opts.metalness = 0.92; }
    else if (preset === 'silver') { opts.color = resolveColorHex(color || '#e2e8f0'); opts.roughness = 0.18; opts.metalness = 0.95; }
    else if (preset === 'rubber') { opts.roughness = 0.86; opts.metalness = 0.0; }
    else if (preset === 'ceramic' || preset === 'glossy') { opts.roughness = 0.14; opts.clearcoat = 0.8; }
    else if (preset === 'stone') { opts.roughness = 0.92; opts.metalness = 0.0; }
    else if (preset === 'leaf') { opts.roughness = 0.62; opts.side = THREE.DoubleSide; }
    else if (preset === 'glass') { opts.transparent = true; opts.opacity = Math.min(opacity, 0.3); opts.roughness = 0.06; opts.depthWrite = false; opts.side = THREE.DoubleSide; }
    else if (preset === 'water') { opts.transparent = true; opts.opacity = Math.min(opacity, 0.72); opts.roughness = 0.12; opts.emissive = 0x0369a1; opts.emissiveIntensity = 0.22; }
    else if (preset === 'neon') { opts.emissive = hex; opts.emissiveIntensity = 1.1; opts.roughness = 0.2; }
    else if (preset === 'matte') { opts.roughness = 0.95; opts.metalness = 0.0; }

    if (opacity < 0.99) { opts.transparent = true; opts.opacity = opacity; }
    if (emissive) { opts.emissive = resolveColorHex(emissive); opts.emissiveIntensity = 0.45; }

    if (texKind) {
      const { map, bumpMap } = this._makeTexture(texKind, hex);
      opts.map = map;
      if (['leather_grain', 'wood_grain', 'woven', 'stone', 'brick', 'brushed_metal'].includes(texKind)) {
        opts.bumpMap = bumpMap;
        opts.bumpScale = texKind === 'leather_grain' ? 0.012 : texKind === 'woven' ? 0.015 : 0.02;
      }
    }

    const mat = new THREE.MeshPhysicalMaterial(opts);
    this._matCache.set(mKey, mat);
    return mat;
  }

  dispose() {
    for (const m of this._matCache.values()) m.dispose();
    for (const t of this._texCache.values()) { t.map.dispose(); t.bumpMap.dispose(); }
    this._matCache.clear();
    this._texCache.clear();
  }
}

// ============================================================================
// 2. REALISTIC WATER VOLUME SIMULATION (Waves + Slosh Inertia + Bubbles!)
// ============================================================================

export function createWaterContainer(matLib, { length = 0.48, width = 0.34, height = 0.4, waterFill = 0.65 } = {}) {
  const group = new THREE.Group();
  const state = {
    L: length, W: width, H: height,
    fill: waterFill, targetFill: waterFill,
    sloshX: 0, sloshZ: 0, sloshVelX: 0, sloshVelZ: 0,
    prevWorldPos: new THREE.Vector3(), hasPrevPos: false,
    setWaterFill(f) { this.targetFill = THREE.MathUtils.clamp(Number(f), 0, 0.97); },
    setDimensions(nl, nw, nh) {
      this.L = Math.max(0.15, nl); this.W = Math.max(0.15, nw); this.H = Math.max(0.15, nh);
      rebuildGeometries();
    }
  };

  const glassMat = matLib.getMaterial({ material: 'glass', color: '#dbeafe', opacity: 0.25 });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc });
  const waterMat = matLib.getMaterial({ material: 'water', texture: 'water_ripple', color: '#0ea5e9', opacity: 0.72 });
  const surfMat = new THREE.MeshPhysicalMaterial({
    color: 0x7dd3fc, transparent: true, opacity: 0.65, roughness: 0.08, clearcoat: 0.9, side: THREE.DoubleSide
  });

  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(state.L, state.H, state.W), glassMat);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(glassMesh.geometry), edgeMat);
  const waterBody = new THREE.Mesh(new THREE.BoxGeometry(state.L * 0.95, 1, state.W * 0.95), waterMat);
  const surfaceGeo = new THREE.PlaneGeometry(state.L * 0.95, state.W * 0.95, 10, 10);
  surfaceGeo.rotateX(-Math.PI / 2);
  const surfaceMesh = new THREE.Mesh(surfaceGeo, surfMat);
  const basePos = surfaceGeo.attributes.position.array.slice();

  // Subtle rising bubbles inside the water!
  const bubbleCount = 14;
  const bubbleGeo = new THREE.SphereGeometry(0.008, 6, 6);
  const bubbleMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.7 });
  const bubbles = [];
  for (let i = 0; i < bubbleCount; i++) {
    const b = new THREE.Mesh(bubbleGeo, bubbleMat);
    b.userData = { speed: 0.08 + Math.random() * 0.14, phase: Math.random() * 10, rx: (Math.random() - 0.5) * 0.7, rz: (Math.random() - 0.5) * 0.7 };
    group.add(b); bubbles.push(b);
  }

  let surfBase = basePos;
  function rebuildGeometries() {
    glassMesh.geometry.dispose(); glassMesh.geometry = new THREE.BoxGeometry(state.L, state.H, state.W);
    edges.geometry.dispose(); edges.geometry = new THREE.EdgesGeometry(glassMesh.geometry);
    waterBody.geometry.dispose(); waterBody.geometry = new THREE.BoxGeometry(state.L * 0.95, 1, state.W * 0.95);
    const nextSurf = new THREE.PlaneGeometry(state.L * 0.95, state.W * 0.95, 10, 10);
    nextSurf.rotateX(-Math.PI / 2);
    surfaceMesh.geometry.dispose(); surfaceMesh.geometry = nextSurf;
    surfBase = nextSurf.attributes.position.array.slice();
  }

  group.add(glassMesh, edges, waterBody, surfaceMesh);

  const customBehavior = {
    kind: 'water_container',
    state,
    update(dt, elapsed) {
      // Smooth fill transition
      state.fill = THREE.MathUtils.lerp(state.fill, state.targetFill, 1 - Math.exp(-dt * 2.8));
      const wh = Math.max(0.006, state.H * state.fill);
      const hasWater = state.fill > 0.015;
      waterBody.visible = hasWater; surfaceMesh.visible = hasWater;

      // Sloshing inertia from container movement/grab acceleration
      group.getWorldPosition(_vA);
      if (state.hasPrevPos && dt > 1e-4) {
        const vx = (_vA.x - state.prevWorldPos.x) / dt;
        const vz = (_vA.z - state.prevWorldPos.z) / dt;
        state.sloshVelX -= THREE.MathUtils.clamp(vx, -5, 5) * 0.45 * dt;
        state.sloshVelZ -= THREE.MathUtils.clamp(vz, -5, 5) * 0.45 * dt;
      }
      state.prevWorldPos.copy(_vA); state.hasPrevPos = true;

      // Spring-damper slosh oscillation
      state.sloshVelX += -state.sloshX * 26 * dt; state.sloshVelX *= Math.pow(0.25, dt);
      state.sloshVelZ += -state.sloshZ * 26 * dt; state.sloshVelZ *= Math.pow(0.25, dt);
      state.sloshX = THREE.MathUtils.clamp(state.sloshX + state.sloshVelX * dt, -0.25, 0.25);
      state.sloshZ = THREE.MathUtils.clamp(state.sloshZ + state.sloshVelZ * dt, -0.25, 0.25);

      waterBody.scale.y = wh;
      waterBody.position.y = -state.H * 0.5 + wh * 0.5 + 0.004;

      const sPos = surfaceMesh.geometry.attributes.position;
      for (let i = 0; i < sPos.count; i++) {
        const bx = surfBase[i * 3], bz = surfBase[i * 3 + 2];
        const ripple = Math.sin(bx * 18 + elapsed * 3.8) * 0.005 + Math.cos(bz * 16 + elapsed * 3.1) * 0.004;
        const slosh = bx * state.sloshX * 0.35 + bz * state.sloshZ * 0.35;
        sPos.setY(i, ripple + slosh);
      }
      sPos.needsUpdate = true;
      surfaceMesh.geometry.computeVertexNormals();
      surfaceMesh.position.y = -state.H * 0.5 + wh + 0.005;

      // Rising bubbles
      const yMin = -state.H * 0.5 + 0.015;
      const yMax = -state.H * 0.5 + wh - 0.01;
      for (const b of bubbles) {
        b.visible = hasWater && wh > 0.05;
        if (!b.visible) continue;
        const u = ((elapsed * b.userData.speed + b.userData.phase) % 1);
        b.position.set(b.userData.rx * state.L, THREE.MathUtils.lerp(yMin, yMax, u), b.userData.rz * state.W);
      }
    }
  };

  return { group, gripType: 'two_handed', gripRadius: Math.max(length, width) * 0.5, dims: { L: length, W: width, H: height }, customBehavior, isLiquid: true };
}

// ============================================================================
// 3. REALISTIC WOVEN VERLET CLOTH SIMULATION
// ============================================================================

export function createClothObject(matLib, scene, { width = 0.58, height = 0.72, color = '#3b82f6', position = new THREE.Vector3(0, 1.5, -1.0) } = {}) {
  const segsX = 10, segsY = 12, cols = segsX + 1, rows = segsY + 1, count = cols * rows;
  const dx = width / segsX, dy = height / segsY;
  const pos = new Float32Array(count * 3), prev = new Float32Array(count * 3), pinned = new Uint8Array(count);
  const pinTargets = new Map();

  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const idx = r * cols + c;
    pos[idx * 3] = prev[idx * 3] = position.x + (c - segsX * 0.5) * dx;
    pos[idx * 3 + 1] = prev[idx * 3 + 1] = position.y - r * dy;
    pos[idx * 3 + 2] = prev[idx * 3 + 2] = position.z;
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
  const mat = matLib.getMaterial({ material: 'fabric', texture: 'woven', color, doubleSide: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  scene.add(mesh);

  return {
    mesh,
    setPinPosition(cornerIdx, worldPos) {
      const vIdx = cornerIdx === 0 ? 0 : cornerIdx === 1 ? cols - 1 : cornerIdx === 2 ? (rows - 1) * cols : count - 1;
      pinned[vIdx] = 1; pinTargets.set(vIdx, worldPos.clone());
    },
    unpinAll() { pinned.fill(0); pinTargets.clear(); },
    applyImpulse(vec) {
      for (let i = 0; i < count; i++) {
        if (pinned[i]) continue;
        prev[i * 3] -= vec.x * 0.016; prev[i * 3 + 1] -= vec.y * 0.016; prev[i * 3 + 2] -= vec.z * 0.016;
      }
    },
    update(dt, elapsed) {
      const h = Math.min(dt, 0.025), dt2 = h * h;
      const wx = Math.sin(elapsed * 1.7) * 0.28, wz = Math.cos(elapsed * 1.2) * 0.2;
      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        if (pinned[i]) {
          const tgt = pinTargets.get(i);
          if (tgt) { pos[i3] = prev[i3] = tgt.x; pos[i3 + 1] = prev[i3 + 1] = tgt.y; pos[i3 + 2] = prev[i3 + 2] = tgt.z; }
          continue;
        }
        const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
        pos[i3] = x + (x - prev[i3]) * 0.985 + wx * dt2;
        pos[i3 + 1] = y + (y - prev[i3 + 1]) * 0.985 - 7.8 * dt2;
        pos[i3 + 2] = z + (z - prev[i3 + 2]) * 0.985 + wz * dt2;
        prev[i3] = x; prev[i3 + 1] = y; prev[i3 + 2] = z;
      }
      for (let it = 0; it < 5; it++) {
        for (const [a, b, rest] of links) {
          const ia = a * 3, ib = b * 3;
          const dxC = pos[ib] - pos[ia], dyC = pos[ib + 1] - pos[ia + 1], dzC = pos[ib + 2] - pos[ia + 2];
          const dist = Math.hypot(dxC, dyC, dzC) || 1e-5, diff = (dist - rest) / dist;
          const wA = pinned[a] ? 0 : pinned[b] ? 1 : 0.5, wB = pinned[b] ? 0 : pinned[a] ? 1 : 0.5;
          pos[ia] += dxC * diff * wA; pos[ia + 1] += dyC * diff * wA; pos[ia + 2] += dzC * diff * wA;
          pos[ib] -= dxC * diff * wB; pos[ib + 1] -= dyC * diff * wB; pos[ib + 2] -= dzC * diff * wB;
        }
        for (let i = 0; i < count; i++) if (pos[i * 3 + 1] < 0.015) pos[i * 3 + 1] = 0.015;
      }
      const attr = geo.attributes.position;
      attr.array.set(pos); attr.needsUpdate = true; geo.computeVertexNormals();
    },
    dispose() { scene.remove(mesh); geo.dispose(); }
  };
}

// ============================================================================
// 4. GLOWING 3D AIR DRAWING SYSTEM (Smooth Catmull-Rom Tube Strokes)
// ============================================================================

export class AirDrawingSystem {
  constructor(scene) {
    this.scene = scene;
    this.strokes = [];
  }

  _shapePoints(shape, center, scale = 0.25) {
    const c = new THREE.Vector3(center[0], center[1], center[2]);
    const pts = [];
    for (let i = 0; i <= 32; i++) {
      const u = i / 32;
      if (shape === 'rectangle') {
        const w = scale * 1.15, h = scale * 0.78;
        if (u < 0.25) pts.push(new THREE.Vector3(c.x - w + (u / 0.25) * 2 * w, c.y + h, c.z));
        else if (u < 0.5) pts.push(new THREE.Vector3(c.x + w, c.y + h - ((u - 0.25) / 0.25) * 2 * h, c.z));
        else if (u < 0.75) pts.push(new THREE.Vector3(c.x + w - ((u - 0.5) / 0.25) * 2 * w, c.y - h, c.z));
        else pts.push(new THREE.Vector3(c.x - w, c.y - h + ((u - 0.75) / 0.25) * 2 * h, c.z));
      } else if (shape === 'triangle') {
        const v = [new THREE.Vector3(c.x, c.y + scale, c.z), new THREE.Vector3(c.x + scale, c.y - scale * 0.75, c.z), new THREE.Vector3(c.x - scale, c.y - scale * 0.75, c.z), new THREE.Vector3(c.x, c.y + scale, c.z)];
        const seg = Math.min(2, Math.floor(u * 3));
        pts.push(new THREE.Vector3().lerpVectors(v[seg], v[seg + 1], u * 3 - seg));
      } else if (shape === 'arrow') pts.push(new THREE.Vector3(c.x - scale + u * scale * 2, c.y + Math.sin(u * Math.PI) * 0.08, c.z));
      else if (shape === 'spiral') { const a = u * Math.PI * 5, r = 0.03 + u * scale; pts.push(new THREE.Vector3(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, c.z)); }
      else if (shape === 'wave') pts.push(new THREE.Vector3(c.x - scale * 1.4 + u * scale * 2.8, c.y + Math.sin(u * Math.PI * 4) * scale * 0.5, c.z));
      else if (shape === 'heart') {
        const t = u * Math.PI * 2;
        const x = 16 * Math.pow(Math.sin(t), 3) / 16 * scale;
        const y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16 * scale;
        pts.push(new THREE.Vector3(c.x + x, c.y + y, c.z));
      } else if (shape === 'star') {
        const k = Math.floor(u * 10), r = k % 2 === 0 ? scale : scale * 0.44, a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        pts.push(new THREE.Vector3(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, c.z));
      } else {
        const a = u * Math.PI * 2;
        pts.push(new THREE.Vector3(c.x + Math.cos(a) * scale, c.y + Math.sin(a) * scale, c.z));
      }
    }
    return pts;
  }

  draw({ shape = 'circle', points = null, center = [0.08, 1.32, -1.08], color = '#7ce3c4', duration = 2.4, hold = 4.0 } = {}) {
    const rawPts = (Array.isArray(points) && points.length >= 2)
      ? points.map(p => new THREE.Vector3(p[0], p[1], p[2]))
      : this._shapePoints(shape, center, 0.25);

    const curve = new THREE.CatmullRomCurve3(rawPts);
    const tubeGeo = new THREE.TubeGeometry(curve, 48, 0.009, 6, false);
    const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count;
    tubeGeo.setDrawRange(0, 0);

    const hex = resolveColorHex(color, '#7ce3c4');
    const mat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.95 });
    const mesh = new THREE.Mesh(tubeGeo, mat);
    mesh.renderOrder = 32;
    this.scene.add(mesh);

    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    orb.position.copy(rawPts[0]);
    this.scene.add(orb);

    this.strokes.push({ mesh, orb, curve, totalIndices, elapsed: 0, drawDur: Math.max(0.6, duration), holdDur: hold });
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
// 5. IMPROVISED MULTI-PART 3D BLUEPRINT COMPILER (Shoes, Cups, Tajines, ANY object!)
// ============================================================================

const BUILTIN_BLUEPRINTS = {
  shoe: {
    name: 'textured_shoe',
    gripType: 'underneath',
    parts: [
      { shape: 'extrude_polygon', pts: [[-0.08, -0.22], [0.08, -0.22], [0.1, -0.05], [0.08, 0.14], [0.04, 0.25], [-0.04, 0.25], [-0.08, 0.14], [-0.1, -0.05]], depth: 0.035, pos: [0, -0.09, 0], rot: [-90, 0, 0], color: '#1f2937', material: 'rubber' },
      { shape: 'cylinder', size: [0.038, 0.042, 0.11], pos: [0, -0.135, -0.15], color: '#7c2d12', material: 'wood', texture: 'wood_grain' },
      { shape: 'ellipsoid', size: [0.095, 0.09, 0.19], pos: [0, -0.02, 0.07], color: '#b91c1c', material: 'leather', texture: 'leather_grain' },
      { shape: 'cylinder', size: [0.088, 0.082, 0.12], pos: [0, 0.015, -0.13], color: '#b91c1c', material: 'leather', texture: 'leather_grain' },
      { shape: 'torus', size: [0.082, 0.015], pos: [0, 0.045, -0.02], rot: [75, 0, 0], color: '#991b1b', material: 'leather', texture: 'leather_grain' },
      { shape: 'torus', size: [0.025, 0.008], pos: [0.085, 0.038, -0.01], rot: [0, 90, 0], color: '#f59e0b', material: 'gold' }
    ]
  },
  cup: {
    name: 'ceramic_cup',
    gripType: 'sides',
    parts: [
      { shape: 'lathe', profile: [[0, -0.14], [0.1, -0.14], [0.12, -0.05], [0.14, 0.14], [0.125, 0.14], [0.105, -0.11], [0, -0.11]], color: '#e0f2fe', material: 'ceramic', texture: 'marble' },
      { shape: 'torus', size: [0.075, 0.016], pos: [0.14, 0.01, 0], color: '#0284c7', material: 'ceramic' }
    ]
  },
  tajine: {
    name: 'algerian_tajine',
    gripType: 'two_handed',
    parts: [
      { shape: 'lathe', profile: [[0, -0.12], [0.22, -0.12], [0.26, -0.04], [0.24, -0.04], [0.2, -0.1], [0, -0.1]], color: '#c2410c', material: 'ceramic', texture: 'stone' },
      { shape: 'lathe', profile: [[0.23, -0.04], [0.14, 0.1], [0.045, 0.22], [0.055, 0.25], [0, 0.26]], color: '#ea580c', material: 'ceramic', texture: 'stripes' }
    ]
  },
  volcano: {
    name: 'volcano',
    gripType: 'two_handed',
    parts: [
      { shape: 'lathe', profile: [[0.34, -0.2], [0.24, -0.05], [0.14, 0.12], [0.09, 0.2], [0.04, 0.16]], color: '#57534e', material: 'stone', texture: 'stone' },
      { shape: 'sphere', size: [0.08], pos: [0, 0.17, 0], color: '#f97316', material: 'neon', emissive: '#ef4444' }
    ]
  },
  pyramid: {
    name: 'pyramid',
    gripType: 'underneath',
    parts: [
      { shape: 'pyramid', size: [0.44, 0.46], color: '#2563eb', material: 'stone', texture: 'brick' },
      { shape: 'box', size: [0.48, 0.03, 0.48], pos: [0, -0.23, 0], color: '#92623a', material: 'wood', texture: 'wood_grain' }
    ]
  },
  cat: {
    name: 'cat',
    gripType: 'underneath',
    parts: [
      { shape: 'capsule', size: [0.1, 0.2], rot: [90, 0, 0], color: '#f59e0b', material: 'fabric', texture: 'stripes' },
      { shape: 'sphere', size: [0.1], pos: [0, 0.13, 0.17], color: '#f59e0b', material: 'fabric' },
      { shape: 'cone', size: [0.035, 0.08], pos: [-0.06, 0.22, 0.17], rot: [0, 0, 15], color: '#d97706', material: 'fabric' },
      { shape: 'cone', size: [0.035, 0.08], pos: [0.06, 0.22, 0.17], rot: [0, 0, -15], color: '#d97706', material: 'fabric' },
      { shape: 'sphere', size: [0.015], pos: [-0.038, 0.145, 0.26], color: '#10b981', material: 'glossy' },
      { shape: 'sphere', size: [0.015], pos: [0.038, 0.145, 0.26], color: '#10b981', material: 'glossy' },
      { shape: 'cylinder', size: [0.022, 0.022, 0.16], pos: [-0.06, -0.1, 0.1], color: '#d97706', material: 'fabric' },
      { shape: 'cylinder', size: [0.022, 0.022, 0.16], pos: [0.06, -0.1, 0.1], color: '#d97706', material: 'fabric' },
      { shape: 'cylinder', size: [0.024, 0.024, 0.16], pos: [-0.06, -0.1, -0.1], color: '#d97706', material: 'fabric' },
      { shape: 'cylinder', size: [0.024, 0.024, 0.16], pos: [0.06, -0.1, -0.1], color: '#d97706', material: 'fabric' },
      { shape: 'tube', path: [[0, 0.02, -0.18], [0, 0.12, -0.26], [0.06, 0.2, -0.28]], radius: 0.018, color: '#f59e0b', material: 'fabric' }
    ]
  },
  heart: {
    name: 'human_heart',
    gripType: 'palm_wrap',
    parts: [
      { shape: 'ellipsoid', size: [0.12, 0.17, 0.11], pos: [0.04, -0.03, 0], rot: [0, 0, 15], color: '#dc2626', material: 'leather', texture: 'leather_grain' },
      { shape: 'ellipsoid', size: [0.1, 0.14, 0.095], pos: [-0.06, -0.01, 0.02], color: '#b91c1c', material: 'leather' },
      { shape: 'tube', path: [[0, 0.08, 0], [-0.03, 0.2, 0.02], [0.07, 0.19, -0.02], [0.09, 0.05, -0.04]], radius: 0.024, color: '#ef4444', material: 'glossy' },
      { shape: 'cylinder', size: [0.026, 0.026, 0.14], pos: [-0.04, 0.13, 0.05], rot: [0, 0, 22], color: '#2563eb', material: 'glossy' }
    ]
  },
  soccer_ball: {
    name: 'soccer_ball',
    gripType: 'palm_wrap',
    parts: [{ shape: 'sphere', size: [0.16], color: '#f8fafc', material: 'leather', texture: 'checker' }]
  }
};

function buildPartGeometry(part) {
  const s = String(part.shape || 'box').toLowerCase();
  const sz = Array.isArray(part.size) ? part.size : [0.2, 0.2, 0.2];
  if (s === 'sphere') return new THREE.SphereGeometry(sz[0] || 0.12, 20, 16);
  if (s === 'ellipsoid') {
    const g = new THREE.SphereGeometry(1, 20, 16);
    g.scale(sz[0] || 0.12, sz[1] || 0.12, sz[2] || 0.12);
    return g;
  }
  if (s === 'cylinder') return new THREE.CylinderGeometry(sz[0] || 0.08, sz[1] ?? sz[0] ?? 0.08, sz[2] || 0.2, 18);
  if (s === 'cone') return new THREE.ConeGeometry(sz[0] || 0.1, sz[1] || 0.22, 18);
  if (s === 'pyramid') return new THREE.ConeGeometry((sz[0] || 0.3) * 0.72, sz[1] || 0.35, 4);
  if (s === 'torus') return new THREE.TorusGeometry(sz[0] || 0.1, sz[1] || 0.02, 12, 24);
  if (s === 'capsule') return new THREE.CapsuleGeometry(sz[0] || 0.08, sz[1] || 0.18, 8, 14);
  if (s === 'plane') return new THREE.PlaneGeometry(sz[0] || 0.3, sz[1] || 0.3);
  if (s === 'lathe' && Array.isArray(part.profile) && part.profile.length >= 2) {
    const pts = part.profile.map(p => new THREE.Vector2(Math.max(0.001, p[0]), p[1]));
    return new THREE.LatheGeometry(pts, 24);
  }
  if (s === 'extrude_polygon' && Array.isArray(part.pts) && part.pts.length >= 3) {
    const shape = new THREE.Shape();
    shape.moveTo(part.pts[0][0], part.pts[0][1]);
    for (let i = 1; i < part.pts.length; i++) shape.lineTo(part.pts[i][0], part.pts[i][1]);
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: part.depth || 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 });
  }
  if (s === 'tube' && Array.isArray(part.path) && part.path.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(part.path.map(p => new THREE.Vector3(p[0], p[1], p[2])));
    return new THREE.TubeGeometry(curve, 20, part.radius || 0.015, 8, false);
  }
  return new THREE.BoxGeometry(sz[0] || 0.2, sz[1] || sz[0] || 0.2, sz[2] || sz[0] || 0.2);
}

export function compileBlueprint(matLib, spec = {}) {
  const key = String(spec.type || spec.name || '').toLowerCase().trim();
  const baseBlueprint = (!spec.parts?.length && BUILTIN_BLUEPRINTS[key]) ? BUILTIN_BLUEPRINTS[key] : null;
  const parts = Array.isArray(spec.parts) && spec.parts.length ? spec.parts : (baseBlueprint?.parts || null);

  if (!parts) return null; // Caller falls back to standard primitive builder

  const group = new THREE.Group();
  group.name = spec.name || baseBlueprint?.name || key || 'improvised_object';

  for (const part of parts) {
    const geo = buildPartGeometry(part);
    const mat = matLib.getMaterial({
      material: part.material || 'plastic',
      texture: part.texture || '',
      color: part.color || spec.appearance || '#38bdf8',
      opacity: part.opacity ?? 1,
      emissive: part.emissive || null,
      doubleSide: part.shape === 'plane' || part.shape === 'lathe'
    });
    const mesh = new THREE.Mesh(geo, mat);
    if (Array.isArray(part.pos)) mesh.position.set(part.pos[0] || 0, part.pos[1] || 0, part.pos[2] || 0);
    if (Array.isArray(part.rot)) {
      mesh.rotation.set(
        THREE.MathUtils.degToRad(part.rot[0] || 0),
        THREE.MathUtils.degToRad(part.rot[1] || 0),
        THREE.MathUtils.degToRad(part.rot[2] || 0)
      );
    }
    if (Array.isArray(part.scale)) mesh.scale.set(part.scale[0] ?? 1, part.scale[1] ?? 1, part.scale[2] ?? 1);
    group.add(mesh);
  }

  // Normalize overall hand-held classroom size (~0.45m max dim)
  group.updateMatrixWorld(true);
  _box.setFromObject(group);
  const size = _box.getSize(_vA);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const targetSize = Number(spec.targetSize || 0.48);
  if (maxDim > targetSize * 1.4 || maxDim < targetSize * 0.45) {
    const s = targetSize / maxDim;
    group.scale.multiplyScalar(s);
    _box.setFromObject(group);
    _box.getCenter(_vB);
    group.position.sub(_vB);
  }

  const finalSize = _box.getSize(_vA);
  return {
    group,
    gripType: baseBlueprint?.gripType || (Math.max(finalSize.x, finalSize.z) > 0.36 ? 'two_handed' : 'sides'),
    gripRadius: Math.max(finalSize.x, finalSize.y, finalSize.z) * 0.5,
    dims: { L: finalSize.x, H: finalSize.y, W: finalSize.z },
    customBehavior: null
  };
}