import * as THREE from 'three';

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _box = new THREE.Box3();

function makeRadialTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(180,245,255,0.45)', outer = 'rgba(0,0,0,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, inner);
  g.addColorStop(0.4, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 10;
  ctx.shadowColor = '#7ce3c4';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(64, 64, 46, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelSprite(text, color = '#9be8d0') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 72;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(10, 22, 34, 0.86)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, 244, 60, 16);
  else ctx.rect(6, 6, 244, 60);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Tahoma, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 128, 37);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.26, 0.075, 1);
  sp.renderOrder = 40;
  return sp;
}

export class VFXManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.questMode = Boolean(options.questMode);

    this.group = new THREE.Group();
    this.group.name = 'vfx_layer';
    this.scene.add(this.group);

    this._glowTex = makeRadialTexture('rgba(255,255,255,1)', 'rgba(124,227,196,0.55)', 'rgba(0,0,0,0)');
    this._smokeTex = makeRadialTexture('rgba(235,248,255,0.75)', 'rgba(165,215,240,0.3)', 'rgba(0,0,0,0)');
    this._ringTex = makeRingTexture();

    this._particles = [];
    this._rings = [];
    this._scaleAnims = [];
    this._dissolves = [];
    this._trails = [];
    this._beams = [];
    this._highlights = new Map();
    this._measurements = new Map();
    this._explodes = new Map();
  }

  _spawnParticle(pos, vel, {
    color = 0x7ce3c4, size = 0.08, life = 0.7, gravity = 0,
    drag = 0.96, additive = true, smoke = false, grow = 0.6
  } = {}) {
    const mat = new THREE.SpriteMaterial({
      map: smoke ? this._smokeTex : this._glowTex,
      color,
      transparent: true,
      opacity: smoke ? 0.65 : 0.95,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(size);
    sp.renderOrder = 30;
    this.group.add(sp);
    this._particles.push({
      sp, vel: vel.clone(), life, maxLife: life,
      gravity, drag, startSize: size, grow, baseOpacity: mat.opacity
    });
  }

  _spawnRing(pos, { color = 0x7ce3c4, startScale = 0.08, endScale = 0.85, life = 0.65, tiltX = -Math.PI / 2 } = {}) {
    const mat = new THREE.MeshBasicMaterial({
      map: this._ringTex,
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.position.copy(pos);
    mesh.rotation.x = tiltX;
    mesh.scale.setScalar(startScale);
    mesh.renderOrder = 29;
    this.group.add(mesh);
    this._rings.push({ mesh, life, maxLife: life, startScale, endScale });
  }

  magicCast(fromPos, toPos, color = 0x7ce3c4) {
    if (!fromPos || !toPos) return;
    const p0 = fromPos.clone(), p1 = toPos.clone();
    const mid = p0.clone().lerp(p1, 0.5);
    mid.y += 0.24;
    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p1);
    const geo = new THREE.TubeGeometry(curve, 20, 0.011, 6, false);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 31;
    this.group.add(mesh);
    this._beams.push({ mesh, curve, life: 0.48, maxLife: 0.48, color });
  }

  smokeReveal(obj, { handWorldPos = null, targetWorldPos = null, color = 0x7ce3c4 } = {}) {
    const target = targetWorldPos ? targetWorldPos.clone() : obj.getWorldPosition(new THREE.Vector3());
    if (handWorldPos) this.magicCast(handWorldPos, target, color);

    const endScale = obj.scale.clone();
    obj.scale.multiplyScalar(0.04);
    this._scaleAnims.push({ obj, elapsed: 0, duration: 0.52, startScale: obj.scale.clone(), endScale });

    this._spawnRing(target.clone().add(new THREE.Vector3(0, -0.18, 0)), {
      color, startScale: 0.1, endScale: 0.95, life: 0.72
    });
    this._spawnRing(target, { color: 0x38bdf8, startScale: 0.05, endScale: 0.68, life: 0.55, tiltX: 0 });

    const puffCount = this.questMode ? 12 : 18;
    for (let i = 0; i < puffCount; i++) {
      const ang = (i / puffCount) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 0.25 + Math.random() * 0.45;
      const pos = target.clone().add(new THREE.Vector3(Math.cos(ang) * 0.08, (Math.random() - 0.5) * 0.14, Math.sin(ang) * 0.08));
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 0.22 + Math.random() * 0.35, Math.sin(ang) * spd);
      this._spawnParticle(pos, vel, {
        color: i % 2 === 0 ? 0xdbeafe : color,
        size: 0.14 + Math.random() * 0.1,
        life: 0.55 + Math.random() * 0.3,
        smoke: true, additive: false, grow: 1.5
      });
    }
    this.burstParticles(target, { count: this.questMode ? 14 : 22, color, speed: 0.95 });
  }

  dissolveIn(obj, { duration = 0.85, color = 0x7ce3c4 } = {}) {
    const endScale = obj.scale.clone();
    obj.scale.multiplyScalar(0.15);
    this._scaleAnims.push({ obj, elapsed: 0, duration: duration * 0.65, startScale: obj.scale.clone(), endScale });
    const pos = obj.getWorldPosition(new THREE.Vector3());
    this._spawnRing(pos, { color, startScale: 0.12, endScale: 0.82, life: duration });
    this.burstParticles(pos, { count: 16, color, speed: 0.65 });
  }

  dissolveOut(obj, { duration = 0.72, color = 0x38bdf8, onComplete = null } = {}) {
    if (!obj) { onComplete?.(); return; }
    const pos = obj.getWorldPosition(new THREE.Vector3());
    this._spawnRing(pos, { color, startScale: 0.65, endScale: 0.04, life: duration });
    const count = this.questMode ? 16 : 26;
    for (let i = 0; i < count; i++) {
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35));
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.55 + Math.random() * 0.7, (Math.random() - 0.5) * 0.3);
      this._spawnParticle(p, v, { color: i % 2 ? color : 0xffe066, size: 0.065, life: duration + 0.2, drag: 0.97, grow: -0.4 });
    }
    this._dissolves.push({ obj, elapsed: 0, duration, startScale: obj.scale.clone(), onComplete });
  }

  highlightObject(obj, enabled = true, { color = 0x7ce3c4 } = {}) {
    if (!obj) return;
    if (!enabled) {
      const h = this._highlights.get(obj);
      if (h) {
        this.group.remove(h.ring);
        h.ring.geometry.dispose();
        h.ring.material.dispose();
        for (const rec of h.saved) {
          if (rec.mat.emissive) rec.mat.emissive.setHex(rec.emissiveHex);
          if ('emissiveIntensity' in rec.mat) rec.mat.emissiveIntensity = rec.emissiveIntensity;
        }
        this._highlights.delete(obj);
      }
      return;
    }
    if (this._highlights.has(obj)) return;
    const saved = [];
    obj.traverse(n => {
      const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
      for (const m of mats) {
        if (m.emissive && !saved.some(s => s.mat === m)) {
          saved.push({ mat: m, emissiveHex: m.emissive.getHex(), emissiveIntensity: m.emissiveIntensity ?? 1 });
        }
      }
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.28, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 28;
    this.group.add(ring);
    this._highlights.set(obj, { ring, saved, color });
  }

  showMeasurements(obj, dims = {}, { unit = 'dm', color = '#7ce3c4' } = {}) {
    this.clearMeasurements(obj);
    if (!obj) return;
    _box.setFromObject(obj);
    const sz = _box.getSize(_vA);
    const L = Number(dims.L ?? sz.x);
    const H = Number(dims.H ?? sz.y);
    const W = Number(dims.W ?? sz.z);
    const mult = unit === 'cm' ? 100 : unit === 'dm' ? 10 : 1;

    const grp = new THREE.Group();
    const sL = makeLabelSprite(`${(L * mult).toFixed(1)} ${unit}`, color);
    sL.position.set(0, -H * 0.5 - 0.08, W * 0.5 + 0.05);
    const sH = makeLabelSprite(`${(H * mult).toFixed(1)} ${unit}`, color);
    sH.position.set(L * 0.5 + 0.16, 0, 0);
    const sW = makeLabelSprite(`${(W * mult).toFixed(1)} ${unit}`, color);
    sW.position.set(-L * 0.5 - 0.16, -H * 0.35, 0);
    grp.add(sL, sH, sW);

    const pts = [
      new THREE.Vector3(-L * 0.5, -H * 0.52, W * 0.52), new THREE.Vector3(L * 0.5, -H * 0.52, W * 0.52),
      new THREE.Vector3(L * 0.52, -H * 0.5, 0), new THREE.Vector3(L * 0.52, H * 0.5, 0),
      new THREE.Vector3(-L * 0.52, -H * 0.5, -W * 0.5), new THREE.Vector3(-L * 0.52, -H * 0.5, W * 0.5)
    ];
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x7ce3c4, transparent: true, opacity: 0.8 }));
    grp.add(line);

    this.group.add(grp);
    this._measurements.set(obj, grp);
  }

  clearMeasurements(obj) {
    const grp = this._measurements.get(obj);
    if (!grp) return;
    this.group.remove(grp);
    grp.traverse(n => {
      n.geometry?.dispose?.();
      if (n.material) { n.material.map?.dispose?.(); n.material.dispose?.(); }
    });
    this._measurements.delete(obj);
  }

  createTrail(obj, { duration = 1.2, color = 0x7ce3c4 } = {}) {
    if (!obj) return;
    this._trails.push({ obj, remaining: duration, acc: 0, color });
  }

  burstParticles(pos, { count = 16, color = 0x7ce3c4, speed = 0.8 } = {}) {
    const p = pos?.clone ? pos.clone() : new THREE.Vector3(...pos);
    this._spawnRing(p, { color, startScale: 0.05, endScale: 0.52, life: 0.45, tiltX: 0 });
    const n = this.questMode ? Math.min(count, 16) : count;
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      const s = speed * (0.45 + Math.random() * 0.8);
      const vel = new THREE.Vector3(Math.sin(ph) * Math.cos(th) * s, Math.cos(ph) * s * 0.85 + 0.18, Math.sin(ph) * Math.sin(th) * s);
      this._spawnParticle(p, vel, {
        color: i % 3 === 0 ? 0xffffff : color,
        size: 0.045 + Math.random() * 0.035,
        life: 0.45 + Math.random() * 0.3,
        gravity: 1.4, drag: 0.94, grow: -0.5
      });
    }
  }

  explodeObject(obj, amount = 0.35) {
    if (!obj) return;
    let rec = this._explodes.get(obj);
    if (!rec) {
      rec = { parts: [], current: 0, target: 0 };
      obj.traverse(ch => {
        if (ch.parent === obj && (ch.isMesh || ch.isGroup)) {
          const base = ch.position.clone();
          const dir = base.lengthSq() > 1e-4 ? base.clone().normalize() : new THREE.Vector3(0, 1, 0);
          rec.parts.push({ node: ch, base, dir });
        }
      });
      this._explodes.set(obj, rec);
    }
    rec.target = THREE.MathUtils.clamp(Number(amount), 0, 1.5);
  }

  update(dt, elapsed) {
    const safeDt = Math.min(dt, 0.05);

    for (let i = this._particles.length - 1; i >= 0; i--) {
      const p = this._particles[i];
      p.life -= safeDt;
      if (p.life <= 0) {
        this.group.remove(p.sp);
        p.sp.material.dispose();
        this._particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * safeDt;
      p.vel.multiplyScalar(Math.pow(p.drag, safeDt * 60));
      p.sp.position.addScaledVector(p.vel, safeDt);
      const u = 1 - p.life / p.maxLife;
      p.sp.material.opacity = p.baseOpacity * (1 - u * u);
      p.sp.scale.setScalar(Math.max(0.005, p.startSize * (1 + p.grow * u)));
    }

    for (let i = this._rings.length - 1; i >= 0; i--) {
      const r = this._rings[i];
      r.life -= safeDt;
      if (r.life <= 0) {
        this.group.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this._rings.splice(i, 1);
        continue;
      }
      const u = 1 - r.life / r.maxLife;
      const ease = 1 - Math.pow(1 - u, 3);
      r.mesh.scale.setScalar(THREE.MathUtils.lerp(r.startScale, r.endScale, ease));
      r.mesh.material.opacity = 0.92 * (1 - u);
      r.mesh.rotation.z += safeDt * 1.4;
    }

    for (let i = this._beams.length - 1; i >= 0; i--) {
      const b = this._beams[i];
      b.life -= safeDt;
      const u = 1 - Math.max(0, b.life / b.maxLife);
      if (Math.random() < 0.7) {
        const pt = b.curve.getPointAt(Math.min(1, u * 1.15));
        this._spawnParticle(pt, new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.15, (Math.random() - 0.5) * 0.25), {
          color: b.color, size: 0.055, life: 0.35, grow: -0.6
        });
      }
      b.mesh.material.opacity = 0.95 * (1 - u);
      if (b.life <= 0) {
        this.group.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
        this._beams.splice(i, 1);
      }
    }

    for (let i = this._scaleAnims.length - 1; i >= 0; i--) {
      const s = this._scaleAnims[i];
      s.elapsed += safeDt;
      const u = Math.min(1, s.elapsed / s.duration);
      const c1 = 1.70158, c3 = c1 + 1;
      const back = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
      s.obj.scale.lerpVectors(s.startScale, s.endScale, back);
      if (u >= 1) { s.obj.scale.copy(s.endScale); this._scaleAnims.splice(i, 1); }
    }

    for (let i = this._dissolves.length - 1; i >= 0; i--) {
      const d = this._dissolves[i];
      d.elapsed += safeDt;
      const u = Math.min(1, d.elapsed / d.duration);
      d.obj.scale.copy(d.startScale).multiplyScalar(Math.max(0.01, 1 - u * u));
      d.obj.rotation.y += safeDt * 3.5;
      if (u >= 1) {
        d.onComplete?.();
        this._dissolves.splice(i, 1);
      }
    }

    for (let i = this._trails.length - 1; i >= 0; i--) {
      const tr = this._trails[i];
      tr.remaining -= safeDt;
      tr.acc += safeDt;
      if (tr.acc >= 0.03) {
        tr.acc = 0;
        tr.obj.getWorldPosition(_vA);
        this._spawnParticle(_vA, new THREE.Vector3(0, 0.08, 0), { color: tr.color, size: 0.055, life: 0.35, grow: -0.7 });
      }
      if (tr.remaining <= 0) this._trails.splice(i, 1);
    }

    for (const [obj, h] of this._highlights) {
      obj.getWorldPosition(_vA);
      h.ring.position.set(_vA.x, Math.max(0.01, _vA.y - 0.16), _vA.z);
      const pulse = 0.92 + Math.sin(elapsed * 5.2) * 0.1;
      h.ring.scale.setScalar(pulse);
      for (const rec of h.saved) {
        rec.mat.emissive.setHex(h.color);
        if ('emissiveIntensity' in rec.mat) rec.mat.emissiveIntensity = 0.25 + Math.sin(elapsed * 5.2) * 0.15;
      }
    }

    for (const [obj, grp] of this._measurements) {
      obj.getWorldPosition(_vA);
      grp.position.copy(_vA);
    }

    for (const [, rec] of this._explodes) {
      if (Math.abs(rec.current - rec.target) < 1e-3) continue;
      rec.current = THREE.MathUtils.lerp(rec.current, rec.target, 1 - Math.exp(-safeDt * 8));
      for (const p of rec.parts) {
        p.node.position.copy(p.base).addScaledVector(p.dir, rec.current);
      }
    }
  }

  dispose() {
    for (const [obj] of Array.from(this._highlights)) this.highlightObject(obj, false);
    for (const [obj] of Array.from(this._measurements)) this.clearMeasurements(obj);
    this._glowTex.dispose();
    this._smokeTex.dispose();
    this._ringTex.dispose();
    this.scene.remove(this.group);
  }
}