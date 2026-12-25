import * as THREE from 'three';
import { VSplatLoader, SplatClipLoader } from '@viggle/splat-engine-three';

// ============================================================================
// 1. GLB / MIXAMO RETARGETING / LIP-SYNC ENGINE
// ============================================================================

export function readGlb(buffer) {
  const ab = buffer instanceof ArrayBuffer
    ? buffer
    : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const dv = new DataView(ab);
  if (new TextDecoder().decode(new Uint8Array(ab, 0, 4)) !== 'glTF') {
    throw new Error('Skeleton file is not a valid GLB');
  }
  const clen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 20, clen)));
  const boff = 20 + clen;
  const blen = dv.getUint32(boff, true);
  return { json, bin: new Uint8Array(ab, boff + 8, blen) };
}

function vsConcat(arrs) {
  const total = arrs.reduce((a, b) => a + b.byteLength, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) {
    out.set(new Uint8Array(a.buffer ?? a, a.byteOffset ?? 0, a.byteLength), o);
    o += a.byteLength;
  }
  return out;
}

function writeGlb(json, parts) {
  let jb = new TextEncoder().encode(JSON.stringify(json));
  jb = vsConcat([jb, new Uint8Array((4 - (jb.length % 4)) % 4).fill(0x20)]);
  const bodyLen = parts.reduce((a, p) => a + p.byteLength, 0);
  const bb = vsConcat([...parts, new Uint8Array((4 - (bodyLen % 4)) % 4)]);
  const out = new ArrayBuffer(12 + 8 + jb.length + 8 + bb.length);
  const dv = new DataView(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jb.length, true); dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, jb.length).set(jb);
  const bo = 20 + jb.length;
  dv.setUint32(bo, bb.length, true); dv.setUint32(bo + 4, 0x004e4942, true);
  new Uint8Array(out, bo + 8, bb.length).set(bb);
  return out;
}

function makeQuatContinuous(joints, rotArr, N) {
  for (const n of joints) {
    const a = rotArr.get(n);
    for (let f = 1; f < N; f++) {
      const i = f * 4, p = i - 4;
      if (a[i] * a[p] + a[i + 1] * a[p + 1] + a[i + 2] * a[p + 2] + a[i + 3] * a[p + 3] < 0) {
        a[i] = -a[i]; a[i + 1] = -a[i + 1]; a[i + 2] = -a[i + 2]; a[i + 3] = -a[i + 3];
      }
    }
  }
}

function bakeFrameTimes(duration, fps) {
  const M = Math.max(2, Math.ceil(duration * fps) + 1);
  return Array.from({ length: M }, (_, k) => k / fps);
}

function writeClipGlbFast(skel, rotArr, transArr, frameTimes, clipName) {
  const N = frameTimes.length;
  makeQuatContinuous(skel.joints, rotArr, N);
  const baseBufferLen = skel.json.buffers[0].byteLength;
  const json = {
    ...skel.json,
    buffers: [{ ...skel.json.buffers[0], byteLength: baseBufferLen }],
    bufferViews: skel.json.bufferViews.slice(),
    accessors: skel.json.accessors.slice(),
    animations: []
  };
  const chunks = [];
  let binLen = baseBufferLen;
  const base = skel.bin.subarray(0, baseBufferLen);
  const pad = (4 - (binLen % 4)) % 4;
  if (pad) { chunks.push(new Uint8Array(pad)); binLen += pad; }

  const addAccessor = (arr, type, count, minmax) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: bytes.byteLength });
    chunks.push(bytes); binLen += bytes.byteLength;
    const acc = { bufferView: json.bufferViews.length - 1, componentType: 5126, count, type };
    if (minmax) Object.assign(acc, minmax);
    json.accessors.push(acc); return json.accessors.length - 1;
  };
  const timeArr = new Float32Array(frameTimes);
  const timeAcc = addAccessor(timeArr, 'SCALAR', N, { min: [timeArr[0]], max: [timeArr[N - 1]] });
  const samplers = [], channels = [];
  for (const n of skel.joints) {
    const rAcc = addAccessor(rotArr.get(n), 'VEC4', N);
    const tAcc = addAccessor(transArr.get(n), 'VEC3', N);
    samplers.push({ input: timeAcc, output: rAcc, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'rotation' } });
    samplers.push({ input: timeAcc, output: tAcc, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'translation' } });
  }
  json.animations = [{ name: clipName ?? 'teacher_clip', samplers, channels }];
  json.buffers[0].byteLength = binLen;
  return writeGlb(json, [base, ...chunks]);
}

export const VSPLAT_MAP = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03',
  Neck: 'neck_01', Head: 'head'
};
for (const [side, sfx] of [['Left', '_l'], ['Right', '_r']]) {
  Object.assign(VSPLAT_MAP, {
    [`${side}Shoulder`]: `clavicle${sfx}`, [`${side}Arm`]: `upperarm${sfx}`,
    [`${side}ForeArm`]: `lowerarm${sfx}`, [`${side}Hand`]: `hand${sfx}`,
    [`${side}UpLeg`]: `thigh${sfx}`, [`${side}Leg`]: `calf${sfx}`,
    [`${side}Foot`]: `foot${sfx}`, [`${side}ToeBase`]: `ball${sfx}`
  });
  for (const [mx, mh] of [['Thumb', 'thumb'], ['Index', 'index'], ['Middle', 'middle'], ['Ring', 'ring'], ['Pinky', 'pinky']]) {
    for (let k = 1; k <= 3; k++) VSPLAT_MAP[`${side}Hand${mx}${k}`] = `${mh}_0${k}${sfx}`;
  }
}
export const VSPLAT_PREFER_CHILD = {
  Hips: 'Spine', Spine2: 'Neck', LeftHand: 'LeftHandMiddle1', RightHand: 'RightHandMiddle1'
};
const VSPLAT_ONE = new THREE.Vector3(1, 1, 1);
const vsShort = n => String(n || '').replace(/^mixamorig\d*:?/, '');
const vsPosOf = m => new THREE.Vector3().setFromMatrixPosition(m);
const vsQuatOf = m => {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s); return q;
};

const _qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
const _qconj = q => [-q[0], -q[1], -q[2], q[3]];
const _qrot = (q, v) => {
  const t = [2 * (q[1] * v[2] - q[2] * v[1]), 2 * (q[2] * v[0] - q[0] * v[2]), 2 * (q[0] * v[1] - q[1] * v[0])];
  return [v[0] + q[3] * t[0] + (q[1] * t[2] - q[2] * t[1]), v[1] + q[3] * t[1] + (q[2] * t[0] - q[0] * t[2]), v[2] + q[3] * t[2] + (q[0] * t[1] - q[1] * t[0])];
};
const _qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
const _sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const _add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const _clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const _sstep = (a, b, x) => { const t = _clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function analyzeSpeech(x, sr) {
  const M = Math.max(1, Math.round(sr / 16000)), nd = Math.floor(x.length / M), xd = new Float32Array(nd);
  for (let i = 0; i < nd; i++) { let s = 0; for (let k = 0; k < M; k++) s += x[i * M + k]; xd[i] = s / M; }
  const fs = sr / M, FPS = 60, nF = Math.max(2, Math.ceil((x.length / sr) * FPS) + 1);
  const W = Math.round(0.03 * fs), order = Math.round(fs / 1000) + 2, hw = new Float32Array(W);
  for (let i = 0; i < W; i++) hw[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (W - 1));
  const grid = []; for (let f = 220; f <= 3600; f += 20) grid.push(f);
  const cosT = grid.map(f => {
    const w = (2 * Math.PI * f) / fs, c = new Float64Array(order + 1), s = new Float64Array(order + 1);
    for (let k = 0; k <= order; k++) { c[k] = Math.cos(w * k); s[k] = Math.sin(w * k); } return [c, s];
  });
  const frame = new Float64Array(W), r = new Float64Array(order + 1), a = new Float64Array(order + 1), tmp = new Float64Array(order + 1);
  const eDb = new Float32Array(nF), hf = new Float32Array(nF), F1 = new Float32Array(nF), F2 = new Float32Array(nF);
  for (let i = 0; i < nF; i++) {
    const s0 = Math.round((i / FPS) * fs) - (W >> 1);
    let e = 0, d = 0, prev = 0;
    for (let n = 0; n < W; n++) {
      const idx = s0 + n, v = idx >= 0 && idx < nd ? xd[idx] : 0;
      e += v * v; d += (v - prev) * (v - prev); prev = v;
      frame[n] = (v - 0.97 * (idx - 1 >= 0 && idx - 1 < nd ? xd[idx - 1] : 0)) * hw[n];
    }
    const rms = Math.sqrt(e / W);
    eDb[i] = 20 * Math.log10(rms + 1e-9); hf[i] = rms > 1e-5 ? Math.sqrt(d / W) / rms : 0;
    F1[i] = 500; F2[i] = 1500; if (rms < 1e-4) continue;
    for (let k = 0; k <= order; k++) { let s = 0; for (let n = k; n < W; n++) s += frame[n] * frame[n - k]; r[k] = s; }
    if (r[0] < 1e-12) continue; r[0] = r[0] * 1.0001 + 1e-9;
    a.fill(0); a[0] = 1; let err = r[0];
    for (let m = 1; m <= order; m++) {
      let acc = r[m]; for (let k = 1; k < m; k++) acc += a[k] * r[m - k];
      const kk = -acc / err; tmp.set(a); for (let k = 1; k < m; k++) a[k] = tmp[k] + kk * tmp[m - k];
      a[m] = kk; err *= 1 - kk * kk; if (err <= 0) break;
    }
    const env = new Float64Array(grid.length);
    for (let g = 0; g < grid.length; g++) {
      let re = 0, im = 0; const [c, s] = cosT[g];
      for (let k = 0; k <= order; k++) { re += a[k] * c[k]; im -= a[k] * s[k]; }
      env[g] = -Math.log(re * re + im * im + 1e-12);
    }
    const peaks = [];
    for (let g = 1; g < grid.length - 1; g++) if (env[g] > env[g - 1] && env[g] >= env[g + 1]) peaks.push({ f: grid[g], h: env[g] });
    const p1 = peaks.find(o => o.f >= 220 && o.f <= 1000);
    if (p1 !== undefined) {
      F1[i] = p1.f; let best = null;
      for (const o of peaks) if (o.f >= p1.f + 300 && o.f <= 3200 && (!best || o.h > best.h)) best = o;
      F2[i] = best ? best.f : 1500;
    }
  }
  const sorted = Array.from(eDb).filter(v => v > -70).sort((p, q) => p - q);
  const peak = sorted.length ? sorted[Math.floor(sorted.length * 0.97)] : -20;
  const jaw = new Float32Array(nF), round = new Float32Array(nF), wide = new Float32Array(nF), lvl = new Float32Array(nF);
  for (let i = 0; i < nF; i++) {
    const rel = eDb[i] - peak, L = _sstep(-30, -5, rel);
    const fric = _sstep(0.75, 1.15, hf[i]) * _sstep(-30, -14, rel), voiced = 1 - fric, Lf = _sstep(-28, -10, rel);
    const open = _sstep(350, 750, F1[i]), notOpen = 1 - _sstep(520, 760, F1[i]);
    lvl[i] = Math.max(L * voiced, Lf * fric);
    jaw[i] = voiced * L * (0.22 + 0.78 * open) + fric * 0.15 * Lf;
    round[i] = voiced * L * (1 - _sstep(850, 1350, F2[i])) * notOpen;
    wide[i] = voiced * L * _sstep(1500, 2250, F2[i]) * notOpen + fric * 0.5 * Lf;
  }
  const close = new Float32Array(nF), R = 9;
  for (let i = 0; i < nF; i++) {
    let m = 0; for (let k = Math.max(0, i - R); k <= Math.min(nF - 1, i + R); k++) m = Math.max(m, lvl[k]);
    close[i] = _sstep(0.35, 0.65, m) * (1 - _sstep(0.08, 0.3, lvl[i]));
  }
  return { fps: FPS, n: nF, duration: x.length / sr, jaw, round, wide, close, lvl, F1, F2 };
}

export function buildTrack(raw, { smooth = 1, carryState = null } = {}) {
  const dt = 1 / raw.fps, n = raw.n;
  const one = (src, atk, rel, initY) => {
    const out = new Float32Array(n); let y = initY;
    for (let i = 0; i < n; i++) {
      const tau = (src[i] > y ? atk : rel) * smooth;
      y += (src[i] - y) * (1 - Math.exp(-dt / tau)); out[i] = y;
    }
    return { out, endY: y };
  };
  const j = one(raw.jaw, 0.03, 0.085, carryState?.jaw ?? 0);
  const r = one(raw.round, 0.045, 0.1, carryState?.round ?? 0);
  const w = one(raw.wide, 0.045, 0.1, carryState?.wide ?? 0);
  const c = one(raw.close, 0.02, 0.04, carryState?.close ?? 0);
  return { fps: raw.fps, n, duration: raw.duration, jaw: j.out, round: r.out, wide: w.out, close: c.out, endState: { jaw: j.endY, round: r.endY, wide: w.endY, close: c.endY } };
}

const BLINK_LEN = 0.16;
export function blinkSchedule(seed = 7, horizon = 120) {
  let r = seed >>> 0;
  const rnd = () => (r = (r * 1664525 + 1013904223) >>> 0) / 4294967296;
  const out = []; let t = 0.6 + rnd() * 1.4;
  while (t + BLINK_LEN < horizon - 0.05) { out.push(t); t += 2.2 + rnd() * 3.3; }
  return out;
}

export class LipSyncFace {
  constructor(skel, { track = null, gains = {}, lead = 0.05, blink = null, blinkTimeOffset = 0 } = {}) {
    this.jawSpec = skel.faceSpecs.get('FACIAL_C_Jaw') || null;
    this.ok = !!this.jawSpec;
    this.pivot = this.ok ? this.jawSpec.p0 : [0, 0, 0];
    this.jawRot = skel.faceGroups.jawRot; this.follow = skel.faceGroups.follow;
    this.upper = skel.faceGroups.upper; this.upperSkin = skel.faceGroups.upperSkin;
    this.lower = skel.faceGroups.lower; this.lowerSkin = skel.faceGroups.lowerSkin;
    this.corners = skel.faceGroups.corners; this.cheeks = skel.faceGroups.cheeks;
    this.lidUpper = skel.faceGroups.lidUpper; this.lidLower = skel.faceGroups.lidLower;
    this.blinkTimes = blink ? blinkSchedule(7, blink.horizon ?? 120) : [];
    this.blinkAmp = blink?.amount ?? 1; this.blinkTimeOffset = blinkTimeOffset;
    this.jawMax = 0.26; this.gains = { jaw: 1, lips: 1, ...gains };
    this.track = track; this.lead = lead; this.out = new Map();
    this.params = { jaw: 0, round: 0, wide: 0, close: 0 };
  }
  paramsAt(t) {
    const tr = this.track, P = this.params;
    if (!tr) { P.jaw = P.round = P.wide = P.close = 0; return P; }
    let x = (t + this.lead) * tr.fps; x = x < 0 ? 0 : x > tr.n - 1 ? tr.n - 1 : x;
    const i0 = Math.floor(x), i1 = Math.min(tr.n - 1, i0 + 1), f = x - i0;
    for (const k of ['jaw', 'round', 'wide', 'close']) P[k] = tr[k][i0] * (1 - f) + tr[k][i1] * f;
    return P;
  }
  setFrame(t) {
    const P = this.paramsAt(t), g = this.gains, out = this.out; out.clear();
    if (!this.ok) return P;
    const J = _clamp01(P.jaw) * g.jaw, p = _clamp01(P.round) * g.lips, w = _clamp01(P.wide) * g.lips, c = _clamp01(P.close);
    const th = J * this.jawMax, X = [1, 0, 0];
    const rotAbout = (s, R) => _qmul(_qconj(s.Pq), _qmul(R, _qmul(s.Pq, s.q0)));
    const loc = (s, d) => _qrot(_qconj(s.Pq), d);
    const move = (s, d) => out.set(s.name, { q: s.q0, t: _add(s.t0, loc(s, d)) });
    const R = _qaxis(X, th);
    for (const s of this.jawRot) out.set(s.name, { q: rotAbout(s, R), t: s.t0 });
    for (const { s, k } of this.follow) {
      const Rk = _qaxis(X, th * k), rel = _sub(s.p0, this.pivot), d = _sub(_qrot(Rk, rel), rel);
      out.set(s.name, { q: rotAbout(s, Rk), t: _add(s.t0, loc(s, d)) });
    }
    const upperD = s => [s.side * (-0.003 * p + 0.003 * w), 0.002 * J - 0.0015 * c, 0.007 * p - 0.0015 * w];
    for (const s of this.upper) move(s, upperD(s));
    for (const s of this.upperSkin) { const d = upperD(s); move(s, [d[0] * 0.6, d[1] * 0.6, d[2] * 0.6]); }
    const lowerD = s => [s.side * (-0.002 * p), 0.0015 * c, 0.008 * p];
    for (const s of this.lower) move(s, lowerD(s));
    for (const s of this.lowerSkin) { const d = lowerD(s); move(s, [d[0] * 0.5, d[1] * 0.5, d[2] * 0.5]); }
    for (const s of this.corners) move(s, [s.side * (-0.011 * p + 0.007 * w), -0.004 * J + 0.002 * w, 0.01 * p - 0.003 * J - 0.002 * w]);
    for (const s of this.cheeks) move(s, [s.side * (-0.004 * p + 0.004 * w), -0.004 * J + 0.002 * w, 0.003 * p]);
    const b = this.blinkAt(t + this.blinkTimeOffset) * this.blinkAmp;
    if (b > 0) { for (const s of this.lidUpper) move(s, [0, -0.007 * b, 0]); for (const s of this.lidLower) move(s, [0, 0.002 * b, 0]); }
    return P;
  }
  blinkAt(t) {
    const wrapped = t % 115;
    for (const t0 of this.blinkTimes) { if (wrapped < t0) break; const u = (wrapped - t0) / BLINK_LEN; if (u < 1) return Math.sin(Math.PI * u); }
    return 0;
  }
  pose(name) { return this.out.get(name) || null; }
}

// ============================================================================
// 2. ANATOMY-AWARE FULL-TREE SKELETON PARSER
// ============================================================================

function orthoPerp(dir, hint, fallback) {
  const b = new THREE.Vector3().crossVectors(dir, hint);
  if (b.lengthSq() < 1e-5) b.crossVectors(dir, fallback);
  return b.normalize();
}

function detectPalmNormal(W0pos, tgtByName, side, armDir, fwdVec, upVec) {
  const h = tgtByName.get(`hand_${side}`);
  const idx1 = tgtByName.get(`index_01_${side}`);
  const pnk1 = tgtByName.get(`pinky_01_${side}`);
  const mid1 = tgtByName.get(`middle_01_${side}`);
  if (h !== undefined && idx1 !== undefined && pnk1 !== undefined && mid1 !== undefined) {
    const pH = W0pos.get(h), pI = W0pos.get(idx1), pP = W0pos.get(pnk1), pM = W0pos.get(mid1);
    const handDir = pM.clone().sub(pH).normalize();
    const across = pP.clone().sub(pI).normalize();
    const n = side === 'r'
      ? new THREE.Vector3().crossVectors(handDir, across)
      : new THREE.Vector3().crossVectors(across, handDir);
    n.addScaledVector(armDir, -n.dot(armDir));
    if (n.lengthSq() > 1e-4) return n.normalize();
  }
  // Fallback: assume palms face down or forward perpendicular to armDir
  const p = upVec.clone().negate();
  p.addScaledVector(armDir, -p.dot(armDir));
  return p.lengthSq() > 1e-4 ? p.normalize() : fwdVec.clone();
}

function parseSkeletonData(skeletonBuffer) {
  const { json, bin } = readGlb(skeletonBuffer);
  const nodes = json.nodes;
  if (!json.skins?.[0]?.joints?.length) throw new Error('Skeleton GLB has no skin joints.');
  if (!nodes.some(n => n.name === 'FACIAL_C_Jaw')) throw new Error('Skeleton GLB is missing FACIAL_C_Jaw.');
  const joints = json.skins[0].joints, jointSet = new Set(joints), tgtParent = new Map();
  for (const j of joints) for (const c of nodes[j].children ?? []) if (jointSet.has(c)) tgtParent.set(c, j);
  const rootNode = joints.find(j => !tgtParent.has(j)), tgtOrder = [];
  (function walk(n) { tgtOrder.push(n); for (const c of nodes[n].children ?? []) if (jointSet.has(c)) walk(c); })(rootNode);
  const tgtByName = new Map(joints.map(j => [nodes[j].name, j]));
  const restT = new Map(joints.map(n => [n, new THREE.Vector3(...(nodes[n].translation ?? [0, 0, 0]))]));
  const restQ = new Map(joints.map(n => [n, new THREE.Quaternion(...(nodes[n].rotation ?? [0, 0, 0, 1]))]));
  const nodeLocal = n => new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation ?? [0, 0, 0])), new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new THREE.Vector3(...(n.scale ?? [1, 1, 1])));
  const W0 = new Map();
  for (const n of tgtOrder) { const p = tgtParent.get(n); W0.set(n, (p === undefined ? new THREE.Matrix4() : W0.get(p).clone()).multiply(nodeLocal(nodes[n]))); }
  const W0rot = new Map(tgtOrder.map(n => [n, vsQuatOf(W0.get(n))])), W0pos = new Map(tgtOrder.map(n => [n, vsPosOf(W0.get(n))]));

  const up = new THREE.Vector3(0, 1, 0);
  const uArmR = tgtByName.get('upperarm_r'), lArmR = tgtByName.get('lowerarm_r'), handR = tgtByName.get('hand_r');
  const uArmL = tgtByName.get('upperarm_l'), lArmL = tgtByName.get('lowerarm_l'), handL = tgtByName.get('hand_l');

  const leftVec = (uArmL !== undefined && uArmR !== undefined)
    ? W0pos.get(uArmL).clone().sub(W0pos.get(uArmR)).projectOnPlane(up).normalize()
    : new THREE.Vector3(1, 0, 0);
  const rightVec = leftVec.clone().negate();
  let fwdVec = new THREE.Vector3().crossVectors(leftVec, up).normalize();

  // Verify true anatomical forward from foot -> toe direction!
  const footL = tgtByName.get('foot_l'), ballL = tgtByName.get('ball_l');
  if (footL !== undefined && ballL !== undefined) {
    const toeFwd = W0pos.get(ballL).clone().sub(W0pos.get(footL)).projectOnPlane(up);
    if (toeFwd.lengthSq() > 1e-4 && toeFwd.dot(fwdVec) < 0) {
      fwdVec.negate();
    }
  }

  const v1R = (uArmR !== undefined && lArmR !== undefined) ? W0pos.get(lArmR).clone().sub(W0pos.get(uArmR)) : rightVec.clone().multiplyScalar(0.28);
  const v2R = (lArmR !== undefined && handR !== undefined) ? W0pos.get(handR).clone().sub(W0pos.get(lArmR)) : rightVec.clone().multiplyScalar(0.25);
  const v1L = (uArmL !== undefined && lArmL !== undefined) ? W0pos.get(lArmL).clone().sub(W0pos.get(uArmL)) : leftVec.clone().multiplyScalar(0.28);
  const v2L = (lArmL !== undefined && handL !== undefined) ? W0pos.get(handL).clone().sub(W0pos.get(lArmL)) : leftVec.clone().multiplyScalar(0.25);

  const u1_0R = v1R.clone().normalize(), u2_0R = v2R.clone().normalize();
  const u1_0L = v1L.clone().normalize(), u2_0L = v2L.clone().normalize();

  // Exact rest palm / inner-elbow side detected from hand knuckles!
  const palmR = detectPalmNormal(W0pos, tgtByName, 'r', u2_0R, fwdVec, up);
  const palmL = detectPalmNormal(W0pos, tgtByName, 'l', u2_0L, fwdVec, up);
  const b1_0R = orthoPerp(u1_0R, palmR, fwdVec);
  const b2_0R = orthoPerp(u2_0R, palmR, fwdVec);
  const b1_0L = orthoPerp(u1_0L, palmL, fwdVec);
  const b2_0L = orthoPerp(u2_0L, palmL, fwdVec);

  const legSwingAxis = orthoPerp(up.clone().negate(), fwdVec, rightVec);

  const orderIdx = new Map(tgtOrder.map((n, i) => [n, i]));
  const parentIdx = tgtOrder.map(n => { const p = tgtParent.get(n); return p === undefined ? -1 : orderIdx.get(p); });

  const fingersR = [], fingersL = [], nonIndexR = [], nonIndexL = [];
  for (const fn of ['index', 'middle', 'ring', 'pinky']) for (let k = 1; k <= 3; k++) {
    const nr = tgtByName.get(`${fn}_0${k}_r`);
    if (nr !== undefined) { fingersR.push(nr); if (fn !== 'index') nonIndexR.push(nr); }
    const nl = tgtByName.get(`${fn}_0${k}_l`);
    if (nl !== undefined) { fingersL.push(nl); if (fn !== 'index') nonIndexL.push(nl); }
  }

  const nNodes = nodes.length, par = new Array(nNodes).fill(-1);
  nodes.forEach((nd, i) => (nd.children || []).forEach(c => { par[c] = i; }));
  const wq = new Array(nNodes), wp = new Array(nNodes), done = new Array(nNodes).fill(false);
  const world = i => {
    if (done[i]) return; done[i] = true;
    const nd = nodes[i], q0 = nd.rotation || [0, 0, 0, 1], t0 = nd.translation || [0, 0, 0];
    if (par[i] < 0) { wq[i] = q0.slice(); wp[i] = t0.slice(); return; }
    world(par[i]); wq[i] = _qmul(wq[par[i]], q0); wp[i] = _add(wp[par[i]], _qrot(wq[par[i]], t0));
  };
  for (let i = 0; i < nNodes; i++) world(i);
  const byName = new Map(); nodes.forEach((nd, i) => { if (nd.name) byName.set(nd.name, i); });
  const faceSpecs = new Map();
  const spec = name => {
    if (faceSpecs.has(name)) return faceSpecs.get(name);
    const i = byName.get(name); if (i === undefined) return null;
    const s = { name, q0: nodes[i].rotation || [0, 0, 0, 1], t0: nodes[i].translation || [0, 0, 0], Pq: par[i] >= 0 ? wq[par[i]] : [0, 0, 0, 1], p0: wp[i], side: name.startsWith('FACIAL_L_') ? 1 : name.startsWith('FACIAL_R_') ? -1 : 0 };
    faceSpecs.set(name, s); return s;
  };
  const G = names => names.map(spec).filter(Boolean), LR = base => [`FACIAL_L_${base}`, `FACIAL_R_${base}`];
  spec('FACIAL_C_Jaw');
  const lidNames = nodes.map(nd => nd.name || '').filter(x => /^FACIAL_[LR]_Eyelid(Upper|Lower)/.test(x) && jointSet.has(byName.get(x)));
  const faceGroups = {
    jawRot: G(['FACIAL_C_Jaw', 'FACIAL_C_LowerLipRotation']),
    follow: [...LR('12IPV_UnderChin3').map(s => [s, 1]), ...LR('12IPV_UnderChin5').map(s => [s, 1]), ...LR('12IPV_UnderChin6').map(s => [s, 1]), ...LR('JawBulge').map(s => [s, 0.6]), ...LR('Masseter').map(s => [s, 0.4])].map(([s, k]) => ({ s: spec(s), k })).filter(o => o.s),
    upper: G(['FACIAL_C_LipUpper', ...LR('LipUpper'), ...LR('LipUpperOuter')]),
    upperSkin: G(['FACIAL_C_12IPV_LipUpperSkin1', 'FACIAL_C_12IPV_LipUpperSkin2', ...LR('12IPV_LipUpperSkin')]),
    lower: G(['FACIAL_C_MouthLower']),
    lowerSkin: G(['FACIAL_C_12IPV_LipLowerSkin1', ...LR('12IPV_LipLowerSkin'), ...LR('12IPV_LipLowerOuterSkin1')]),
    corners: G(LR('LipCorner')), cheeks: G([...LR('CheekLower'), ...LR('NasolabialBulge')]),
    lidUpper: G(lidNames.filter(x => /Upper/.test(x))), lidLower: G(lidNames.filter(x => /Lower/.test(x)))
  };
  const faceNodeList = joints.filter(n => faceSpecs.has(nodes[n].name) || lidNames.includes(nodes[n].name));
  return {
    json, bin, nodes, joints, tgtParent, rootNode, tgtOrder, orderIdx, parentIdx, tgtByName,
    restT, restQ, W0, W0rot, W0pos,
    basis: { up, left: leftVec, right: rightVec, fwd: fwdVec, legSwingAxis },
    armRest: { v1R, v2R, L1R: v1R.length(), L2R: v2R.length(), u1_0R, b1_0R, u2_0R, b2_0R, palmR, v1L, v2L, L1L: v1L.length(), L2L: v2L.length(), u1_0L, b1_0L, u2_0L, b2_0L, palmL },
    fingersR, fingersL, nonIndexR, nonIndexL, faceSpecs, faceGroups, faceNodeList
  };
}

export function retargetFbxToGlb(FBXLoaderCls, skeletonBuffer, fbxBuffer) {
  const skel = parseSkeletonData(skeletonBuffer);
  const fbx = new FBXLoaderCls().parse(fbxBuffer, ''); fbx.updateMatrixWorld(true);
  const clip = fbx.animations[0]; if (!clip) throw new Error('FBX contains no animation clip');
  const srcBones = []; fbx.traverse(o => { if (o.isBone) srcBones.push(o); });
  const srcIdx = new Map(srcBones.map((b, i) => [vsShort(b.name), i]));
  const hipsI = srcIdx.get('Hips'); if (hipsI === undefined) throw new Error('No mixamorig:Hips bone in FBX');
  const srcBase = srcBones[hipsI].parent ? srcBones[hipsI].parent.matrixWorld.clone() : new THREE.Matrix4();
  const srcRest = srcBones.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() }));
  const interps = new Map(); let times = null, fallbackTimes = null;
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'); if (dot < 0) continue;
    const i = srcIdx.get(vsShort(tr.name.slice(0, dot))), prop = tr.name.slice(dot + 1);
    if (i === undefined || (prop !== 'position' && prop !== 'quaternion')) continue;
    interps.set(`${i}.${prop}`, tr.createInterpolant());
    if (i === hipsI && prop === 'position') times = Array.from(tr.times);
    if (!fallbackTimes || tr.times.length > fallbackTimes.length) fallbackTimes = Array.from(tr.times);
  }
  times = times || fallbackTimes;
  const fbxT0 = times[0], fbxDuration = times[times.length - 1] - fbxT0;
  const srcLocals = t => srcBones.map((_, i) => {
    let p = srcRest[i].p, q = srcRest[i].q;
    const pI = interps.get(`${i}.position`), qI = interps.get(`${i}.quaternion`);
    if (pI) { const v = pI.evaluate(t); p = new THREE.Vector3(v[0], v[1], v[2]); }
    if (qI) { const v = qI.evaluate(t); q = new THREE.Quaternion(v[0], v[1], v[2], v[3]); }
    return { p, q };
  });
  const srcWorlds = locals => {
    const W = new Array(srcBones.length);
    for (let i = 0; i < srcBones.length; i++) {
      const pIdx = srcBones[i].parent?.isBone ? srcBones.indexOf(srcBones[i].parent) : -1;
      W[i] = (pIdx >= 0 ? W[pIdx] : srcBase).clone().multiply(new THREE.Matrix4().compose(locals[i].p, locals[i].q, VSPLAT_ONE));
    }
    return W;
  };
  const srcRestW = srcWorlds(srcRest), srcRestPos = i => vsPosOf(srcRestW[i]);
  const tgtRestPos = n => skel.W0pos.get(n).clone();
  const tPos = name => tgtRestPos(skel.tgtByName.get(name)), sPos = name => srcRestPos(srcIdx.get(name));
  const anatomyBasis = (upV, latV) => {
    const u = upV.clone().normalize(), l = latV.clone().sub(u.clone().multiplyScalar(latV.dot(u))).normalize();
    return new THREE.Matrix4().makeBasis(l, u, new THREE.Vector3().crossVectors(l, u).normalize());
  };
  const qB = vsQuatOf(new THREE.Matrix4().multiplyMatrices(
    anatomyBasis(tPos('head').sub(tPos('pelvis')), tPos('upperarm_l').sub(tPos('upperarm_r'))),
    anatomyBasis(sPos('Head').sub(sPos('Hips')), sPos('LeftArm').sub(sPos('RightArm'))).clone().transpose()
  ));
  const qBinv = qB.clone().invert();
  const scale = tPos('pelvis').distanceTo(tPos('foot_l')) / sPos('Hips').distanceTo(sPos('LeftFoot'));
  const pairs = [];
  for (const [sName, tName] of Object.entries(VSPLAT_MAP)) {
    const s = srcIdx.get(sName), t = skel.tgtByName.get(tName);
    if (s !== undefined && t !== undefined) pairs.push({ s, t, sName });
  }
  const srcOfTgt = new Map(pairs.map(p => [p.t, p.s]));
  const isDescendant = (m, n) => { for (let p = skel.tgtParent.get(m); p !== undefined; p = skel.tgtParent.get(p)) if (p === n) return true; return false; };
  const childInfo = new Map();
  for (const { s, t, sName } of pairs) {
    const cands = srcBones[s].children.filter(c => c.isBone && VSPLAT_MAP[vsShort(c.name)] !== undefined && skel.tgtByName.has(VSPLAT_MAP[vsShort(c.name)]) && isDescendant(skel.tgtByName.get(VSPLAT_MAP[vsShort(c.name)]), t)).map(c => srcBones.indexOf(c));
    if (!cands.length) continue;
    const ci = cands.find(i => vsShort(srcBones[i].name) === VSPLAT_PREFER_CHILD[sName]) ?? cands[0];
    childInfo.set(t, { sChild: ci, u0: srcRestPos(ci).sub(srcRestPos(s)).normalize().applyQuaternion(qB), t0: tgtRestPos(skel.tgtByName.get(VSPLAT_MAP[vsShort(srcBones[ci].name)])).sub(tgtRestPos(t)).normalize() });
  }
  return { times, fbxT0, fbxDuration, hipsI, srcLocals, srcWorlds, srcRestW, qB, qBinv, scale, srcOfTgt, childInfo };
}

// ============================================================================
// 3. NON-FLIPPING TWIST-FREE ARM KINEMATICS, 2-BONE IK, & COMPOSITOR
// ============================================================================

const SPRING_W = { crouch: 6,
  rLift: 5.5, rFwd: 5.5, rOut: 5.0, rBend: 4.8, wrR: 4.0,
  lLift: 5.0, lFwd: 5.0, lOut: 4.8, lBend: 4.4, wrL: 3.6,
  step: 7.5, nod: 8.5, tilt: 3.6, headYaw: 5.2,
  ikR: 8.5, ikL: 8.5, sway: 2.8
};

function spring(st, key, target, dt) {
  if (st.x[key] === undefined) { st.x[key] = target; st.v[key] = 0; }
  const w = SPRING_W[key], e = Math.exp(-w * dt), d = st.x[key] - target, tmp = (st.v[key] + w * d) * dt;
  st.v[key] = (st.v[key] - w * tmp) * e;
  return (st.x[key] = target + (d + tmp) * e);
}

const drift = (t, s) => Math.sin(t * 0.65 + s) * 0.55 + Math.sin(t * 1.19 + s * 2.1) * 0.3 + Math.sin(t * 1.97 + s * 3.7) * 0.15;
const copyState = m => ({ t: m.t, x: { ...m.x }, v: { ...m.v }, q: m.q });

function basisRotationBetween(u0, b0, u1, b1) {
  const n0 = new THREE.Vector3().crossVectors(u0, b0).normalize();
  const n1 = new THREE.Vector3().crossVectors(u1, b1).normalize();
  const m0 = new THREE.Matrix4().makeBasis(u0, b0, n0);
  const m1 = new THREE.Matrix4().makeBasis(u1, b1, n1);
  return vsQuatOf(m1.multiply(m0.transpose()));
}

function reachableTarget(sh, target, outward, fwd) {
  const v = target.clone().sub(sh), len = v.length();
  if (len < 1e-4) return target;
  v.divideScalar(len);
  const f = Math.max(0.5, v.dot(fwd)), o = THREE.MathUtils.clamp(v.dot(outward), -0.2, 0.75), u = THREE.MathUtils.clamp(v.y, -0.7, 0.6);
  return sh.clone().add(new THREE.Vector3(0, u, 0).addScaledVector(outward, o).addScaledVector(fwd, f).normalize().multiplyScalar(len));
}

function solve2BoneArmIK(shoulderPos, targetLocal, u1_0, b1_0, u2_0, b2_0, L1, L2, poleHint, rightVec) {
  const D = targetLocal.clone().sub(shoulderPos);
  const rawDist = D.length();
  const dir = rawDist > 1e-4 ? D.divideScalar(rawDist) : new THREE.Vector3(0, 0, 1);
  const d = THREE.MathUtils.clamp(rawDist, Math.abs(L1 - L2) + 0.05, (L1 + L2) * 0.93);

  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  const polePerp = poleHint.clone().addScaledVector(dir, -poleHint.dot(dir));
  if (polePerp.lengthSq() < 1e-5) polePerp.set(0, -1, 0);
  polePerp.normalize();

  const elbowPos = shoulderPos.clone().addScaledVector(dir, L1 * cosA).addScaledVector(polePerp, L1 * sinA);
  const wristPos = shoulderPos.clone().addScaledVector(dir, d);

  const u1 = elbowPos.clone().sub(shoulderPos).normalize();
  const u2 = wristPos.clone().sub(elbowPos).normalize();

  let b1 = new THREE.Vector3().crossVectors(u1, u2);
  if (b1.lengthSq() < 1e-4) b1 = orthoPerp(u1, polePerp.clone().negate(), rightVec);
  else b1.normalize();

  const qUpper = basisRotationBetween(u1_0, b1_0, u1, b1);
  const qLower = basisRotationBetween(u2_0, b2_0, u2, b1);
  return { qUpper, qLower, u2, wristPos };
}

// Whole-body pass: planted-foot leg IK, knee/waist bending for reaching, arm IK. No foot sliding.
function poseBody(skel, Dt, st, sdt, o) {
  const { up, right, fwd } = skel.basis, ix = n => skel.orderIdx.get(skel.tgtByName.get(n)), V = i => skel.W0pos.get(skel.tgtOrder[i]);
  const iP = ix('pelvis'), iS = ix('spine_01'), side = up.clone().cross(fwd).normalize();
  const off = new THREE.Vector3(o.dx, o.dy, 0);
  const fk = i => { const p = skel.parentIdx[i]; if (i === iP) return V(i).clone().add(off); if (p < 0) return V(i).clone(); return fk(p).add(V(i).clone().sub(V(p)).applyQuaternion(Dt[p])); };
  const under = (i, a) => { for (; i >= 0; i = skel.parentIdx[i]) if (i === a) return true; return false; };
  const setRot = (i, q) => { const turn = q.clone().multiply(Dt[i].clone().invert()); skel.subtree ??= new Map(); let s = skel.subtree.get(i); if (!s) skel.subtree.set(i, s = skel.tgtOrder.map((_, k) => k).filter(k => under(k, i))); for (const k of s) Dt[k].premultiply(turn); };
  const arms = [['r', o.ikR, 'ikR', right], ['l', o.ikL, 'ikL', right.clone().negate()]];

  // 1. Smart reach: low or far targets bend the knees and waist, not just the arm.
  let need = 0;
  for (const [s, target] of arms) if (target) {
    const sh = fk(ix('upperarm_' + s)), len = skel.armRest['L1' + s.toUpperCase()] + skel.armRest['L2' + s.toUpperCase()];
    need = Math.max(need, sh.y - target.y - len * 0.65, target.clone().sub(sh).dot(fwd) - len * 0.9);
  }
  const bend = spring(st, 'crouch', THREE.MathUtils.clamp(need, 0, 0.35), sdt);
  off.y -= bend * 0.6;
  const w = o.walk, gait = st.x.wd || 0, amp = w ? THREE.MathUtils.clamp(Math.min(gait, w.len - gait) / 0.3, 0, 1) : 0;
  for (const name of ['spine_01', 'spine_02', 'spine_03']) { // lean is shared along the back, not one hinge
    const i = ix(name); if (i === undefined) continue;
    setRot(i, new THREE.Quaternion().setFromAxisAngle(side, (bend * 0.7 + amp * 0.05) / 3)
      .multiply(new THREE.Quaternion().setFromAxisAngle(up, amp * 0.025 * Math.cos(gait / (w?.cycle || 1) * Math.PI * 2))).multiply(Dt[i]));
  }

  // 2. Legs: during stance a foot moves back exactly as fast as the body moves forward.
  const legs = [];
  for (const [s, shift] of [['l', 0], ['r', 0.5]]) {
    const a = ix('thigh_' + s), b = ix('calf_' + s), c = ix('foot_' + s);
    if (a === undefined || b === undefined || c === undefined) continue;
    const goal = V(c).clone(), L1 = V(b).distanceTo(V(a)), L2 = V(c).distanceTo(V(b));
    let pitch = 0;
    if (amp === 0 && st.x.yaw !== undefined) { // planted feet stay put in the world while the body turns
      goal.applyAxisAngle(up, st.x['f' + s] - st.x.yaw);
      const p = st.x['p' + s]; if (p < 1) goal.addScaledVector(up, Math.sin(Math.PI * p) * 0.08);
    }
    if (amp > 0) {
      const C = (L1 + L2) * 1.3, p = (gait / C + shift) % 1;
      w.cycle = C;
      if (p < 0.6) { goal.addScaledVector(fwd, (0.3 - p) * C * amp); pitch = p > 0.45 ? (p - 0.45) * 2.2 : 0; }
      else { const u = (p - 0.6) / 0.4; goal.addScaledVector(fwd, (-0.3 + 0.6 * u * u * (3 - 2 * u)) * C * amp).addScaledVector(up, Math.sin(Math.PI * u) * 0.11 * amp); pitch = 0.33 * (1 - u) - 0.15 * Math.sin(Math.PI * u); }
    }
    legs.push({ a, b, c, goal, L1, L2, pitch: pitch * amp });
  }
  for (const g of legs) { // lower the hips just enough for both feet to reach
    const d = g.goal.clone().sub(fk(g.a)), h = Math.hypot(d.x, d.z), max = (g.L1 + g.L2) * 0.992;
    const lowest = -Math.sqrt(Math.max(0, max * max - h * h));
    if (d.y < lowest) off.y -= lowest - d.y;
  }
  for (const g of legs) {
    const H = fk(g.a), D = g.goal.clone().sub(H), d = THREE.MathUtils.clamp(D.length(), Math.abs(g.L1 - g.L2) + 0.03, (g.L1 + g.L2) * 0.995), dir = D.normalize();
    const cos = THREE.MathUtils.clamp((g.L1 * g.L1 + d * d - g.L2 * g.L2) / (2 * g.L1 * d), -1, 1);
    const pole = fwd.clone().addScaledVector(dir, -fwd.dot(dir)).normalize();
    const u1 = dir.clone().multiplyScalar(cos).addScaledVector(pole, Math.sqrt(1 - cos * cos));
    const u2 = H.clone().addScaledVector(dir, d).sub(H.clone().addScaledVector(u1, g.L1)).normalize();
    const r1 = V(g.b).clone().sub(V(g.a)).normalize(), r2 = V(g.c).clone().sub(V(g.b)).normalize();
    const hinge = v => side.clone().addScaledVector(v, -side.dot(v)).normalize();
    setRot(g.a, basisRotationBetween(r1, hinge(r1), u1, hinge(u1)));
    setRot(g.b, basisRotationBetween(r2, hinge(r2), u2, hinge(u2)));
    setRot(g.c, new THREE.Quaternion().setFromAxisAngle(side, g.pitch));
  }

  // 3. Arm IK from the real (bent, leaning) shoulder position.
  for (const [s, target, key, out] of arms) {
    const k = spring(st, key, target ? 1 : 0, sdt), U = ix('upperarm_' + s), L = ix('lowerarm_' + s), Hn = ix('hand_' + s);
    if (target) st.x['t' + s] = target.toArray();
    const goal = target || (st.x['t' + s] && new THREE.Vector3(...st.x['t' + s]));
    if (k <= 0.02 || !goal || U === undefined || L === undefined) continue;
    const S = s.toUpperCase(), a = skel.armRest, sh = fk(U);
    const pole = up.clone().multiplyScalar(-0.82).addScaledVector(fwd, -0.52).addScaledVector(out, 0.28).normalize();
    const ik = solve2BoneArmIK(sh, reachableTarget(sh, goal, out, fwd), a['u1_0' + S], a['b1_0' + S], a['u2_0' + S], a['b2_0' + S], a['L1' + S], a['L2' + S], pole, right);
    setRot(U, Dt[U].clone().slerp(ik.qUpper, k));
    setRot(L, Dt[L].clone().slerp(ik.qLower, k));
    if (Hn !== undefined) setRot(Hn, Dt[Hn].clone().slerp(ik.qLower, k * 0.85));
  }
  for (const [s] of arms) { // elbows are never locked straight, whatever the source animation does
    const U = ix('upperarm_' + s), L = ix('lowerarm_' + s), H = ix('hand_' + s);
    if (U === undefined || L === undefined || H === undefined) { if (!skel.warned) { skel.warned = true; console.warn('Arm bones not found. Skeleton joints:', skel.tgtOrder.map(n => skel.nodes[n].name)); } continue; }
    const u1 = fk(L).sub(fk(U)).normalize(), u2 = fk(H).sub(fk(L)).normalize(), ang = u1.angleTo(u2);
    const axis = u2.clone().cross(fwd.clone().addScaledVector(up, 0.4)).normalize();
    if (ang < 0.45) setRot(L, new THREE.Quaternion().setFromAxisAngle(axis, 0.45 - ang).multiply(Dt[L]));
  }
  return { dx: off.x, dy: off.y, fk, isLeg: i => legs.some(g => under(i, g.a)) };
}

export function* buildCombinedClip(skel, {
  draw = null, turn = null,
  walk = null,
  from = null,
  fbxCtx = null, fbxTimeOffset = 0, fbxRate = 1, face = null, duration = 2.6, fps = 24,
  clipName = 'teacher_clip', isSpeaking = false, walkSpeedNorm = 0, turnRate = 0,
  gesture = 'relax', prevEndD = null,
  ikTargetR = null, ikTargetL = null, headLookLocal = null
} = {}) {
  const frameTimes = bakeFrameTimes(Math.max(0.25, duration), fps);
  const N = frameTimes.length, J = skel.tgtOrder.length;
  const rotArr = new Map(), transArr = new Map();
  for (const n of skel.joints) { rotArr.set(n, new Float32Array(N * 4)); transArr.set(n, new Float32Array(N * 3)); }

  const { up, left, right, fwd, legSwingAxis } = skel.basis;
  const down = up.clone().negate();
  const clavR = skel.tgtByName.get('clavicle_r'), clavL = skel.tgtByName.get('clavicle_l');
  const uArmR = skel.tgtByName.get('upperarm_r'), lArmR = skel.tgtByName.get('lowerarm_r');
  const uArmL = skel.tgtByName.get('upperarm_l'), lArmL = skel.tgtByName.get('lowerarm_l');
  const thighL = skel.tgtByName.get('thigh_l'), calfL = skel.tgtByName.get('calf_l');
  const thighR = skel.tgtByName.get('thigh_r'), calfR = skel.tgtByName.get('calf_r');
  const spine1 = skel.tgtByName.get('spine_01'), spine2 = skel.tgtByName.get('spine_02'), spine3 = skel.tgtByName.get('spine_03');
  const neck1 = skel.tgtByName.get('neck_01'), headN = skel.tgtByName.get('head'), pelvisN = skel.tgtByName.get('pelvis');
  const handR = skel.tgtByName.get('hand_r'), handL = skel.tgtByName.get('hand_l');

  const idxClavR = skel.orderIdx.get(clavR), idxUArmR = skel.orderIdx.get(uArmR), idxLArmR = skel.orderIdx.get(lArmR), idxHandR = skel.orderIdx.get(handR);
  const idxClavL = skel.orderIdx.get(clavL), idxUArmL = skel.orderIdx.get(uArmL), idxLArmL = skel.orderIdx.get(lArmL), idxHandL = skel.orderIdx.get(handL);
  const idxSpine3 = skel.orderIdx.get(spine3);

  const st = from ? copyState(from) : { t: 0, x: {}, v: {} };
  const t0m = st.t, states = [];
  const handPosR = [], handPosL = [];
  const Dt = Array.from({ length: J }, () => new THREE.Quaternion());
  const localDelta = Array.from({ length: J }, () => new THREE.Quaternion());
  const W0rotArr = skel.tgtOrder.map(n => skel.W0rot.get(n));
  const restTArr = skel.tgtOrder.map(n => skel.restT.get(n));
  const _qTmp = new THREE.Quaternion(), _qTmp2 = new THREE.Quaternion();
  const _u1R = new THREE.Vector3(), _u1L = new THREE.Vector3();
  const _endD = Array.from({ length: J }, () => new THREE.Quaternion());
  const setLocalDelta = (node, q) => { if (node !== undefined) { const i = skel.orderIdx.get(node); if (i !== undefined) localDelta[i].copy(q); } };

  // Compute safe head look angles relative to skeleton's fwd/left/up basis
  let lookYaw = 0, lookPitch = 0;
  if (headLookLocal && headN !== undefined) {
    const hPos = skel.W0pos.get(headN);
    const dv = headLookLocal.clone().sub(hPos);
    const fwdComp = dv.dot(fwd);
    if (fwdComp > 0.15) {
      const leftComp = dv.dot(left);
      const horiz = Math.hypot(leftComp, fwdComp) || 1;
      lookYaw = THREE.MathUtils.clamp(Math.atan2(leftComp, fwdComp), -0.42, 0.42);
      lookPitch = THREE.MathUtils.clamp(Math.atan2(dv.dot(up), horiz), -0.25, 0.25);
    }
  }

  const blendDuration = prevEndD ? Math.min(0.4, duration * 0.5) : 0;
  // Elbow pole vectors stay BEHIND & BELOW shoulder -> NEVER flips 180 deg!
  const poleR = new THREE.Vector3().copy(down).multiplyScalar(0.82).addScaledVector(fwd, -0.52).addScaledVector(right, 0.28).normalize();
  const poleL = new THREE.Vector3().copy(down).multiplyScalar(0.82).addScaledVector(fwd, -0.52).addScaledVector(left, 0.28).normalize();

  for (let f = 0; f < N; f++) {
    const t = frameTimes[f], gt = t0m + t, sdt = f ? t - frameTimes[f - 1] : 0;
    let speechEnergy = 0;
    if (face) speechEnergy = Math.min(1, face.setFrame(t).jaw * 1.5);
    for (let i = 0; i < J; i++) localDelta[i].identity();
    let pelvisDY = 0, pelvisDX = 0;
    if (walk) { // root motion lives in the animation state, so feet and body stay in step
      if (st.x.wid !== walk.id) Object.assign(st.x, { wid: walk.id, wd: 0, wv: 0, wt: 0 });
      st.x.wt += sdt;
      const goal = st.x.wt < walk.delay ? 0 : Math.min(walk.speed, 0.12 + (walk.len - st.x.wd) * 1.8);
      st.x.wv += (goal - st.x.wv) * (1 - Math.exp(-sdt * 4));
      st.x.wd = Math.min(walk.len, st.x.wd + st.x.wv * sdt);
    } else st.x.wd = st.x.wv = 0;
    walkSpeedNorm = walk ? st.x.wv / walk.speed : 0;
    if (turn) {
      const x = st.x, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
      if (x.yid !== turn.id) Object.assign(x, { yid: turn.id, yaw: turn.from, fl: turn.from, fr: turn.from, step: x.step, pl: 1, pr: 1 });
      x.yaw += THREE.MathUtils.clamp(wrap(turn.goal - x.yaw) * 2.5, -1.6, 1.6) * sdt;
      const el = Math.abs(wrap(x.yaw - x.fl)), er = Math.abs(wrap(x.yaw - x.fr));
      if (!walk && x.pl >= 1 && x.pr >= 1 && Math.max(el, er) > 0.25) { const k = el > er ? 'l' : 'r'; x['p' + k] = 0; x['s' + k] = x['f' + k]; }
      for (const k of ['l', 'r']) {
        if (walk) x['f' + k] = x.yaw;
        else if (x['p' + k] < 1) { const p = x['p' + k] = Math.min(1, x['p' + k] + sdt / 0.28); x['f' + k] = x['s' + k] + wrap(x.yaw - x['s' + k]) * p * p * (3 - 2 * p); }
      }
    }

    if (fbxCtx) {
      const tAbs = t * fbxRate + fbxTimeOffset;
      const tEval = fbxCtx.fbxDuration > 1e-6 ? fbxCtx.fbxT0 + (tAbs % fbxCtx.fbxDuration) : fbxCtx.fbxT0;
      const Ws = fbxCtx.srcWorlds(fbxCtx.srcLocals(tEval));
      for (let i = 0; i < J; i++) {
        const n = skel.tgtOrder[i], p = skel.parentIdx[i];
        if (p < 0) { Dt[i].identity(); continue; }
        if (!fbxCtx.srcOfTgt.has(n)) { Dt[i].copy(Dt[p]); continue; }
        const si = fbxCtx.srcOfTgt.get(n);
        const Ds = vsQuatOf(Ws[si]).multiply(vsQuatOf(fbxCtx.srcRestW[si]).invert());
        const Dfull = fbxCtx.qB.clone().multiply(Ds).multiply(fbxCtx.qBinv);
        const ci = fbxCtx.childInfo.get(n);
        if (!ci) { Dt[i].copy(Dfull); continue; }
        const uF = vsPosOf(Ws[ci.sChild]).sub(vsPosOf(Ws[si])).normalize().applyQuaternion(fbxCtx.qB);
        const theta = 2 * Math.atan2(new THREE.Vector3(Dfull.x, Dfull.y, Dfull.z).dot(ci.u0), Dfull.w);
        Dt[i].copy(new THREE.Quaternion().setFromUnitVectors(ci.t0, uF).multiply(new THREE.Quaternion().setFromAxisAngle(ci.t0, theta)));
      }
      pelvisDY = vsPosOf(Ws[fbxCtx.hipsI]).sub(vsPosOf(fbxCtx.srcRestW[fbxCtx.hipsI])).applyQuaternion(fbxCtx.qB).multiplyScalar(fbxCtx.scale).y;
    } else if (gesture !== 'rest') {
      const stepActive = spring(st, 'step', Math.max(walkSpeedNorm, Math.min(0.45, Math.abs(turnRate) * 0.45)), sdt);
      const stepPhase = walk ? st.x.wd / (walk.cycle || 1.15) * Math.PI * 2 : gt * 4.2;

      const breath = Math.sin(gt * 1.55) * 0.014;
      const weightShift = spring(st, 'sway', drift(gt * 0.45, 1.2) * (isSpeaking ? 0.028 : 0.02), sdt);
      const sway = weightShift + Math.sin(stepPhase) * 0.02 * stepActive;
      pelvisDX = sway * 0.4;
      pelvisDY = (stepActive > 0.05 ? Math.abs(Math.sin(stepPhase)) * 0.016 * stepActive : 0) - Math.abs(weightShift) * 0.025;

      if (stepActive > 0.05) {
        const legSwing = Math.sin(stepPhase) * (walkSpeedNorm > 0.15 ? 0.34 : 0.1) * stepActive;
        const kneeLiftL = Math.max(0, Math.sin(stepPhase)) * (walkSpeedNorm > 0.15 ? 0.42 : 0.2) * stepActive;
        const kneeLiftR = Math.max(0, -Math.sin(stepPhase)) * (walkSpeedNorm > 0.15 ? 0.42 : 0.2) * stepActive;
        setLocalDelta(thighL, _qTmp.setFromAxisAngle(legSwingAxis, legSwing + kneeLiftL * 0.32));
        setLocalDelta(calfL, _qTmp.setFromAxisAngle(legSwingAxis, -kneeLiftL));
        setLocalDelta(thighR, _qTmp.setFromAxisAngle(legSwingAxis, -legSwing + kneeLiftR * 0.32));
        setLocalDelta(calfR, _qTmp.setFromAxisAngle(legSwingAxis, -kneeLiftR));
      } else {
        const relaxKneeL = Math.max(0, -weightShift) * 0.45 + 0.025;
        const relaxKneeR = Math.max(0, weightShift) * 0.45 + 0.025;
        setLocalDelta(thighL, _qTmp.setFromAxisAngle(legSwingAxis, relaxKneeL * 0.45));
        setLocalDelta(calfL, _qTmp.setFromAxisAngle(legSwingAxis, -relaxKneeL));
        setLocalDelta(thighR, _qTmp.setFromAxisAngle(legSwingAxis, relaxKneeR * 0.45));
        setLocalDelta(calfR, _qTmp.setFromAxisAngle(legSwingAxis, -relaxKneeR));
      }

      const leanFwd = ikTargetR || ikTargetL ? 0.032 : (isSpeaking ? 0.018 : 0.008);
      setLocalDelta(spine1, _qTmp.setFromAxisAngle(fwd, -sway * 0.3));
      setLocalDelta(spine2, _qTmp.setFromAxisAngle(legSwingAxis, -breath - leanFwd));
      setLocalDelta(spine3, _qTmp.setFromAxisAngle(legSwingAxis, -breath * 0.5));

      for (let i = 0; i < J; i++) {
        const p = skel.parentIdx[i];
        Dt[i].copy(p < 0 ? localDelta[i].identity() : _qTmp.copy(Dt[p]).multiply(localDelta[i]));
      }

      // Natural relaxed arms (no extreme sweeps, non-flipping pole vector!)
      const walkArm = -Math.cos(stepPhase) * 0.22 * (walkSpeedNorm > 0.15 ? stepActive : 0);
      const pointing = gesture === 'point' || gesture === 'board';
      const talk = gesture === 'explain', comp = gesture === 'compare', grab = gesture === 'grab';
      const n1 = drift(gt * 1.05, 0.4), n2 = drift(gt * 0.9, 2.9), n3 = drift(gt * 1.35, 5.3);
      const lead = THREE.MathUtils.smoothstep(drift(gt * 0.4, 1.7), -0.35, 0.35);
      const phrase = THREE.MathUtils.smoothstep(drift(gt * 1.1, 4.1), -0.4, 0.5);
      const kR = talk ? (0.25 + 0.75 * (1 - lead)) * (0.45 + 0.55 * phrase) : 1;
      const kL = talk ? (0.2 + 0.8 * lead) * (0.45 + 0.55 * phrase) : 1;
      const beat = speechEnergy * 0.14;

      const rLift = spring(st, 'rLift', pointing ? 0.46 : talk ? 0.08 + kR * (0.3 + n1 * 0.14 + beat * 0.7) : comp ? 0.24 : 0.02 + n1 * 0.01, sdt);
      const rFwd = spring(st, 'rFwd', pointing ? 0.65 : talk ? 0.16 + kR * (0.42 + n2 * 0.18) : comp ? 0.42 : 0.07, sdt) - walkArm;
      const rOut = spring(st, 'rOut', pointing ? 0.14 : talk ? 0.18 + kR * 0.05 : comp ? 0.22 : 0.14, sdt);

      const lLift = spring(st, 'lLift', comp ? 0.24 : talk ? 0.07 + kL * (0.27 + n2 * 0.14 + beat * 0.6) : 0.02 + n2 * 0.01, sdt);
      const lFwd = spring(st, 'lFwd', comp ? 0.42 : talk ? 0.15 + kL * (0.38 + n3 * 0.18) : 0.07, sdt) + walkArm;
      const lOut = spring(st, 'lOut', comp ? 0.22 : talk ? 0.18 + kL * 0.05 : 0.14, sdt);

      const rBend = spring(st, 'rBend', pointing ? 0.24 : talk ? 0.5 + kR * (0.8 + n3 * 0.3 + beat) : comp ? 0.65 : 0.28 + n3 * 0.03, sdt);
      const lBend = spring(st, 'lBend', comp ? 0.65 : talk ? 0.48 + kL * (0.7 + n1 * 0.28 + beat) : 0.28 + n1 * 0.03, sdt);

      _u1R.copy(down).multiplyScalar(Math.max(0.28, 0.96 - rLift)).addScaledVector(right, rOut).addScaledVector(fwd, rFwd).normalize();
      const b1R = new THREE.Vector3().crossVectors(poleR, _u1R);
      if (b1R.lengthSq() < 1e-4) b1R.copy(right); else b1R.normalize();
      const qUArmR = basisRotationBetween(skel.armRest.u1_0R, skel.armRest.b1_0R, _u1R, b1R);
      const u2R = _u1R.clone().applyAxisAngle(b1R, rBend);
      const qLArmR = basisRotationBetween(skel.armRest.u2_0R, skel.armRest.b2_0R, u2R, b1R);
      const wrBendR = spring(st, 'wrR', talk ? n2 * 0.14 * kR + beat * 0.4 : 0, sdt);

      _u1L.copy(down).multiplyScalar(Math.max(0.28, 0.96 - lLift)).addScaledVector(left, lOut).addScaledVector(fwd, lFwd).normalize();
      const b1L = new THREE.Vector3().crossVectors(poleL, _u1L);
      if (b1L.lengthSq() < 1e-4) b1L.copy(right); else b1L.normalize();
      const qUArmL = basisRotationBetween(skel.armRest.u1_0L, skel.armRest.b1_0L, _u1L, b1L);
      const u2L = _u1L.clone().applyAxisAngle(b1L, lBend);
      const qLArmL = basisRotationBetween(skel.armRest.u2_0L, skel.armRest.b2_0L, u2L, b1L);
      const wrBendL = spring(st, 'wrL', talk ? n3 * 0.12 * kL + beat * 0.35 : 0, sdt);

      if (idxClavR !== undefined && idxSpine3 !== undefined) Dt[idxClavR].copy(Dt[idxSpine3]).multiply(_qTmp.setFromAxisAngle(fwd, -rLift * 0.14));
      if (idxClavL !== undefined && idxSpine3 !== undefined) Dt[idxClavL].copy(Dt[idxSpine3]).multiply(_qTmp.setFromAxisAngle(fwd, lLift * 0.14));
      if (idxUArmR !== undefined) Dt[idxUArmR].copy(qUArmR);
      if (idxLArmR !== undefined) Dt[idxLArmR].copy(qLArmR);
      if (idxHandR !== undefined) Dt[idxHandR].copy(_qTmp.setFromAxisAngle(b1R, wrBendR)).multiply(qLArmR);

      if (idxUArmL !== undefined) Dt[idxUArmL].copy(qUArmL);
      if (idxLArmL !== undefined) Dt[idxLArmL].copy(qLArmL);
      if (idxHandL !== undefined) Dt[idxHandL].copy(_qTmp.setFromAxisAngle(b1L, wrBendL)).multiply(qLArmL);

      if ((pointing || ikTargetR) && !grab) {
        const qCurl = _qTmp.setFromAxisAngle(fwd, 0.82);
        for (const fn of skel.nonIndexR) { const i = skel.orderIdx.get(fn), p = skel.parentIdx[i]; Dt[i].copy(Dt[p]).multiply(qCurl); }
        for (const fn of skel.fingersR) if (!skel.nonIndexR.includes(fn)) { const i = skel.orderIdx.get(fn), p = skel.parentIdx[i]; Dt[i].copy(Dt[p]); }
        const qCurlL = _qTmp2.setFromAxisAngle(fwd, -0.24);
        for (const fn of skel.fingersL) { const i = skel.orderIdx.get(fn), p = skel.parentIdx[i]; Dt[i].copy(Dt[p]).multiply(qCurlL); }
      } else {
        const curlAmt = grab ? 0.56 : (0.26 + (isSpeaking ? speechEnergy * 0.06 : 0));
        const qCurlR = _qTmp.setFromAxisAngle(fwd, curlAmt), qCurlL = _qTmp2.setFromAxisAngle(fwd, -curlAmt);
        for (const fn of skel.fingersR) { const i = skel.orderIdx.get(fn), p = skel.parentIdx[i]; Dt[i].copy(Dt[p]).multiply(qCurlR); }
        for (const fn of skel.fingersL) { const i = skel.orderIdx.get(fn), p = skel.parentIdx[i]; Dt[i].copy(Dt[p]).multiply(qCurlL); }
      }
    } else {
      for (let i = 0; i < J; i++) Dt[i].identity();
    }

    let body = null, handGoal = ikTargetR;
    if (draw && draw.at + t < draw.dur + 0.3) {
      const u = THREE.MathUtils.clamp((draw.at + t) / draw.dur, 0, 1) * (draw.pts.length - 1), k = Math.floor(u);
      handGoal = draw.pts[k].clone().lerp(draw.pts[Math.min(k + 1, draw.pts.length - 1)], u - k);
    }
    if (gesture !== 'rest') {
      body = poseBody(skel, Dt, st, sdt, { dx: pelvisDX + drift(gt * 0.23, 2.2) * 0.022 * (1 - walkSpeedNorm), dy: pelvisDY - 0.012, walk, ikR: handGoal, ikL: ikTargetL });
      pelvisDX = body.dx; pelvisDY = body.dy;
    }

    if (headN !== undefined && neck1 !== undefined && gesture !== 'rest') {
      const nod = spring(st, 'nod', lookPitch + (isSpeaking ? speechEnergy * 0.14 + drift(gt * 1.8, 0.9) * 0.07 : drift(gt * 0.5, 0.9) * 0.014), sdt);
      const tilt = spring(st, 'tilt', drift(gt * (isSpeaking ? 0.8 : 0.35), 3.3) * (isSpeaking ? 0.1 : 0.02), sdt);
      const headLead = spring(st, 'headYaw', lookYaw + drift(gt * 0.45, 6.2) * (isSpeaking ? 0.2 : 0.025), sdt);
      const dNeck = new THREE.Quaternion().setFromAxisAngle(up, headLead * 0.45).multiply(new THREE.Quaternion().setFromAxisAngle(legSwingAxis, nod * 0.4));
      const dHead = new THREE.Quaternion().setFromAxisAngle(up, headLead * 0.55).multiply(new THREE.Quaternion().setFromAxisAngle(legSwingAxis, nod * 0.6)).multiply(new THREE.Quaternion().setFromAxisAngle(fwd, tilt)).multiply(dNeck);
      const ni = skel.orderIdx.get(neck1), hi = skel.orderIdx.get(headN);
      for (let i = 0; i < J; i++) {
        let cur = i;
        while (cur >= 0) { if (cur === hi) { Dt[i].premultiply(dHead); break; } if (cur === ni) { Dt[i].premultiply(dNeck); break; } cur = skel.parentIdx[cur]; }
      }
    }

    if (body) { // every joint eases from the pose actually on screen, so clip changes never pop
      const q = new Float32Array(J * 4), k = st.q ? 1 - Math.exp(-sdt * 10) : 1;
      for (let i = 0; i < J; i++) {
        if (st.q && !body.isLeg(i) && skel.tgtOrder[i] !== pelvisN) Dt[i].copy(_qTmp.fromArray(st.q, i * 4).slerp(Dt[i], k));
        Dt[i].toArray(q, i * 4);
      }
      st.q = q;
    }

    if (prevEndD && t < blendDuration) {
      const u = THREE.MathUtils.clamp(t / blendDuration, 0, 1), s = u * u * (3 - 2 * u);
      for (let i = 0; i < J; i++) if (!body?.isLeg(i)) Dt[i].slerpQuaternions(prevEndD[i], Dt[i], s);
    }
    if (f === N - 1) for (let i = 0; i < J; i++) _endD[i].copy(Dt[i]);

    if (idxUArmR !== undefined && idxLArmR !== undefined) {
      const shR = skel.W0pos.get(uArmR).clone();
      shR.x += pelvisDX; shR.y += pelvisDY;
      handPosR.push(shR.add(skel.armRest.v1R.clone().applyQuaternion(Dt[idxUArmR])).add(skel.armRest.v2R.clone().applyQuaternion(Dt[idxLArmR])));
    } else handPosR.push(new THREE.Vector3(-0.22, 1.15, 0.35));

    if (idxUArmL !== undefined && idxLArmL !== undefined) {
      const shL = skel.W0pos.get(uArmL).clone();
      shL.x += pelvisDX; shL.y += pelvisDY;
      handPosL.push(shL.add(skel.armRest.v1L.clone().applyQuaternion(Dt[idxUArmL])).add(skel.armRest.v2L.clone().applyQuaternion(Dt[idxLArmL])));
    } else handPosL.push(new THREE.Vector3(0.22, 1.15, 0.35));

    if (body && idxHandR !== undefined && idxHandL !== undefined) { handPosR[f] = body.fk(idxHandR); handPosL[f] = body.fk(idxHandL); }

    st.t = gt; states.push(copyState(st)); yield;
    const f4 = f * 4, f3 = f * 3;
    for (let i = 0; i < J; i++) {
      const n = skel.tgtOrder[i], p = skel.parentIdx[i], rq = rotArr.get(n), rt = transArr.get(n);
      if (p < 0) { rq[f4] = rq[f4 + 1] = rq[f4 + 2] = 0; rq[f4 + 3] = 1; rt[f3] = rt[f3 + 1] = rt[f3 + 2] = 0; }
      else {
        const wGlb = _qTmp.copy(Dt[i]).multiply(W0rotArr[i]);
        const rOut = p === 0 ? wGlb : _qTmp2.copy(Dt[p]).multiply(W0rotArr[p]).invert().multiply(wGlb);
        rq[f4] = rOut.x; rq[f4 + 1] = rOut.y; rq[f4 + 2] = rOut.z; rq[f4 + 3] = rOut.w;
        const tr = restTArr[i]; rt[f3] = tr.x + (n === pelvisN ? pelvisDX : 0); rt[f3 + 1] = tr.y + (n === pelvisN ? pelvisDY : 0); rt[f3 + 2] = tr.z;
      }
    }

    if (face) for (const n of skel.faceNodeList) {
      const o = face.pose(skel.nodes[n].name);
      if (o) { const rq = rotArr.get(n), rt = transArr.get(n); rq[f4] = o.q[0]; rq[f4 + 1] = o.q[1]; rq[f4 + 2] = o.q[2]; rq[f4 + 3] = o.q[3]; rt[f3] = o.t[0]; rt[f3 + 1] = o.t[1]; rt[f3 + 2] = o.t[2]; }
    }
  }
  return { clipGlb: writeClipGlbFast(skel, rotArr, transArr, frameTimes, clipName), endD: _endD, states, handPosR, handPosL };
}

// ============================================================================
// 4. TEACHER CONTROLLER
// ============================================================================

export class TeacherController {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.repoBaseUrl = (options.repoBaseUrl || './').replace(/\/?$/, '/');
    this.skeletonPath = options.skeletonPath || 'models/skeleton.glb';
    this.onStatus = options.onStatus || (() => {});
    this.onError = options.onError || (e => console.error(e));

    this.root = new THREE.Group(); this.root.name = 'teacher_root'; this.root.position.set(-0.62, 0, -2.05); this.scene.add(this.root);
    this.rightHandAnchor = new THREE.Object3D(); this.rightHandAnchor.position.set(-0.22, 1.15, 0.35);
    this.leftHandAnchor = new THREE.Object3D(); this.leftHandAnchor.position.set(0.22, 1.15, 0.35);
    this.root.add(this.rightHandAnchor, this.leftHandAnchor);

    this.skeletonBytes = null; this.skelData = null; this.vsplatModel = null; this.skeletonProxy = null;
    this.fbxLoaderClass = null; this.activeFbx = null; this.clipLoader = new SplatClipLoader();

    this.yawOffsetDeg = Number(localStorage.getItem('teacherYawOffsetDeg') || 0);
    this.targetYaw = 0; this.turnRate = 0;
    this.blinkEnabled = true; this.lipSyncSettings = { jaw: 1.05, lips: 1.05, lead: 0.05, smooth: 0.95 };
    this.gesture = 'relax'; this.bodyClock = 0; this.blinkClock = 0;
    this.studentHeadWorld = new THREE.Vector3(0, 1.48, 1.45);
    this.focusMode = 'student'; this.focusTimer = 0;
    this.walkTarget = null; this.walkEndLookAt = null; this.walkSpeed = 1.15; this.isWalking = false;

    this.ikTargetWorldR = null;
    this.ikTargetWorldL = null;
    this.ikTimer = 0;
    this.heldObject = null;
    this.heldHand = 'right';

    this._lastEndD = null; this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._clipRebuildNeeded = false; this._isRebuildingClip = false; this._idleTimer = 0;
    this._nextIdleClip = null; this._prebakingIdle = false;

    this.audioCtx = null; this.isSpeaking = false; this._speechSessionId = 0;
    this._pcmStreamSampleRate = 24000; this._pcmBufferQueue = []; this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = false; this._streamNextPlayTime = 0; this._activeSources = [];
    this._visualClipQueue = []; this._currentVisualClip = null; this._fileAudio = null; this._fileAudioUrl = null;
  }

  isAudioPlaying() {
    if (this._fileAudio && !this._fileAudio.paused && !this._fileAudio.ended) return true;
    if (this.isSpeaking) return true;
    if (this.audioCtx && this.audioCtx.currentTime < this._streamNextPlayTime + 0.35) return true;
    return false;
  }

  rotateYawOffset90() {
    this.yawOffsetDeg = ((this.yawOffsetDeg + 90 + 180) % 360) - 180;
    localStorage.setItem('teacherYawOffsetDeg', String(this.yawOffsetDeg));
    this.faceToward(this.studentHeadWorld, true);
    this.onStatus(`Teacher facing offset: ${this.yawOffsetDeg}°`);
  }

  async _ensureAudioCtx() {
    if (!this.audioCtx || this.audioCtx.state === 'closed') this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    return this.audioCtx;
  }
  async _getFBXLoader() { if (!this.fbxLoaderClass) this.fbxLoaderClass = (await import('three/addons/loaders/FBXLoader.js')).FBXLoader; return this.fbxLoaderClass; }

  async loadSkeletonFromRepo(customUrl = null) {
    const url = customUrl || (this.repoBaseUrl + this.skeletonPath);
    const res = await fetch(url); if (!res.ok) throw new Error(`Skeleton fetch failed (${res.status}) at ${url}`);
    return this.loadSkeletonBytes(await res.arrayBuffer(), url);
  }
  loadSkeletonBytes(ab, label = 'skeleton.glb') {
    this.skeletonBytes = ab; this.skelData = parseSkeletonData(ab); this._lastEndD = null;
    if (!this.vsplatModel) {
      if (this.skeletonProxy) this.root.remove(this.skeletonProxy);
      const p = new THREE.Group();
      const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.44, 6, 12), new THREE.MeshStandardMaterial({ color: 0x3b82f6 })); b.position.y = 1.18;
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), new THREE.MeshStandardMaterial({ color: 0x93c5fd })); h.position.y = 1.56;
      p.add(b, h); this.skeletonProxy = p; this.root.add(p);
    }
    this.faceToward(this.studentHeadWorld, true); this._clipRebuildNeeded = true;
    this.onStatus(`Skeleton ready (${this.skelData.joints.length} joints) from ${label}.`);
    this.refreshIdleClip().catch(e => this.onError(e));
  }

  async loadVsplatFromBytes(bytes, label = 'teacher.vsplat') {
    const model = await new VSplatLoader().parseAsync(bytes.slice(0));
    model.renderOrder = 2; model.frustumCulled = false;
    model.traverse(n => {
      n.userData.isVsplat = true; n.frustumCulled = false; n.renderOrder = 2;
      for (const m of (Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []))) {
        m.fog = false;
        m.depthTest = true;
        m.depthWrite = false;
      }
    });
    if (this.vsplatModel) { try { this.vsplatModel.stop?.(); } catch {} this.root.remove(this.vsplatModel); }
    if (this.skeletonProxy) { this.root.remove(this.skeletonProxy); this.skeletonProxy = null; }
    this.vsplatModel = model; this.root.add(model); this._lastEndD = null;
    this.faceToward(this.studentHeadWorld, true); await this.refreshIdleClip();
    this.onStatus(`VSplat loaded: ${label}`);
  }

  async loadMotionSet(base) {
    const names = ['idle', 'walking', 'walkandexplain', 'explaining1', 'explaining2', 'explaining3', 'provingapoint', 'intrigue1', 'intrigue2'];
    const set = {}, missing = [];
    for (const key of names) {
      try {
        const res = await fetch(`${base}${key}.fbx`);
        if (!res.ok) { missing.push(key); continue; }
        set[key] = retargetFbxToGlb(await this._getFBXLoader(), this.skeletonBytes, await res.arrayBuffer());
      } catch (e) { missing.push(key); this.onError(e); }
    }
    const first = set.idle || Object.values(set)[0];
    if (!first) { this.onStatus(`No FBX files found in ${base}`); return; }
    this.fbxSet = set; this._motion = null;
    this.activeFbx = { name: 'motion library', ctx: first };
    await this.refreshIdleClip();
    this.onStatus(`Animations loaded: ${Object.keys(set).length}/9${missing.length ? ' • missing: ' + missing.join(', ') : ''}`);
  }

  // Picks a clip to match what the teacher is doing, and a fresh part of it each time.
  _pickMotion(duration) {
    if (!this.fbxSet) return null;
    const group = this.isWalking ? (this.isSpeaking ? ['walkandexplain'] : ['walking'])
      : !this.isSpeaking ? ['idle']
        : this.gesture === 'point' || this.gesture === 'board' ? ['provingapoint']
          : this.intent === 'question' ? ['intrigue1', 'intrigue2']
            : ['explaining1', 'explaining2', 'explaining3'];
    let m = this._motion;
    if (!m || !group.includes(m.key) || m.used > m.hold || (!m.loops && m.at + duration * m.rate > m.ctx.fbxDuration)) {
      const have = group.filter(k => this.fbxSet[k]);
      const fresh = have.filter(k => k !== m?.key);
      const pool = fresh.length ? fresh : have;
      const key = pool[Math.floor(Math.random() * pool.length)] || 'idle';
      const ctx = this.fbxSet[key] || this.activeFbx.ctx;
      const loops = key === 'idle' || key.startsWith('walk');
      const room = Math.max(0, ctx.fbxDuration - 3);
      m = this._motion = { key, ctx, loops, at: loops ? 0 : Math.random() * room, used: 0, hold: 4 + Math.random() * 4, rate: loops ? 1 : 0.9 + Math.random() * 0.2 };
    }
    const out = { ctx: m.ctx, offset: m.at, rate: m.rate };
    m.at += duration * m.rate; m.used += duration;
    return out;
  }

  async loadMixamoFbxFromBytes(bytes, name = 'animation.fbx') {
    if (!this.skeletonBytes) throw new Error('Skeleton GLB must be loaded first.');
    this.fbxSet = null;
    this.activeFbx = { name, bytes, ctx: retargetFbxToGlb(await this._getFBXLoader(), this.skeletonBytes, bytes) };
    this._clipRebuildNeeded = true; this._nextIdleClip = null;
    await this.refreshIdleClip();
    this.onStatus(`Mixamo FBX active: ${name}`);
  }

  _playClip(clip, { loop = true, startTime = 0 } = {}) {
    if (!this.vsplatModel) return;
    const m = clip?.userData?.motion;
    this._seg = m ? { ...m, start: this.bodyClock - startTime } : null;
    if (clip) {
      try { this.vsplatModel.play(clip, { loop }); } catch { this.vsplatModel.play(clip); }
      this.vsplatModel.paused = false; if (typeof this.vsplatModel.time === 'number') this.vsplatModel.time = startTime; this.vsplatModel.update?.(0);
    } else { try { this.vsplatModel.stop?.(); } catch {} this.vsplatModel.paused = true; }
  }

  _stateNow() {
    const g = this._seg; if (!g) return this._tail || null;
    return g.states[THREE.MathUtils.clamp(Math.round((this.bodyClock - g.start) * g.fps), 0, g.states.length - 1)];
  }

  _worldToTeacherLocal(worldPos) {
    if (!worldPos) return null;
    this.root.updateMatrixWorld(true);
    const p = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    return this.root.worldToLocal(p);
  }

  _bakeCompositedClip(opts) { // one bake at a time, so speech and idle never overwrite each other's state
    return (this._bakes = (this._bakes || Promise.resolve()).catch(() => {}).then(() => this._bakeNow(opts)).then(
      clip => { this._bakeCount = (this._bakeCount || 0) + 1; this._bakeError = ''; return clip; },
      e => { this._bakeError = String(e?.stack || e).slice(0, 300); throw e; }));
  }

  async _bakeNow({ track = null, duration = 2.6, fps = 24, clipName = 'teacher_clip', from = this._tail, at = this.bodyClock } = {}) {
    if (!this.skelData) return null;
    const face = new LipSyncFace(this.skelData, {
      track,
      gains: { jaw: this.lipSyncSettings.jaw, lips: this.lipSyncSettings.lips },
      lead: this.lipSyncSettings.lead,
      blink: this.blinkEnabled ? { amount: 1, horizon: 120 } : null,
      blinkTimeOffset: this.blinkClock
    });

    const ikLocalR = this._worldToTeacherLocal(this.ikTargetWorldR);
    const ikLocalL = this._worldToTeacherLocal(this.ikTargetWorldL);
    const lookWorld = this.focusMode === 'object' && (this.ikTargetWorldR || this.ikTargetWorldL)
      ? (this.ikTargetWorldR || this.ikTargetWorldL)
      : this.studentHeadWorld;
    const headLookLocal = this._worldToTeacherLocal(lookWorld);

    const walkNorm = this.isWalking ? THREE.MathUtils.clamp((this._speed || 0.7) / this.walkSpeed, 0.25, 1) : 0;
    const motion = this._pickMotion(duration);
    const d = this.drawing;
    const gen = buildCombinedClip(this.skelData, {
      draw: d ? { at: this.bodyClock - d.t0, dur: d.dur, pts: d.pts.map(p => this._worldToTeacherLocal(p)) } : null,
      from, walk: this.isWalking ? this.walk : null, fbxCtx: motion?.ctx || this.activeFbx?.ctx || null, fbxTimeOffset: motion ? motion.offset : at, fbxRate: motion?.rate || 1, face, duration, fps, clipName,
      isSpeaking: this.isSpeaking, walkSpeedNorm: walkNorm, turnRate: this.turnRate,
      gesture: this.gesture, prevEndD: null, turn: { id: this._turnId || 1, from: this.root.rotation.y, goal: this.targetYaw },
      ikTargetR: ikLocalR, ikTargetL: ikLocalL, headLookLocal
    });
    // Time-sliced: at most ~5 ms of animation work before letting the page render again.
    let step = gen.next(), t0 = performance.now();
    while (!step.done) {
      if (performance.now() - t0 > 5) { await new Promise(r => setTimeout(r)); t0 = performance.now(); }
      step = gen.next();
    }
    const res = step.value;
    this._lastEndD = res.endD; this._tail = res.states[res.states.length - 1];
    const clip = await this.clipLoader.parseAsync(res.clipGlb);
    clip.userData = {
      ...clip.userData,
      motion: { states: res.states, handPosR: res.handPosR, handPosL: res.handPosL, fps, dur: duration }
    };
    return clip;
  }

  async refreshIdleClip() {
    if (!this.vsplatModel || !this.skelData || this._isRebuildingClip) return;
    this._isRebuildingClip = true;
    this._clipRebuildNeeded = false;
    this._nextIdleClip = null;
    try {
      const dur = this.drawing && this.bodyClock < this.drawing.t0 + this.drawing.dur ? this.drawing.dur + 0.6 : this.isWalking && this.walk ? Math.min(7, this.walk.delay + this.walk.len / this.walk.speed + 1.2) : 2.4 + Math.random() * 1.2;
      const clip = await this._bakeCompositedClip({ track: null, duration: dur, fps: 24, clipName: 'teacher_idle', from: this._stateNow() });
      if (!this.isSpeaking && clip) this._playClip(clip, { loop: false, startTime: 0 });
    } finally { this._isRebuildingClip = false; }
  }

  async _prebakeNextIdle() {
    if (this._prebakingIdle || this._nextIdleClip || !this.vsplatModel || !this.skelData || this.isSpeaking) return;
    this._prebakingIdle = true;
    try {
      const clip = await this._bakeCompositedClip({ track: null, duration: 2.8, fps: 24, clipName: 'teacher_idle_next', from: this._tail, at: this._seg ? this._seg.start + this._seg.dur : this.bodyClock });
      if (!this.isSpeaking && !this._clipRebuildNeeded) this._nextIdleClip = clip;
    } catch {} finally { this._prebakingIdle = false; }
  }

  setGesture(name = 'explain') {
    if (this.gesture !== name) {
      this.gesture = name;
      this._clipRebuildNeeded = true;
      this._nextIdleClip = null;
    }
  }

  focusBoard(p, dur = 3.0) {
    this.focusMode = 'board'; this.focusTimer = dur;
    this.gesture = 'board';
    this.ikTargetWorldR = p?.clone ? p.clone() : new THREE.Vector3(...p);
    this.ikTimer = dur;
    this.faceToward(p, false);
    this._clipRebuildNeeded = true;
    this._nextIdleClip = null;
  }

  pointAt(p, hand = 'right', dur = 2.4) {
    const pt = p?.clone ? p.clone() : new THREE.Vector3(...p);
    this.focusMode = 'object';
    this.focusTimer = dur;
    this.gesture = 'point';
    if (hand === 'left') this.ikTargetWorldL = pt;
    else this.ikTargetWorldR = pt;
    this.ikTimer = dur;
    this.faceToward(this.studentHeadWorld, false);
    this._clipRebuildNeeded = true;
    this._nextIdleClip = null;
  }

  holdInHand(worldTarget, hand = 'right', dur = 8.0) {
    const pt = worldTarget?.clone ? worldTarget.clone() : new THREE.Vector3(...worldTarget);
    this.heldHand = hand;
    this.focusMode = 'object';
    this.focusTimer = dur;
    this.gesture = 'grab';
    if (hand === 'left') this.ikTargetWorldL = pt;
    else this.ikTargetWorldR = pt;
    this.ikTimer = dur;
    this.faceToward(this.studentHeadWorld, false);
    this._clipRebuildNeeded = true;
    this._nextIdleClip = null;
  }

  diag() {
    const bones = ['upperarm_r', 'lowerarm_r', 'upperarm_l', 'lowerarm_l', 'thigh_r', 'calf_r', 'foot_r', 'foot_l'];
    const missing = this.skelData ? bones.filter(b => this.skelData.tgtByName.get(b) === undefined) : ['no skeleton'];
    return `teacher.js v4 | vsplat: ${this.vsplatModel ? 'yes' : 'NO'} | joints: ${this.skelData?.joints?.length ?? this.skelData?.joints?.size ?? 0}`
      + ` | missing bones: ${missing.join(',') || 'none'} | fbx: ${Object.keys(this.fbxSet || {}).length} | clips baked: ${this._bakeCount || 0}`
      + (this._bakeError ? `\nERROR: ${this._bakeError}` : '');
  }

  drawPath(pts, dur = 3) {
    if (!pts?.length) return;
    this.drawing = { pts: pts.map(p => p.clone()), t0: this.bodyClock + 0.15, dur };
    this.gesture = 'point'; this._nextIdleClip = null; this._clipRebuildNeeded = true;
  }

  clearIK() {
    this.ikTargetWorldR = null;
    this.ikTargetWorldL = null;
    this.ikTimer = 0;
    this.gesture = this.isSpeaking ? 'explain' : 'relax';
    if (this.focusMode === 'object') this.focusMode = 'student';
    this._clipRebuildNeeded = true;
    this._nextIdleClip = null;
  }

  faceToward(p, imm = false) {
    const t = p?.clone ? p.clone() : new THREE.Vector3(...p);
    const dx = t.x - this.root.position.x, dz = t.z - this.root.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.targetYaw = Math.atan2(dx, dz) + THREE.MathUtils.degToRad(this.yawOffsetDeg);
      if (imm) { this.root.rotation.y = this.targetYaw; this._turnId = (this._turnId || 1) + 1; }
    }
  }

  walkTo(p, { lookAtPos = null, speed = 1.15 } = {}) {
    const t = p.clone ? p.clone() : new THREE.Vector3(...p); t.y = 0;
    if (this.root.position.distanceTo(t) < 0.14) { if (lookAtPos) this.faceToward(lookAtPos, false); return; }
    this.walkTarget = t; this.walkEndLookAt = lookAtPos || null; this.walkSpeed = speed;
    const d = t.clone().sub(this.root.position).setY(0), len = d.length(); d.normalize();
    const turn = Math.atan2(Math.sin(Math.atan2(d.x, d.z) - this.root.rotation.y), Math.cos(Math.atan2(d.x, d.z) - this.root.rotation.y));
    this.walk = { id: (this.walk?.id || 0) + 1, from: this.root.position.clone(), dir: d, len, speed: Math.min(speed, 0.8), delay: 0.1 + Math.abs(turn) / 1.6 };
    this.isWalking = true; this._clipRebuildNeeded = true; this._nextIdleClip = null;
  }

  getHandWorldPosition(h = 'right', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return (h === 'left' ? this.leftHandAnchor : this.rightHandAnchor).getWorldPosition(out);
  }
  getHandAnchor(h = 'right') { return h === 'left' ? this.leftHandAnchor : this.rightHandAnchor; }

  async startStreamingSpeech(sr = 24000) {
    const ctx = await this._ensureAudioCtx();
    this._speechSessionId++; this._pcmStreamSampleRate = sr; this._pcmBufferQueue = []; this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = false; this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._visualClipQueue = []; this._currentVisualClip = null; this._streamNextPlayTime = ctx.currentTime + 0.04;
    this._tail = this._stateNow(); this.isSpeaking = true;
    if (this.gesture === 'relax') this.gesture = 'explain';
    this._nextIdleClip = null;
    return this._speechSessionId;
  }

  async pushSpeechChunk(samples, sid = this._speechSessionId) {
    if (sid !== this._speechSessionId || !samples?.length) return;
    const ctx = await this._ensureAudioCtx();
    const buf = ctx.createBuffer(1, samples.length, this._pcmStreamSampleRate); buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    const startAt = this._streamNextPlayTime > ctx.currentTime ? this._streamNextPlayTime : ctx.currentTime + 0.2;
    src.start(startAt); this._streamNextPlayTime = startAt + buf.duration; this._activeSources.push(src);
    src.onended = () => { const i = this._activeSources.indexOf(src); if (i >= 0) this._activeSources.splice(i, 1); };
    this._pcmBufferQueue.push({ samples, startAudioTime: startAt - this._pcmQueuedSamples / this._pcmStreamSampleRate });
    this._pcmQueuedSamples += samples.length;
    const threshold = this._streamFirstChunkSent ? Math.round(this._pcmStreamSampleRate * 1.0) : Math.round(this._pcmStreamSampleRate * 0.45);
    if (this._pcmQueuedSamples >= threshold) this._queueFlush(sid);
  }

  _queueFlush(sid) {
    this._flushChain = (this._flushChain || Promise.resolve()).then(() => this._flushVisualSpeechSegment(sid)).catch(e => this.onError(e));
    return this._flushChain;
  }

  async finishStreamingSpeech(sid = this._speechSessionId) { if (sid === this._speechSessionId) await this._queueFlush(sid); }

  async _flushVisualSpeechSegment(sid) {
    if (!this._pcmBufferQueue.length || sid !== this._speechSessionId) return;
    const segStart = this._pcmBufferQueue[0].startAudioTime, merged = new Float32Array(this._pcmQueuedSamples); let off = 0;
    for (const item of this._pcmBufferQueue) { merged.set(item.samples, off); off += item.samples.length; }
    this._pcmBufferQueue = []; this._pcmQueuedSamples = 0; this._streamFirstChunkSent = true;
    const raw = analyzeSpeech(merged, this._pcmStreamSampleRate);
    const track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth, carryState: this._faceCarryState });
    this._faceCarryState = track.endState;
    const dur = Math.max(0.25, raw.duration);
    const clip = await this._bakeCompositedClip({ track, duration: dur, fps: 24, clipName: 'live_speech' });
    if (sid !== this._speechSessionId || !clip) return;
    this._visualClipQueue.push({ clip, startAudioTime: segStart, duration: dur });
  }

  interruptSpeech() {
    this._speechSessionId++;
    for (const s of this._activeSources) { try { s.stop(); } catch {} }
    this._activeSources = []; this._pcmBufferQueue = []; this._pcmQueuedSamples = 0;
    this._visualClipQueue = []; this._currentVisualClip = null;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    if (this._fileAudio) { this._fileAudio.pause(); this._fileAudio.currentTime = 0; this._fileAudio = null; }
    this.isSpeaking = false;
    if (!this.ikTargetWorldR && !this.ikTargetWorldL) this.gesture = 'relax';
    this._clipRebuildNeeded = true;
  }

  async speakAudioFile(f) {
    this.interruptSpeech(); this._tail = this._stateNow(); const ctx = await this._ensureAudioCtx();
    const dec = await ctx.decodeAudioData((await f.arrayBuffer()).slice(0)), n = dec.length, mono = new Float32Array(n);
    for (let c = 0; c < dec.numberOfChannels; c++) { const ch = dec.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += ch[i] / dec.numberOfChannels; }
    const raw = analyzeSpeech(mono, dec.sampleRate), track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth });
    const clip = await this._bakeCompositedClip({ track, duration: raw.duration + 0.3, fps: raw.duration > 40 ? 20 : 24, clipName: 'file_speech' });
    if (this._fileAudioUrl) URL.revokeObjectURL(this._fileAudioUrl);
    this._fileAudioUrl = URL.createObjectURL(f); const a = new Audio(this._fileAudioUrl); this._fileAudio = a;
    this.isSpeaking = true; this._playClip(clip, { loop: false, startTime: 0 }); await a.play();
  }

  update(dt, elapsed, studentHeadWorld = null) {
    const safeDt = Math.min(dt, 0.05);
    this.bodyClock += safeDt;
    this.blinkClock += safeDt;

    if (studentHeadWorld) this.studentHeadWorld.lerp(studentHeadWorld, 1 - Math.exp(-safeDt * 8));
    if (this.focusMode !== 'student') {
      this.focusTimer -= safeDt;
      if (this.focusTimer <= 0 && !this.heldObject) {
        this.focusMode = 'student';
        this.clearIK();
      }
    }
    if (this.ikTimer > 0 && !this.heldObject) {
      this.ikTimer -= safeDt;
      if (this.ikTimer <= 0) this.clearIK();
    }
    if (this.focusMode === 'student' && !this.isWalking) { // small head moves are followed by the neck, not by pivoting on the feet
      const dx = this.studentHeadWorld.x - this.root.position.x, dz = this.studentHeadWorld.z - this.root.position.z;
      const a = Math.atan2(dx, dz) - this.root.rotation.y;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) > 0.35) this.faceToward(this.studentHeadWorld, false);
    }

    if (this.isWalking && this.walk) {
      const w = this.walk, g = this._seg;
      let dist = null;
      if (!this.vsplatModel) dist = w.d = (w.d || 0) + w.speed * safeDt;
      else if (g) {
        const f = THREE.MathUtils.clamp((this.bodyClock - g.start) * g.fps, 0, g.states.length - 1), i = Math.floor(f);
        const a = g.states[i].x, b = g.states[Math.min(i + 1, g.states.length - 1)].x;
        if (a.wid === w.id) dist = a.wd + (b.wd - a.wd) * (f - i);
      }
      this.targetYaw = Math.atan2(w.dir.x, w.dir.z) + THREE.MathUtils.degToRad(this.yawOffsetDeg);
      if (dist !== null) this.root.position.copy(w.from).addScaledVector(w.dir, Math.min(dist, w.len));
      if (dist !== null && w.len - dist < 0.03) {
        this.walkTarget = null; this.isWalking = false; this._clipRebuildNeeded = true;
        if (this.walkEndLookAt) this.faceToward(this.walkEndLookAt, false);
      }
    }

    const g = this._seg;
    if (g && g.states[0].x.yaw !== undefined) {
      const f = THREE.MathUtils.clamp((this.bodyClock - g.start) * g.fps, 0, g.states.length - 1), i = Math.floor(f);
      const a = g.states[i].x.yaw, b = g.states[Math.min(i + 1, g.states.length - 1)].x.yaw;
      this.root.rotation.y = a + (b - a) * (f - i);
    }
    if (this._bakedYaw === undefined || Math.abs(Math.sin((this.targetYaw - this._bakedYaw) / 2)) > 0.08) {
      this._bakedYaw = this.targetYaw;
      if (!this.isSpeaking) { this._clipRebuildNeeded = true; this._nextIdleClip = null; }
    }

    if (this._fileAudio && this.vsplatModel) {
      if (this._fileAudio.ended) { this._fileAudio = null; this.isSpeaking = false; this.gesture = 'relax'; this._clipRebuildNeeded = true; }
      else if (!this._fileAudio.paused && Math.abs((this.vsplatModel.time || 0) - this._fileAudio.currentTime) > 0.14) this.vsplatModel.time = this._fileAudio.currentTime;
    } else if (this.isSpeaking && this.audioCtx) {
      const nowA = this.audioCtx.currentTime;
      while (this._visualClipQueue.length && nowA >= this._visualClipQueue[0].startAudioTime) {
        const seg = this._visualClipQueue.shift(); this._currentVisualClip = seg;
        this._playClip(seg.clip, { loop: false, startTime: THREE.MathUtils.clamp(nowA - seg.startAudioTime, 0, seg.duration) });
      }
      if (!this._activeSources.length && !this._pcmQueuedSamples && !this._visualClipQueue.length && nowA > this._streamNextPlayTime + 0.15) {
        this.isSpeaking = false;
        if (!this.ikTargetWorldR && !this.ikTargetWorldL && !this.heldObject) this.gesture = 'relax';
        this._currentVisualClip = null;
        this._clipRebuildNeeded = true;
      }
    }

    if (this._seg?.handPosR?.length) {
      const idx = THREE.MathUtils.clamp(Math.round((this.bodyClock - this._seg.start) * this._seg.fps), 0, this._seg.handPosR.length - 1);
      this.rightHandAnchor.position.copy(this._seg.handPosR[idx]);
      this.leftHandAnchor.position.copy(this._seg.handPosL[idx]);
    }

    this._idleTimer -= safeDt;
    if (!this.isSpeaking && this._seg) {
      const segElapsed = this.bodyClock - this._seg.start;
      if (segElapsed >= this._seg.dur - 0.9 && !this._nextIdleClip && !this._prebakingIdle && !this._clipRebuildNeeded) {
        this._prebakeNextIdle();
      }
      if (segElapsed >= this._seg.dur) {
        if (this._nextIdleClip) {
          const next = this._nextIdleClip;
          this._nextIdleClip = null;
          this._playClip(next, { loop: false, startTime: 0 });
        } else {
          this._clipRebuildNeeded = true;
        }
      }
    }
    if (this._clipRebuildNeeded && !this.isSpeaking && !this._isRebuildingClip && this._idleTimer <= 0) {
      this._idleTimer = 0.18;
      this.refreshIdleClip().catch(e => this.onError(e));
    }

    if (this.vsplatModel && !this.vsplatModel.paused) this.vsplatModel.update?.(safeDt);
    else if (this.skeletonProxy) this.skeletonProxy.position.y = Math.sin(elapsed * 2.1) * 0.008;
  }

  dispose() {
    this.interruptSpeech();
    if (this._fileAudioUrl) URL.revokeObjectURL(this._fileAudioUrl);
    if (this.audioCtx && this.audioCtx.state !== 'closed') this.audioCtx.close().catch(() => {});
    if (this.vsplatModel) { try { this.vsplatModel.stop?.(); } catch {} this.root.remove(this.vsplatModel); }
    if (this.skeletonProxy) this.root.remove(this.skeletonProxy);
    this.scene.remove(this.root);
  }
}