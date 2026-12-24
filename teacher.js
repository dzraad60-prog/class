import * as THREE from 'three';
import { VSplatLoader, SplatClipLoader } from '@viggle/splat-engine-three';

// ============================================================================
// 1. PRESERVED GLB / MIXAMO RETARGETING / LIP-SYNC ENGINE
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
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jb.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, jb.length).set(jb);
  const bo = 20 + jb.length;
  dv.setUint32(bo, bb.length, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  new Uint8Array(out, bo + 8, bb.length).set(bb);
  return out;
}

function makeQuatContinuous(joints, rotArr, N) {
  for (const n of joints) {
    const a = rotArr.get(n);
    for (let f = 1; f < N; f++) {
      const d =
        a[f * 4] * a[(f - 1) * 4] +
        a[f * 4 + 1] * a[(f - 1) * 4 + 1] +
        a[f * 4 + 2] * a[(f - 1) * 4 + 2] +
        a[f * 4 + 3] * a[(f - 1) * 4 + 3];
      if (d < 0) {
        for (let k = 0; k < 4; k++) a[f * 4 + k] = -a[f * 4 + k];
      }
    }
  }
}

function bakeFrameTimes(duration, fps) {
  const M = Math.max(2, Math.ceil(duration * fps) + 1);
  return Array.from({ length: M }, (_, k) => Math.min(duration, k / fps));
}

function writeClipGlbFast(skel, rotArr, transArr, frameTimes, clipName) {
  const N = frameTimes.length;
  makeQuatContinuous(skel.joints, rotArr, N);

  // Shallow clone only mutable sections (much faster than structuredClone on mobile/Quest)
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
  if (pad) {
    chunks.push(new Uint8Array(pad));
    binLen += pad;
  }

  const addAccessor = (arr, type, count, minmax) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: bytes.byteLength });
    chunks.push(bytes);
    binLen += bytes.byteLength;
    const acc = { bufferView: json.bufferViews.length - 1, componentType: 5126, count, type };
    if (minmax) Object.assign(acc, minmax);
    json.accessors.push(acc);
    return json.accessors.length - 1;
  };

  const timeAcc = addAccessor(new Float32Array(frameTimes), 'SCALAR', N, {
    min: [frameTimes[0]],
    max: [frameTimes[N - 1]]
  });

  const samplers = [];
  const channels = [];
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
  Hips: 'pelvis',
  Spine: 'spine_01',
  Spine1: 'spine_02',
  Spine2: 'spine_03',
  Neck: 'neck_01',
  Head: 'head'
};
for (const [side, sfx] of [['Left', '_l'], ['Right', '_r']]) {
  Object.assign(VSPLAT_MAP, {
    [`${side}Shoulder`]: `clavicle${sfx}`,
    [`${side}Arm`]: `upperarm${sfx}`,
    [`${side}ForeArm`]: `lowerarm${sfx}`,
    [`${side}Hand`]: `hand${sfx}`,
    [`${side}UpLeg`]: `thigh${sfx}`,
    [`${side}Leg`]: `calf${sfx}`,
    [`${side}Foot`]: `foot${sfx}`,
    [`${side}ToeBase`]: `ball${sfx}`
  });
  for (const [mx, mh] of [['Thumb', 'thumb'], ['Index', 'index'], ['Middle', 'middle'], ['Ring', 'ring'], ['Pinky', 'pinky']]) {
    for (let k = 1; k <= 3; k++) VSPLAT_MAP[`${side}Hand${mx}${k}`] = `${mh}_0${k}${sfx}`;
  }
}

export const VSPLAT_PREFER_CHILD = {
  Hips: 'Spine',
  Spine2: 'Neck',
  LeftHand: 'LeftHandMiddle1',
  RightHand: 'RightHandMiddle1'
};
const VSPLAT_ONE = new THREE.Vector3(1, 1, 1);
const vsShort = n => String(n || '').replace(/^mixamorig\d*:?/, '');
const vsPosOf = m => new THREE.Vector3().setFromMatrixPosition(m);
const vsQuatOf = m => {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  return q;
};

// Math helpers for LipSyncFace
const _qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
const _qconj = q => [-q[0], -q[1], -q[2], q[3]];
const _qrot = (q, v) => {
  const t = [
    2 * (q[1] * v[2] - q[2] * v[1]),
    2 * (q[2] * v[0] - q[0] * v[2]),
    2 * (q[0] * v[1] - q[1] * v[0])
  ];
  return [
    v[0] + q[3] * t[0] + (q[1] * t[2] - q[2] * t[1]),
    v[1] + q[3] * t[1] + (q[2] * t[0] - q[0] * t[2]),
    v[2] + q[3] * t[2] + (q[0] * t[1] - q[1] * t[0])
  ];
};
const _qaxis = (ax, ang) => {
  const s = Math.sin(ang / 2);
  return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)];
};
const _sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const _add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const _clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const _sstep = (a, b, x) => {
  const t = _clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function analyzeSpeech(x, sr) {
  const M = Math.max(1, Math.round(sr / 16000));
  const nd = Math.floor(x.length / M);
  const xd = new Float32Array(nd);
  for (let i = 0; i < nd; i++) {
    let s = 0;
    for (let k = 0; k < M; k++) s += x[i * M + k];
    xd[i] = s / M;
  }
  const fs = sr / M;
  const FPS = 60;
  const nF = Math.max(2, Math.ceil((x.length / sr) * FPS) + 1);
  const W = Math.round(0.03 * fs);
  const order = Math.round(fs / 1000) + 2;
  const hw = new Float32Array(W);
  for (let i = 0; i < W; i++) hw[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (W - 1));
  const grid = [];
  for (let f = 220; f <= 3600; f += 20) grid.push(f);
  const cosT = grid.map(f => {
    const w = (2 * Math.PI * f) / fs;
    const c = new Float64Array(order + 1);
    const s = new Float64Array(order + 1);
    for (let k = 0; k <= order; k++) {
      c[k] = Math.cos(w * k);
      s[k] = Math.sin(w * k);
    }
    return [c, s];
  });
  const frame = new Float64Array(W);
  const r = new Float64Array(order + 1);
  const a = new Float64Array(order + 1);
  const tmp = new Float64Array(order + 1);
  const eDb = new Float32Array(nF);
  const hf = new Float32Array(nF);
  const F1 = new Float32Array(nF);
  const F2 = new Float32Array(nF);

  for (let i = 0; i < nF; i++) {
    const s0 = Math.round((i / FPS) * fs) - (W >> 1);
    let e = 0, d = 0, prev = 0;
    for (let n = 0; n < W; n++) {
      const idx = s0 + n;
      const v = idx >= 0 && idx < nd ? xd[idx] : 0;
      e += v * v;
      d += (v - prev) * (v - prev);
      prev = v;
      const pv = idx - 1 >= 0 && idx - 1 < nd ? xd[idx - 1] : 0;
      frame[n] = (v - 0.97 * pv) * hw[n];
    }
    const rms = Math.sqrt(e / W);
    eDb[i] = 20 * Math.log10(rms + 1e-9);
    hf[i] = rms > 1e-5 ? Math.sqrt(d / W) / rms : 0;
    F1[i] = 500;
    F2[i] = 1500;
    if (rms < 1e-4) continue;
    for (let k = 0; k <= order; k++) {
      let s = 0;
      for (let n = k; n < W; n++) s += frame[n] * frame[n - k];
      r[k] = s;
    }
    if (r[0] < 1e-12) continue;
    r[0] *= 1.0001;
    r[0] += 1e-9;
    a.fill(0);
    a[0] = 1;
    let err = r[0];
    for (let m = 1; m <= order; m++) {
      let acc = r[m];
      for (let k = 1; k < m; k++) acc += a[k] * r[m - k];
      const kk = -acc / err;
      tmp.set(a);
      for (let k = 1; k < m; k++) a[k] = tmp[k] + kk * tmp[m - k];
      a[m] = kk;
      err *= 1 - kk * kk;
      if (err <= 0) break;
    }
    const env = new Float64Array(grid.length);
    for (let g = 0; g < grid.length; g++) {
      let re = 0, im = 0;
      const [c, s] = cosT[g];
      for (let k = 0; k <= order; k++) {
        re += a[k] * c[k];
        im -= a[k] * s[k];
      }
      env[g] = -Math.log(re * re + im * im + 1e-12);
    }
    const peaks = [];
    for (let g = 1; g < grid.length - 1; g++) {
      if (env[g] > env[g - 1] && env[g] >= env[g + 1]) peaks.push({ f: grid[g], h: env[g] });
    }
    const p1 = peaks.find(o => o.f >= 220 && o.f <= 1000);
    if (p1 !== undefined) {
      F1[i] = p1.f;
      let best = null;
      for (const o of peaks) {
        if (o.f >= p1.f + 300 && o.f <= 3200 && (!best || o.h > best.h)) best = o;
      }
      F2[i] = best ? best.f : 1500;
    }
  }

  const sorted = Array.from(eDb).filter(v => v > -70).sort((p, q) => p - q);
  const peak = sorted.length ? sorted[Math.floor(sorted.length * 0.97)] : -20;
  const jaw = new Float32Array(nF);
  const round = new Float32Array(nF);
  const wide = new Float32Array(nF);
  const lvl = new Float32Array(nF);

  for (let i = 0; i < nF; i++) {
    const rel = eDb[i] - peak;
    const L = _sstep(-30, -5, rel);
    const fric = _sstep(0.75, 1.15, hf[i]) * _sstep(-30, -14, rel);
    const voiced = 1 - fric;
    const Lf = _sstep(-28, -10, rel);
    const open = _sstep(350, 750, F1[i]);
    const notOpen = 1 - _sstep(520, 760, F1[i]);
    lvl[i] = Math.max(L * voiced, Lf * fric);
    jaw[i] = voiced * L * (0.22 + 0.78 * open) + fric * 0.15 * Lf;
    round[i] = voiced * L * (1 - _sstep(850, 1350, F2[i])) * notOpen;
    wide[i] = voiced * L * _sstep(1500, 2250, F2[i]) * notOpen + fric * 0.5 * Lf;
  }

  const close = new Float32Array(nF);
  const R = 9;
  for (let i = 0; i < nF; i++) {
    let m = 0;
    for (let k = Math.max(0, i - R); k <= Math.min(nF - 1, i + R); k++) m = Math.max(m, lvl[k]);
    close[i] = _sstep(0.35, 0.65, m) * (1 - _sstep(0.08, 0.3, lvl[i]));
  }
  return { fps: FPS, n: nF, duration: x.length / sr, jaw, round, wide, close, lvl, F1, F2 };
}

/**
 * Smooths raw lip-sync curves while optionally preserving continuity from the previous streaming chunk.
 */
export function buildTrack(raw, { smooth = 1, carryState = null } = {}) {
  const dt = 1 / raw.fps;
  const n = raw.n;
  const one = (src, atk, rel, initY) => {
    const out = new Float32Array(n);
    let y = initY;
    for (let i = 0; i < n; i++) {
      const tau = (src[i] > y ? atk : rel) * smooth;
      y += (src[i] - y) * (1 - Math.exp(-dt / tau));
      out[i] = y;
    }
    return { out, endY: y };
  };
  const j = one(raw.jaw, 0.03, 0.085, carryState?.jaw ?? 0);
  const r = one(raw.round, 0.045, 0.1, carryState?.round ?? 0);
  const w = one(raw.wide, 0.045, 0.1, carryState?.wide ?? 0);
  const c = one(raw.close, 0.02, 0.04, carryState?.close ?? 0);
  return {
    fps: raw.fps,
    n,
    duration: raw.duration,
    jaw: j.out,
    round: r.out,
    wide: w.out,
    close: c.out,
    endState: { jaw: j.endY, round: r.endY, wide: w.endY, close: c.endY }
  };
}

const BLINK_LEN = 0.16;
export function blinkSchedule(seed = 7, horizon = 120) {
  let r = seed >>> 0;
  const rnd = () => (r = (r * 1664525 + 1013904223) >>> 0) / 4294967296;
  const out = [];
  let t = 0.6 + rnd() * 1.4;
  while (t + BLINK_LEN < horizon - 0.05) {
    out.push(t);
    t += 2.2 + rnd() * 3.3;
  }
  return out;
}

export class LipSyncFace {
  constructor(skel, { track = null, gains = {}, lead = 0.05, blink = null, blinkTimeOffset = 0 } = {}) {
    this.jawSpec = skel.faceSpecs.get('FACIAL_C_Jaw') || null;
    this.ok = !!this.jawSpec;
    this.pivot = this.ok ? this.jawSpec.p0 : [0, 0, 0];
    this.jawRot = skel.faceGroups.jawRot;
    this.follow = skel.faceGroups.follow;
    this.upper = skel.faceGroups.upper;
    this.upperSkin = skel.faceGroups.upperSkin;
    this.lower = skel.faceGroups.lower;
    this.lowerSkin = skel.faceGroups.lowerSkin;
    this.corners = skel.faceGroups.corners;
    this.cheeks = skel.faceGroups.cheeks;
    this.lidUpper = skel.faceGroups.lidUpper;
    this.lidLower = skel.faceGroups.lidLower;
    this.blinkTimes = blink ? blinkSchedule(7, blink.horizon ?? 120) : [];
    this.blinkAmp = blink?.amount ?? 1;
    this.blinkTimeOffset = blinkTimeOffset;
    this.jawMax = 0.26;
    this.gains = { jaw: 1, lips: 1, ...gains };
    this.track = track;
    this.lead = lead;
    this.out = new Map();
    this.params = { jaw: 0, round: 0, wide: 0, close: 0 };
  }

  paramsAt(t) {
    const tr = this.track;
    const P = this.params;
    if (!tr) {
      P.jaw = P.round = P.wide = P.close = 0;
      return P;
    }
    let x = (t + this.lead) * tr.fps;
    x = x < 0 ? 0 : x > tr.n - 1 ? tr.n - 1 : x;
    const i0 = Math.floor(x);
    const i1 = Math.min(tr.n - 1, i0 + 1);
    const f = x - i0;
    for (const k of ['jaw', 'round', 'wide', 'close']) P[k] = tr[k][i0] * (1 - f) + tr[k][i1] * f;
    return P;
  }

  setFrame(t) {
    const P = this.paramsAt(t);
    const g = this.gains;
    const out = this.out;
    out.clear();
    if (!this.ok) return;
    const J = _clamp01(P.jaw) * g.jaw;
    const p = _clamp01(P.round) * g.lips;
    const w = _clamp01(P.wide) * g.lips;
    const c = _clamp01(P.close);
    const th = J * this.jawMax;
    const X = [1, 0, 0];
    const rotAbout = (s, R) => _qmul(_qconj(s.Pq), _qmul(R, _qmul(s.Pq, s.q0)));
    const loc = (s, d) => _qrot(_qconj(s.Pq), d);
    const move = (s, d) => out.set(s.name, { q: s.q0, t: _add(s.t0, loc(s, d)) });
    const R = _qaxis(X, th);

    for (const s of this.jawRot) out.set(s.name, { q: rotAbout(s, R), t: s.t0 });
    for (const { s, k } of this.follow) {
      const Rk = _qaxis(X, th * k);
      const rel = _sub(s.p0, this.pivot);
      const d = _sub(_qrot(Rk, rel), rel);
      out.set(s.name, { q: rotAbout(s, Rk), t: _add(s.t0, loc(s, d)) });
    }
    const upperD = s => [s.side * (-0.003 * p + 0.003 * w), 0.002 * J - 0.0015 * c, 0.007 * p - 0.0015 * w];
    for (const s of this.upper) move(s, upperD(s));
    for (const s of this.upperSkin) {
      const d = upperD(s);
      move(s, [d[0] * 0.6, d[1] * 0.6, d[2] * 0.6]);
    }
    const lowerD = s => [s.side * (-0.002 * p), 0.0015 * c, 0.008 * p];
    for (const s of this.lower) move(s, lowerD(s));
    for (const s of this.lowerSkin) {
      const d = lowerD(s);
      move(s, [d[0] * 0.5, d[1] * 0.5, d[2] * 0.5]);
    }
    for (const s of this.corners) {
      move(s, [s.side * (-0.011 * p + 0.007 * w), -0.004 * J + 0.002 * w, 0.01 * p - 0.003 * J - 0.002 * w]);
    }
    for (const s of this.cheeks) {
      move(s, [s.side * (-0.004 * p + 0.004 * w), -0.004 * J + 0.002 * w, 0.003 * p]);
    }
    const b = this.blinkAt(t + this.blinkTimeOffset) * this.blinkAmp;
    if (b > 0) {
      for (const s of this.lidUpper) move(s, [0, -0.007 * b, 0]);
      for (const s of this.lidLower) move(s, [0, 0.002 * b, 0]);
    }
  }

  blinkAt(t) {
    const wrapped = t % 115;
    for (const t0 of this.blinkTimes) {
      if (wrapped < t0) break;
      const u = (wrapped - t0) / BLINK_LEN;
      if (u < 1) return Math.sin(Math.PI * u);
    }
    return 0;
  }

  pose(name) {
    return this.out.get(name) || null;
  }
}

// ============================================================================
// 2. SKELETON PARSER WITH PRECOMPUTED ANATOMICAL BASIS & FACE SPECS
// ============================================================================

function parseSkeletonData(skeletonBuffer) {
  const { json, bin } = readGlb(skeletonBuffer);
  const nodes = json.nodes;
  if (!json.skins?.[0]?.joints?.length) throw new Error('Skeleton GLB has no skin joints.');
  if (!nodes.some(n => n.name === 'FACIAL_C_Jaw')) throw new Error('Skeleton GLB is missing FACIAL_C_Jaw.');

  const joints = json.skins[0].joints;
  const jointSet = new Set(joints);
  const tgtParent = new Map();
  for (const j of joints) {
    for (const c of nodes[j].children ?? []) {
      if (jointSet.has(c)) tgtParent.set(c, j);
    }
  }
  const rootNode = joints.find(j => !tgtParent.has(j));
  const tgtOrder = [];
  (function walk(n) {
    tgtOrder.push(n);
    for (const c of nodes[n].children ?? []) {
      if (jointSet.has(c)) walk(c);
    }
  })(rootNode);

  const tgtByName = new Map(joints.map(j => [nodes[j].name, j]));
  const restT = new Map(joints.map(n => [n, new THREE.Vector3(...(nodes[n].translation ?? [0, 0, 0]))]));
  const restQ = new Map(joints.map(n => [n, new THREE.Quaternion(...(nodes[n].rotation ?? [0, 0, 0, 1]))]));

  const nodeLocal = n => new THREE.Matrix4().compose(
    new THREE.Vector3(...(n.translation ?? [0, 0, 0])),
    new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
    new THREE.Vector3(...(n.scale ?? [1, 1, 1]))
  );

  const W0 = new Map();
  for (const n of tgtOrder) {
    const p = tgtParent.get(n);
    W0.set(n, (p === undefined ? new THREE.Matrix4() : W0.get(p).clone()).multiply(nodeLocal(nodes[n])));
  }
  const W0rot = new Map(tgtOrder.map(n => [n, vsQuatOf(W0.get(n))]));
  const W0pos = new Map(tgtOrder.map(n => [n, vsPosOf(W0.get(n))]));

  // Detect exact anatomical basis straight from the skeleton (never hardcode left/right signs!)
  const up = new THREE.Vector3(0, 1, 0);
  const uArmL = W0pos.get(tgtByName.get('upperarm_l'));
  const uArmR = W0pos.get(tgtByName.get('upperarm_r'));
  const left = uArmL && uArmR
    ? uArmL.clone().sub(uArmR).projectOnPlane(up).normalize()
    : new THREE.Vector3(1, 0, 0);
  const right = left.clone().negate();

  let fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  const footL = W0pos.get(tgtByName.get('foot_l'));
  const ballL = W0pos.get(tgtByName.get('ball_l'));
  const basis = { up, left, right, fwd };

  // Precompute facial bone specs once (avoids re-scanning 441 nodes on every speech chunk!)
  const nNodes = nodes.length;
  const par = new Array(nNodes).fill(-1);
  nodes.forEach((nd, i) => (nd.children || []).forEach(c => { par[c] = i; }));
  const wq = new Array(nNodes);
  const wp = new Array(nNodes);
  const done = new Array(nNodes).fill(false);
  const world = i => {
    if (done[i]) return;
    done[i] = true;
    const nd = nodes[i];
    const q0 = nd.rotation || [0, 0, 0, 1];
    const t0 = nd.translation || [0, 0, 0];
    if (par[i] < 0) {
      wq[i] = q0.slice();
      wp[i] = t0.slice();
      return;
    }
    world(par[i]);
    wq[i] = _qmul(wq[par[i]], q0);
    wp[i] = _add(wp[par[i]], _qrot(wq[par[i]], t0));
  };
  for (let i = 0; i < nNodes; i++) world(i);
  const byName = new Map();
  nodes.forEach((nd, i) => { if (nd.name) byName.set(nd.name, i); });
  const faceSpecs = new Map();
  const spec = name => {
    if (faceSpecs.has(name)) return faceSpecs.get(name);
    const i = byName.get(name);
    if (i === undefined) return null;
    const s = {
      name,
      q0: nodes[i].rotation || [0, 0, 0, 1],
      t0: nodes[i].translation || [0, 0, 0],
      Pq: par[i] >= 0 ? wq[par[i]] : [0, 0, 0, 1],
      p0: wp[i],
      side: name.startsWith('FACIAL_L_') ? 1 : name.startsWith('FACIAL_R_') ? -1 : 0
    };
    faceSpecs.set(name, s);
    return s;
  };
  const G = names => names.map(spec).filter(Boolean);
  const LR = base => [`FACIAL_L_${base}`, `FACIAL_R_${base}`];
  spec('FACIAL_C_Jaw');
  const lidNames = nodes
    .map(nd => nd.name || '')
    .filter(x => /^FACIAL_[LR]_Eyelid(Upper|Lower)/.test(x) && jointSet.has(byName.get(x)));
  const faceGroups = {
    jawRot: G(['FACIAL_C_Jaw', 'FACIAL_C_LowerLipRotation']),
    follow: [
      ...LR('12IPV_UnderChin3').map(s => [s, 1]),
      ...LR('12IPV_UnderChin5').map(s => [s, 1]),
      ...LR('12IPV_UnderChin6').map(s => [s, 1]),
      ...LR('JawBulge').map(s => [s, 0.6]),
      ...LR('Masseter').map(s => [s, 0.4])
    ].map(([s, k]) => ({ s: spec(s), k })).filter(o => o.s),
    upper: G(['FACIAL_C_LipUpper', ...LR('LipUpper'), ...LR('LipUpperOuter')]),
    upperSkin: G(['FACIAL_C_12IPV_LipUpperSkin1', 'FACIAL_C_12IPV_LipUpperSkin2', ...LR('12IPV_LipUpperSkin')]),
    lower: G(['FACIAL_C_MouthLower']),
    lowerSkin: G(['FACIAL_C_12IPV_LipLowerSkin1', ...LR('12IPV_LipLowerSkin'), ...LR('12IPV_LipLowerOuterSkin1')]),
    corners: G(LR('LipCorner')),
    cheeks: G([...LR('CheekLower'), ...LR('NasolabialBulge')]),
    lidUpper: G(lidNames.filter(x => /Upper/.test(x))),
    lidLower: G(lidNames.filter(x => /Lower/.test(x)))
  };

  return { json, bin, nodes, joints, tgtParent, rootNode, tgtOrder, tgtByName, restT, restQ, W0, W0rot, W0pos, basis, faceSpecs, faceGroups };
}

export function retargetFbxToGlb(FBXLoaderCls, skeletonBuffer, fbxBuffer) {
  const skel = parseSkeletonData(skeletonBuffer);
  const fbx = new FBXLoaderCls().parse(fbxBuffer, '');
  fbx.updateMatrixWorld(true);
  const clip = fbx.animations[0];
  if (!clip) throw new Error('FBX contains no animation clip');

  const srcBones = [];
  fbx.traverse(o => { if (o.isBone) srcBones.push(o); });
  const srcIdx = new Map(srcBones.map((b, i) => [vsShort(b.name), i]));
  const hipsI = srcIdx.get('Hips');
  if (hipsI === undefined) throw new Error('No mixamorig:Hips bone in FBX');

  const srcBase = srcBones[hipsI].parent ? srcBones[hipsI].parent.matrixWorld.clone() : new THREE.Matrix4();
  const srcRest = srcBones.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() }));
  const interps = new Map();
  let times = null;
  let fallbackTimes = null;

  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.');
    if (dot < 0) continue;
    const bn = tr.name.slice(0, dot);
    const prop = tr.name.slice(dot + 1);
    const i = srcIdx.get(vsShort(bn));
    if (i === undefined || (prop !== 'position' && prop !== 'quaternion')) continue;
    interps.set(`${i}.${prop}`, tr.createInterpolant());
    if (i === hipsI && prop === 'position') times = Array.from(tr.times);
    if (!fallbackTimes || tr.times.length > fallbackTimes.length) fallbackTimes = Array.from(tr.times);
  }
  if (!times) times = fallbackTimes;
  if (!times || !times.length) throw new Error('FBX animation has no keyframe times');

  const fbxT0 = times[0];
  const fbxDuration = times[times.length - 1] - fbxT0;
  const srcLocals = t => srcBones.map((_, i) => {
    let p = srcRest[i].p;
    let q = srcRest[i].q;
    const pI = interps.get(`${i}.position`);
    const qI = interps.get(`${i}.quaternion`);
    if (pI) {
      const v = pI.evaluate(t);
      p = new THREE.Vector3(v[0], v[1], v[2]);
    }
    if (qI) {
      const v = qI.evaluate(t);
      q = new THREE.Quaternion(v[0], v[1], v[2], v[3]);
    }
    return { p, q };
  });

  const srcWorlds = locals => {
    const W = new Array(srcBones.length);
    for (let i = 0; i < srcBones.length; i++) {
      const b = srcBones[i];
      const pIdx = b.parent && b.parent.isBone ? srcBones.indexOf(b.parent) : -1;
      W[i] = (pIdx >= 0 ? W[pIdx] : srcBase).clone().multiply(new THREE.Matrix4().compose(locals[i].p, locals[i].q, VSPLAT_ONE));
    }
    return W;
  };
  const srcRestW = srcWorlds(srcRest);
  const srcRestPos = i => vsPosOf(srcRestW[i]);
  const tgtRestPos = n => skel.W0pos.get(n).clone();
  const tPos = name => tgtRestPos(skel.tgtByName.get(name));
  const sPos = name => srcRestPos(srcIdx.get(name));

  const anatomyBasis = (up, lat) => {
    const u = up.clone().normalize();
    const l = lat.clone().sub(u.clone().multiplyScalar(lat.dot(u))).normalize();
    const f = new THREE.Vector3().crossVectors(l, u).normalize();
    return new THREE.Matrix4().makeBasis(l, u, f);
  };
  const Ms = anatomyBasis(sPos('Head').sub(sPos('Hips')), sPos('LeftArm').sub(sPos('RightArm')));
  const Mt = anatomyBasis(tPos('head').sub(tPos('pelvis')), tPos('upperarm_l').sub(tPos('upperarm_r')));
  const B = new THREE.Matrix4().multiplyMatrices(Mt, Ms.clone().transpose());
  const qB = vsQuatOf(B);
  const qBinv = qB.clone().invert();
  const scale = tPos('pelvis').distanceTo(tPos('foot_l')) / sPos('Hips').distanceTo(sPos('LeftFoot'));

  const pairs = [];
  for (const [sName, tName] of Object.entries(VSPLAT_MAP)) {
    const s = srcIdx.get(sName);
    const t = skel.tgtByName.get(tName);
    if (s !== undefined && t !== undefined) pairs.push({ s, t, sName });
  }
  const srcOfTgt = new Map(pairs.map(p => [p.t, p.s]));
  const isDescendant = (m, n) => {
    for (let p = skel.tgtParent.get(m); p !== undefined; p = skel.tgtParent.get(p)) if (p === n) return true;
    return false;
  };
  const childInfo = new Map();
  for (const { s, t, sName } of pairs) {
    const cands = srcBones[s].children
      .filter(c => c.isBone && VSPLAT_MAP[vsShort(c.name)] !== undefined
        && skel.tgtByName.has(VSPLAT_MAP[vsShort(c.name)])
        && isDescendant(skel.tgtByName.get(VSPLAT_MAP[vsShort(c.name)]), t))
      .map(c => srcBones.indexOf(c));
    if (!cands.length) continue;
    const ci = cands.find(i => vsShort(srcBones[i].name) === VSPLAT_PREFER_CHILD[sName]) ?? cands[0];
    const u0 = srcRestPos(ci).sub(srcRestPos(s)).normalize().applyQuaternion(qB);
    const t0 = tgtRestPos(skel.tgtByName.get(VSPLAT_MAP[vsShort(srcBones[ci].name)])).sub(tgtRestPos(t)).normalize();
    childInfo.set(t, { sChild: ci, u0, t0 });
  }

  return { times, fbxT0, fbxDuration, hipsI, srcLocals, srcWorlds, srcRestW, qB, qBinv, scale, srcOfTgt, childInfo };
}

// ============================================================================
// 3. HIERARCHICAL POSE SOLVER + ANATOMICAL 2-BONE ARM IK (NO TWISTING!)
// ============================================================================

const IDENTITY_Q = new THREE.Quaternion();

function computeFK(skel, localQ, localT) {
  const Wpos = new Map();
  const Wrot = new Map();
  for (const n of skel.tgtOrder) {
    const p = skel.tgtParent.get(n);
    if (p === undefined) {
      Wpos.set(n, localT.get(n).clone());
      Wrot.set(n, localQ.get(n).clone());
    } else {
      const pr = Wrot.get(p);
      Wpos.set(n, Wpos.get(p).clone().add(localT.get(n).clone().applyQuaternion(pr)));
      Wrot.set(n, pr.clone().multiply(localQ.get(n)));
    }
  }
  return { Wpos, Wrot };
}

/**
 * Sets a joint's WORLD orientation by applying the required local delta to `localQ`
 * so that ALL child bones (forearms, hands, fingers, head, face) follow hierarchically!
 */
function rotateJointToWorldDelta(skel, localQ, localT, node, worldDeltaQ) {
  if (node === undefined) return;
  const p = skel.tgtParent.get(node);
  const fk = computeFK(skel, localQ, localT);
  const curWorldQ = fk.Wrot.get(node);
  const targetWorldQ = worldDeltaQ.clone().multiply(curWorldQ);
  const parentWorldQ = p !== undefined ? fk.Wrot.get(p) : IDENTITY_Q;
  localQ.set(node, parentWorldQ.clone().invert().multiply(targetWorldQ));
}

function aimBoneWorld(skel, localQ, localT, parentNode, childNode, targetWorldDir, weight = 1) {
  if (parentNode === undefined || childNode === undefined || weight <= 0.005) return;
  const fk = computeFK(skel, localQ, localT);
  const pPos = fk.Wpos.get(parentNode);
  const cPos = fk.Wpos.get(childNode);
  const curDir = cPos.clone().sub(pPos).normalize();
  const tgtDir = targetWorldDir.clone().normalize();
  if (curDir.lengthSq() < 1e-5 || tgtDir.lengthSq() < 1e-5) return;
  const delta = new THREE.Quaternion().setFromUnitVectors(curDir, tgtDir);
  if (weight < 0.999) delta.slerp(IDENTITY_Q, 1 - weight);
  rotateJointToWorldDelta(skel, localQ, localT, parentNode, delta);
}

/**
 * Clean, twist-free analytical 2-bone arm IK operating directly in hierarchical FK space.
 * Always bends elbow naturally DOWN/BACK/OUT using the skeleton's own anatomical basis!
 */
function solveArmIKHierarchical(skel, localQ, localT, sideSuffix, targetLocalPos, weight = 1) {
  if (weight <= 0.01 || !targetLocalPos) return;
  const upperN = skel.tgtByName.get(`upperarm${sideSuffix}`);
  const lowerN = skel.tgtByName.get(`lowerarm${sideSuffix}`);
  const handN = skel.tgtByName.get(`hand${sideSuffix}`);
  if (upperN === undefined || lowerN === undefined || handN === undefined) return;

  const fk = computeFK(skel, localQ, localT);
  const S = fk.Wpos.get(upperN);
  const E = fk.Wpos.get(lowerN);
  const H = fk.Wpos.get(handN);
  const L1 = Math.max(0.05, S.distanceTo(E));
  const L2 = Math.max(0.05, E.distanceTo(H));

  const toT = targetLocalPos.clone().sub(S);
  // never reach behind the back or across the chest
  const { fwd: F, left: Lf } = skel.basis;
  const out = sideSuffix === '_r' ? Lf.clone().negate() : Lf;
  const f0 = toT.dot(F), o0 = toT.dot(out);
  toT.addScaledVector(F, Math.max(f0, 0.3) - f0).addScaledVector(out, Math.max(o0, 0.05) - o0);
  const maxR = (L1 + L2) * 0.96;
  const minR = Math.max(0.08, Math.abs(L1 - L2) + 0.04);
  const d = THREE.MathUtils.clamp(toT.length(), minR, maxR);
  const dir = toT.normalize();

  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const angA = Math.acos(cosA);

  // Natural elbow pole: downward, slightly backward, slightly outward from ribcage
  const sideOut = sideSuffix === '_r' ? skel.basis.right : skel.basis.left;
  const pole = skel.basis.up.clone().multiplyScalar(-0.75)
    .addScaledVector(skel.basis.fwd, -0.52)
    .addScaledVector(sideOut, 0.42)
    .normalize();

  let bendNormal = new THREE.Vector3().crossVectors(dir, pole);
  if (bendNormal.lengthSq() < 1e-4) bendNormal.copy(skel.basis.up);
  bendNormal.normalize();
  const orthoPole = new THREE.Vector3().crossVectors(bendNormal, dir).normalize();

  const desiredUpperDir = dir.clone().multiplyScalar(Math.cos(angA)).addScaledVector(orthoPole, Math.sin(angA)).normalize();
  const desiredElbow = S.clone().addScaledVector(desiredUpperDir, L1);
  const desiredHand = S.clone().addScaledVector(dir, d);
  const desiredLowerDir = desiredHand.clone().sub(desiredElbow).normalize();

  aimBoneWorld(skel, localQ, localT, upperN, lowerN, desiredUpperDir, weight);
  aimBoneWorld(skel, localQ, localT, lowerN, handN, desiredLowerDir, weight);
}

/**
 * Multi-layer hierarchical compositor with smooth pose blending from previous clip!
 */
function liveMotion(skel, Q, T, g, t, shR, shL, ikR, ikL) {
  const { up, left, right, fwd } = skel.basis, S = Math.sin;
  const w = S(t * 3.1) * 0.6 + S(t * 1.7 + 1) * 0.4;
  let R = [0.3 + 0.05 * w, 0.12 + 0.08 * S(t * 2.2), -0.2 + 0.09 * w];
  let L = [0.26, 0.1 - 0.06 * S(t * 1.9), -0.27 + 0.07 * S(t * 2.6)];
  if (g === 'ask') R = L = [0.3, 0.23, -0.2 + 0.03 * w];
  if (g === 'draw_air') { R = [0.4, 0.12 + 0.17 * Math.cos(t * 3), -0.02 + 0.17 * S(t * 3)]; L = null; }
  if (g === 'count') R = [0.28, 0.1, 0.02 + 0.06 * Math.max(0, S(t * 6))];
  if (g === 'grab_show') {
    const K = [[0.48, 0.08, -0.3], [0.24, 0, -0.12], [0.45, 0.2, 0], [0.45, 0.2, 0]];
    const p = (t % 4), i = Math.floor(p), u = (p - i) * (p - i) * (3 - 2 * (p - i));
    R = L = K[i].map((v, k) => v + (K[(i + 1) % 4][k] - v) * u);
  }
  const pose = (sfx, side, v, ik) => {
    if (!v || ik >= 0.2) return;
    const [u, l, h] = ['upperarm', 'lowerarm', 'hand'].map(n => skel.tgtByName.get(n + sfx));
    const dir = (f, o, y) => fwd.clone().multiplyScalar(f).addScaledVector(side, o).addScaledVector(up, y).normalize();
    const [f0, o, y] = v;
    aimBoneWorld(skel, Q, T, u, l, dir(0.15 + (f0 - 0.3) * 0.8, 0.22 + o * 0.5, -1), 1);
    aimBoneWorld(skel, Q, T, l, h, dir(0.85, o * 0.9 - 0.05, (y + 0.2) * 2.2), 1);
  };
  pose('_r', right, R, ikR);
  pose('_l', left, L, ikL);
  const turn = (name, axis, ang) => {
    const n = skel.tgtByName.get(name);
    if (n !== undefined) rotateJointToWorldDelta(skel, Q, T, n, new THREE.Quaternion().setFromAxisAngle(axis, ang));
  };
  turn('spine_02', up, 0.07 * S(t * 1.3));
  turn('head', fwd, (g === 'ask' ? 0.12 : 0.04) * S(t * 1.1));
  turn('head', left, 0.05 * S(t * 4.2));
}

function curlFingers(skel, Q, T, sfx) {
  const { up, fwd } = skel.basis;
  const d1 = up.clone().multiplyScalar(-1).addScaledVector(fwd, -0.2).normalize();
  const d2 = fwd.clone().multiplyScalar(-1).addScaledVector(up, -0.3).normalize();
  for (const f of ['middle', 'ring', 'pinky']) {
    const [a, b, c] = [1, 2, 3].map(k => skel.tgtByName.get(`${f}_0${k}${sfx}`));
    if (c === undefined) continue;
    aimBoneWorld(skel, Q, T, a, b, d1, 0.65);
    aimBoneWorld(skel, Q, T, b, c, d2, 0.65);
  }
}

export function buildCombinedClip(skel, {
  fbxCtx = null,
  fbxTimeOffset = 0,
  face = null,
  duration = 2.0,
  fps = 30,
  clipName = 'teacher_clip',
  locomotionSpeed = 0,
  posture = 'stand',
  gesture = 'neutral',
  gestureTimeOffset = 0,
  ikRightLocal = null,
  ikRightWeight = 0,
  ikLeftLocal = null,
  ikLeftWeight = 0,
  gazeLocal = null,
  gazeWeight = 0.85,
  prevEndPose = null, // { rot: Map<node, Quaternion>, trans: Map<node, Vector3> }
  blendInDuration = 0.16
} = {}) {
  const frameTimes = bakeFrameTimes(Math.max(0.16, duration), fps);
  const N = frameTimes.length;
  const rotArr = new Map(skel.joints.map(n => [n, new Float32Array(N * 4)]));
  const transArr = new Map(skel.joints.map(n => [n, new Float32Array(N * 3)]));

  const { up, left, right, fwd } = skel.basis;
  const down = up.clone().negate();

  const pelvisN = skel.tgtByName.get('pelvis');
  const spine2N = skel.tgtByName.get('spine_02');
  const spine3N = skel.tgtByName.get('spine_03');
  const neckN = skel.tgtByName.get('neck_01');
  const headN = skel.tgtByName.get('head');
  const uArmR = skel.tgtByName.get('upperarm_r');
  const lArmR = skel.tgtByName.get('lowerarm_r');
  const handR = skel.tgtByName.get('hand_r');
  const uArmL = skel.tgtByName.get('upperarm_l');
  const lArmL = skel.tgtByName.get('lowerarm_l');
  const handL = skel.tgtByName.get('hand_l');
  const thighL = skel.tgtByName.get('thigh_l');
  const calfL = skel.tgtByName.get('calf_l');
  const thighR = skel.tgtByName.get('thigh_r');
  const calfR = skel.tgtByName.get('calf_r');
  const footL = skel.tgtByName.get('foot_l');
  const footR = skel.tgtByName.get('foot_r');

  let lastHandRight = new THREE.Vector3();
  let lastHandLeft = new THREE.Vector3();
  const endRot = new Map();
  const endTrans = new Map();

  // Compute rest shoulder offsets in local space for natural gesture targets
  const shR0 = uArmR !== undefined ? skel.W0pos.get(uArmR) : new THREE.Vector3(-0.18, 1.4, 0);
  const shL0 = uArmL !== undefined ? skel.W0pos.get(uArmL) : new THREE.Vector3(0.18, 1.4, 0);

  for (let f = 0; f < N; f++) {
    const t = frameTimes[f];
    const gt = t + gestureTimeOffset;

    const localQ = new Map();
    const localT = new Map();
    for (const n of skel.joints) {
      localQ.set(n, skel.restQ.get(n).clone());
      localT.set(n, skel.restT.get(n).clone());
    }

    // ---- LAYER 0: Base Body Pose ----
    if (fbxCtx) {
      const tAbs = t + fbxTimeOffset;
      const tEval = fbxCtx.fbxDuration > 1e-6
        ? fbxCtx.fbxT0 + (tAbs % fbxCtx.fbxDuration)
        : fbxCtx.fbxT0;
      const Ws = fbxCtx.srcWorlds(fbxCtx.srcLocals(tEval));
      const Dt = new Map();
      for (const n of skel.tgtOrder) {
        if (n === skel.rootNode) { Dt.set(n, new THREE.Quaternion()); continue; }
        if (!fbxCtx.srcOfTgt.has(n)) { Dt.set(n, Dt.get(skel.tgtParent.get(n)).clone()); continue; }
        const si = fbxCtx.srcOfTgt.get(n);
        const Ds = vsQuatOf(Ws[si]).multiply(vsQuatOf(fbxCtx.srcRestW[si]).invert());
        const Dfull = fbxCtx.qB.clone().multiply(Ds).multiply(fbxCtx.qBinv);
        const ci = fbxCtx.childInfo.get(n);
        if (!ci) { Dt.set(n, Dfull); continue; }
        const uF = vsPosOf(Ws[ci.sChild]).sub(vsPosOf(Ws[si])).normalize().applyQuaternion(fbxCtx.qB);
        const theta = 2 * Math.atan2(new THREE.Vector3(Dfull.x, Dfull.y, Dfull.z).dot(ci.u0), Dfull.w);
        const twist = new THREE.Quaternion().setFromAxisAngle(ci.t0, theta);
        const swing = new THREE.Quaternion().setFromUnitVectors(ci.t0, uF);
        Dt.set(n, swing.multiply(twist));
      }
      const dy = vsPosOf(Ws[fbxCtx.hipsI])
        .sub(vsPosOf(fbxCtx.srcRestW[fbxCtx.hipsI]))
        .applyQuaternion(fbxCtx.qB)
        .multiplyScalar(fbxCtx.scale).y;
      for (const n of skel.tgtOrder) {
        const wGlb = Dt.get(n).clone().multiply(skel.W0rot.get(n));
        if (n === skel.rootNode) {
          localQ.set(n, new THREE.Quaternion());
          localT.set(n, new THREE.Vector3(0, 0, 0));
        } else if (skel.tgtParent.get(n) === skel.rootNode) {
          localQ.set(n, wGlb);
        } else {
          const p = skel.tgtParent.get(n);
          localQ.set(n, Dt.get(p).clone().multiply(skel.W0rot.get(p)).invert().multiply(wGlb));
        }
        if (n === pelvisN) localT.get(n).y += dy;
      }
    } else {
      // Natural human standing posture with subtle breathing & weight shift
      const breath = Math.sin(gt * Math.PI / 2) * 0.022;
      const sway = Math.sin(gt * Math.PI / 4) * 0.026;
      const qBreath = new THREE.Quaternion().setFromAxisAngle(left, breath);
      const qSway = new THREE.Quaternion().setFromAxisAngle(fwd, sway);
      rotateJointToWorldDelta(skel, localQ, localT, spine2N, qBreath.clone().multiply(qSway));
      rotateJointToWorldDelta(skel, localQ, localT, spine3N, qBreath.clone().slerp(IDENTITY_Q, 0.35));

      // Relax BOTH arms naturally down at sides (detected straight from skeleton rest positions!)
      const relaxUpperR = down.clone().multiplyScalar(0.95).addScaledVector(right, 0.24).addScaledVector(fwd, 0.08);
      const relaxLowerR = down.clone().multiplyScalar(0.86).addScaledVector(right, 0.08).addScaledVector(fwd, 0.45);
      const relaxUpperL = down.clone().multiplyScalar(0.95).addScaledVector(left, 0.24).addScaledVector(fwd, 0.08);
      const relaxLowerL = down.clone().multiplyScalar(0.86).addScaledVector(left, 0.08).addScaledVector(fwd, 0.45);

      aimBoneWorld(skel, localQ, localT, uArmR, lArmR, relaxUpperR, 1);
      aimBoneWorld(skel, localQ, localT, lArmR, handR, relaxLowerR, 1);
      aimBoneWorld(skel, localQ, localT, uArmL, lArmL, relaxUpperL, 1);
      aimBoneWorld(skel, localQ, localT, lArmL, handL, relaxLowerL, 1);

      if (posture === 'walk' || locomotionSpeed > 0.05) {
        const stride = gt * 5.6;
        const amp = Math.min(1, locomotionSpeed * 0.85);
        const legL = Math.sin(stride) * 0.36 * amp;
        const legR = -legL;
        const kneeL = Math.max(0, -Math.cos(stride)) * 0.46 * amp;
        const kneeR = Math.max(0, Math.cos(stride)) * 0.46 * amp;
        rotateJointToWorldDelta(skel, localQ, localT, thighL, new THREE.Quaternion().setFromAxisAngle(left, legL));
        rotateJointToWorldDelta(skel, localQ, localT, calfL, new THREE.Quaternion().setFromAxisAngle(left, -kneeL));
        rotateJointToWorldDelta(skel, localQ, localT, thighR, new THREE.Quaternion().setFromAxisAngle(left, legR));
        rotateJointToWorldDelta(skel, localQ, localT, calfR, new THREE.Quaternion().setFromAxisAngle(left, -kneeR));
        if (pelvisN !== undefined) localT.get(pelvisN).y += Math.abs(Math.sin(stride)) * 0.02 * amp;
      } else if (posture === 'squat') {
        if (pelvisN !== undefined) localT.get(pelvisN).y -= 0.28;
        aimBoneWorld(skel, localQ, localT, thighL, calfL, down.clone().multiplyScalar(0.62).addScaledVector(fwd, 0.78), 1);
        aimBoneWorld(skel, localQ, localT, calfL, footL, down.clone().multiplyScalar(0.8).addScaledVector(fwd, -0.58), 1);
        aimBoneWorld(skel, localQ, localT, thighR, calfR, down.clone().multiplyScalar(0.62).addScaledVector(fwd, 0.78), 1);
        aimBoneWorld(skel, localQ, localT, calfR, footR, down.clone().multiplyScalar(0.8).addScaledVector(fwd, -0.58), 1);
      }
    }

    if (gesture !== 'neutral') liveMotion(skel, localQ, localT, gesture, gt, shR0, shL0, ikRightWeight, ikLeftWeight);
    if (ikRightWeight > 0.2 || gesture === 'draw_air' || gesture === 'count') curlFingers(skel, localQ, localT, '_r');

    // ---- LAYER 2: Explicit Object/Board IK Targets (overrides gesture arm cleanly) ----
    if (ikRightWeight > 0.02 && ikRightLocal) {
      solveArmIKHierarchical(skel, localQ, localT, '_r', ikRightLocal, ikRightWeight);
    }
    if (ikLeftWeight > 0.02 && ikLeftLocal) {
      solveArmIKHierarchical(skel, localQ, localT, '_l', ikLeftLocal, ikLeftWeight);
    }

    // ---- Head & Neck Gaze Tracking (hierarchical so face rides with head!) ----
    if (gazeWeight > 0.02 && gazeLocal && headN !== undefined) {
      const fk = computeFK(skel, localQ, localT);
      const headP = fk.Wpos.get(headN);
      const toGaze = gazeLocal.clone().sub(headP);
      if (toGaze.lengthSq() > 0.02) {
        toGaze.normalize();
        const fwdDot = toGaze.dot(fwd);
        const sideDot = toGaze.dot(left); // + when target is to character's left
        const upDot = THREE.MathUtils.clamp(toGaze.dot(up), -0.65, 0.65);
        const yaw = THREE.MathUtils.clamp(Math.atan2(sideDot, Math.max(0.15, fwdDot)), -0.72, 0.72) * gazeWeight;
        const pitch = THREE.MathUtils.clamp(-Math.asin(upDot), -0.45, 0.45) * gazeWeight;
        const qNeck = new THREE.Quaternion().setFromAxisAngle(up, yaw * 0.38)
          .multiply(new THREE.Quaternion().setFromAxisAngle(left, pitch * 0.35));
        const qHead = new THREE.Quaternion().setFromAxisAngle(up, yaw * 0.62)
          .multiply(new THREE.Quaternion().setFromAxisAngle(left, pitch * 0.65));
        rotateJointToWorldDelta(skel, localQ, localT, neckN, qNeck);
        rotateJointToWorldDelta(skel, localQ, localT, headN, qHead);
      }
    }

    // ---- Smooth Transition Blend from Previous Clip's Final Pose (kills stop-motion snaps!) ----
    if (prevEndPose && blendInDuration > 0 && t < blendInDuration) {
      const u = THREE.MathUtils.clamp(t / blendInDuration, 0, 1);
      const smooth = u * u * (3 - 2 * u);
      for (const n of skel.joints) {
        const pq = prevEndPose.rot.get(n);
        if (pq) localQ.get(n).slerpQuaternions(pq, localQ.get(n), smooth);
        const pt = prevEndPose.trans.get(n);
        if (pt) localT.get(n).lerpVectors(pt, localT.get(n), smooth);
      }
    }

    // ---- Save final body pose (before face override) for seamless handoff to next clip ----
    if (f === N - 1) {
      const fkEnd = computeFK(skel, localQ, localT);
      if (handR !== undefined && fkEnd.Wpos.get(handR)) lastHandRight.copy(fkEnd.Wpos.get(handR));
      if (handL !== undefined && fkEnd.Wpos.get(handL)) lastHandLeft.copy(fkEnd.Wpos.get(handL));
      for (const n of skel.joints) {
        endRot.set(n, localQ.get(n).clone());
        endTrans.set(n, localT.get(n).clone());
      }
    }

    // ---- Write body tracks ----
    for (const n of skel.joints) {
      const q = localQ.get(n);
      const tr = localT.get(n);
      rotArr.get(n).set([q.x, q.y, q.z, q.w], f * 4);
      transArr.get(n).set([tr.x, tr.y, tr.z], f * 3);
    }

    // ---- LAYER 3: Facial Lip-Sync + Automatic Blinking ----
    if (face) {
      face.setFrame(t);
      for (const n of skel.joints) {
        const o = face.pose(skel.nodes[n].name);
        if (o) {
          rotArr.get(n).set(o.q, f * 4);
          transArr.get(n).set(o.t, f * 3);
        }
      }
    }
  }

  const clipGlb = writeClipGlbFast(skel, rotArr, transArr, frameTimes, clipName);
  return { clipGlb, lastHandRight, lastHandLeft, endPose: { rot: endRot, trans: endTrans } };
}

// ============================================================================
// 4. TEACHER EMBODIMENT CONTROLLER (Live Head/Body Tracking + Smooth Streaming)
// ============================================================================

export class TeacherController {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.repoBaseUrl = (options.repoBaseUrl || './').replace(/\/?$/, '/');
    this.skeletonPath = options.skeletonPath || 'models/skeleton.glb';
    this.onStatus = options.onStatus || (() => {});
    this.onError = options.onError || (e => console.error(e));

    this.root = new THREE.Group();
    this.root.name = 'teacher_root';
    this.root.position.set(-0.65, 0, -2.05);
    this.scene.add(this.root);

    this.rightHandAnchor = new THREE.Object3D();
    this.rightHandAnchor.position.set(-0.22, 1.05, 0.28);
    this.leftHandAnchor = new THREE.Object3D();
    this.leftHandAnchor.position.set(0.22, 1.05, 0.28);
    this.headAnchor = new THREE.Object3D();
    this.headAnchor.position.set(0, 1.56, 0);
    this.root.add(this.rightHandAnchor, this.leftHandAnchor, this.headAnchor);

    this.skeletonBytes = null;
    this.skelData = null;
    this.vsplatModel = null;
    this.skeletonProxy = null;
    this.fbxLoaderClass = null;
    this.activeFbx = null;
    this.clipLoader = new SplatClipLoader();

    // Animation & embodiment state
    this.blinkEnabled = true;
    this.lipSyncSettings = { jaw: 1.0, lips: 1.0, lead: 0.05, smooth: 1.0 };
    this.posture = 'stand';
    this.gesture = 'neutral';
    this.gesturePool = ['explain_open', 'raise_finger', 'present_demo', 'compare_hands', 'nod_yes'];
    this.lastGesture = '';
    this.gestureTimer = 0;
    this.bodyClock = 0;
    this.blinkClock = 0;

    // Smooth continuous pose state
    this.ikRightWorld = null;
    this.ikRightWeight = 0;
    this.ikLeftWorld = null;
    this.ikLeftWeight = 0;
    this.gazeWorld = new THREE.Vector3(0, 1.48, 1.15);
    this.gazeWeight = 0.9;
    this.studentHeadWorld = new THREE.Vector3(0, 1.48, 1.15);

    // Focus lock: 'student' | 'board' | 'object'
    this.focusMode = 'student';
    this.focusTimer = 0;
    this.targetYaw = 0;

    // Locomotion state
    this.walkTarget = null;
    this.walkEndLookAt = null;
    this.walkSpeed = 1.15;
    this.isWalking = false;

    // Continuous clip handoff state (prevents stop-motion!)
    this._lastEndPose = null;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._idleRefreshTimer = 0;
    this._clipRebuildNeeded = false;
    this._isRebuildingClip = false;

    // Audio / Streaming Lip-Sync state
    this.audioCtx = null;
    this.isSpeaking = false;
    this._speechSessionId = 0;
    this._pcmStreamSampleRate = 24000;
    this._pcmBufferQueue = [];
    this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = false;
    this._streamNextPlayTime = 0;
    this._activeSources = [];
    this._visualClipQueue = [];
    this._currentVisualClip = null;
    this._fileAudio = null;
    this._fileAudioUrl = null;
    this._idleClip = null;
  }

  async _ensureAudioCtx() {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AC();
    }
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  async _getFBXLoader() {
    if (!this.fbxLoaderClass) {
      this.fbxLoaderClass = (await import('three/addons/loaders/FBXLoader.js')).FBXLoader;
    }
    return this.fbxLoaderClass;
  }

  async loadSkeletonFromRepo(customUrl = null) {
    const url = customUrl || (this.repoBaseUrl + this.skeletonPath);
    this.onStatus(`Loading skeleton from ${url}…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch skeleton.glb (${res.status}) at ${url}`);
    return this.loadSkeletonBytes(await res.arrayBuffer(), url);
  }

  loadSkeletonBytes(arrayBuffer, label = 'skeleton.glb') {
    this.skeletonBytes = arrayBuffer;
    this.skelData = parseSkeletonData(arrayBuffer);
    this._lastEndPose = null;
    if (!this.vsplatModel) this._buildSkeletonProxyVisual();
    this._clipRebuildNeeded = true;
    this.onStatus(`Skeleton loaded (${this.skelData.joints.length} joints) from ${label}.`);
    this.refreshIdleClip().catch(e => this.onError(e));
    return this.skelData;
  }

  _buildSkeletonProxyVisual() {
    if (this.skeletonProxy) {
      this.root.remove(this.skeletonProxy);
      this.skeletonProxy.traverse(n => { n.geometry?.dispose?.(); n.material?.dispose?.(); });
    }
    if (!this.skelData) return;
    const proxy = new THREE.Group();
    const boneMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.45 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.4 });
    const headPos = this.skelData.W0pos.get(this.skelData.tgtByName.get('head')) || new THREE.Vector3(0, 1.56, 0);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.44, 6, 12), boneMat);
    torso.position.set(0, 1.18, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), headMat);
    head.position.copy(headPos);
    proxy.add(torso, head);
    this.skeletonProxy = proxy;
    this.root.add(proxy);
  }

  async loadVsplatFromUrl(url) {
    this.onStatus(`Fetching VSplat teacher from ${url}…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`VSplat fetch failed (${res.status}) at ${url}`);
    return this.loadVsplatFromBytes(await res.arrayBuffer(), url);
  }

  async loadVsplatFromBytes(bytes, label = 'teacher.vsplat') {
    this.onStatus(`Loading VSplat character ${label}…`);
    const model = await new VSplatLoader().parseAsync(bytes.slice(0));
    model.renderOrder = 15;
    model.frustumCulled = false;
    model.traverse(n => {
      n.userData.isVsplat = true;
      n.frustumCulled = false;
      n.renderOrder = 15;
      const ms = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
      for (const m of ms) {
        m.fog = false;
        m.depthWrite = false;
        m.depthTest = false;
      }
    });
    if (this.vsplatModel) {
      try { this.vsplatModel.stop?.(); } catch {}
      this.root.remove(this.vsplatModel);
    }
    if (this.skeletonProxy) {
      this.root.remove(this.skeletonProxy);
      this.skeletonProxy = null;
    }
    this.vsplatModel = model;
    this.root.add(model);
    this._lastEndPose = null;
    this.onStatus(`VSplat teacher loaded: ${label}`);
    await this.refreshIdleClip();
    return model;
  }

  async loadMixamoFbxFromBytes(bytes, name = 'animation.fbx') {
    if (!this.skeletonBytes) throw new Error('Skeleton GLB must be loaded first.');
    const Loader = await this._getFBXLoader();
    this.activeFbx = { name, bytes, ctx: retargetFbxToGlb(Loader, this.skeletonBytes, bytes) };
    this._clipRebuildNeeded = true;
    await this.refreshIdleClip();
    this.onStatus(`Mixamo FBX retargeted: ${name}`);
  }

  _worldToLocal(worldPos) {
    if (!worldPos) return null;
    this.root.updateMatrixWorld(true);
    return this.root.worldToLocal(worldPos.clone());
  }

  _playClip(clip, { loop = true, startTime = 0 } = {}) {
    if (!this.vsplatModel) return;
    if (clip) {
      try { this.vsplatModel.play(clip, { loop }); } catch { this.vsplatModel.play(clip); }
      this.vsplatModel.paused = false;
      if (typeof this.vsplatModel.time === 'number') this.vsplatModel.time = startTime;
      this.vsplatModel.update?.(0);
    } else {
      try { this.vsplatModel.stop?.(); } catch {}
      this.vsplatModel.paused = true;
    }
  }

  async _bakeCompositedClip({ track = null, duration = 2.4, fps = 30, clipName = 'teacher_clip', blendIn = 0.16 } = {}) {
    if (!this.skelData) return null;
    const face = new LipSyncFace(this.skelData, {
      track,
      gains: { jaw: this.lipSyncSettings.jaw, lips: this.lipSyncSettings.lips },
      lead: this.lipSyncSettings.lead,
      blink: this.blinkEnabled ? { amount: 1, horizon: 120 } : null,
      blinkTimeOffset: this.blinkClock
    });

    const res = buildCombinedClip(this.skelData, {
      fbxCtx: null,
      fbxTimeOffset: this.bodyClock,
      face,
      duration,
      fps,
      clipName,
      locomotionSpeed: this.isWalking ? this.walkSpeed : 0,
      posture: this.isWalking ? 'walk' : this.posture,
      gesture: this.gesture,
      gestureTimeOffset: track ? (this._motionT || 0) : 0,
      ikRightLocal: this._worldToLocal(this.ikRightWorld),
      ikRightWeight: this.ikRightWeight,
      ikLeftLocal: this._worldToLocal(this.ikLeftWorld),
      ikLeftWeight: this.ikLeftWeight,
      gazeLocal: this._worldToLocal(this.gazeWorld),
      gazeWeight: this.gazeWeight,
      prevEndPose: this._lastEndPose,
      blendInDuration: this._lastEndPose ? Math.min(0.45, duration * 0.7) : 0
    });

    this._lastEndPose = res.endPose;
    if (track) this._motionT = (this._motionT || 0) + duration - 0.04;
    if (res.lastHandRight.lengthSq() > 0.001) (this._handR ||= new THREE.Vector3()).copy(res.lastHandRight);
    if (res.lastHandLeft.lengthSq() > 0.001) (this._handL ||= new THREE.Vector3()).copy(res.lastHandLeft);
    return await this.clipLoader.parseAsync(res.clipGlb);
  }

  async refreshIdleClip() {
    if (!this.vsplatModel || !this.skelData || this._isRebuildingClip) return;
    this._isRebuildingClip = true;
    try {
      const dur = this.isWalking ? 1.15 : 8;
      const clip = await this._bakeCompositedClip({
        track: null,
        duration: dur,
        fps: 30,
        clipName: this.isWalking ? 'teacher_walk' : 'teacher_idle',
        blendIn: 0.18
      });
      this._idleClip = clip;
      if (!this.isSpeaking) {
        this._playClip(clip, { loop: !this.activeFbx && !this.isWalking ? true : true, startTime: 0 });
      }
      this._clipRebuildNeeded = false;
    } finally {
      this._isRebuildingClip = false;
    }
  }

  // ---- Focus, Gaze, Turn & Embodiment Actions ----

  setGesture(name = 'auto') {
    if (name === 'auto') {
      const choices = ['explain', 'ask', 'draw_air', 'count', 'grab_show'].filter(g => g !== this.lastGesture);
      name = choices[Math.floor(Math.random() * choices.length)] || 'explain_open';
    }
    this.lastGesture = name;
    this.gesture = name;
    this.gestureTimer = 3.2;
    this._clipRebuildNeeded = true;
  }

  setPosture(posture = 'stand') {
    this.posture = posture;
    this._clipRebuildNeeded = true;
  }

  focusBoard(boardWorldPos, duration = 4.5, hand = 'right') {
    const p = boardWorldPos?.clone ? boardWorldPos.clone() : new THREE.Vector3(...boardWorldPos);
    this.focusMode = 'board';
    this.focusTimer = duration;
    this.gazeWorld.copy(p);
    this.faceToward(this.studentHeadWorld.clone().lerp(p, 0.25), false);
    const side = this.skelData?.basis?.left;
    if (side) hand = this._worldToLocal(p).dot(side) > 0 ? 'left' : 'right';
    this.clearIK('both');
    this.pointAt(p, hand, duration);
    this._clipRebuildNeeded = true;
  }

  pointAt(worldPos, hand = 'right', focusDuration = 3.5) {
    const p = worldPos?.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    if (hand === 'left') {
      this.ikLeftWorld = p;
      this.ikLeftWeight = 0.94;
    } else {
      this.ikRightWorld = p;
      this.ikRightWeight = 0.94;
    }
    this.gazeWorld.copy(p);
    if (this.focusMode !== 'board') {
      this.focusMode = 'object';
      this.focusTimer = focusDuration;
    }
    this._clipRebuildNeeded = true;
  }

  clearIK(hand = 'both') {
    if (hand === 'right' || hand === 'both') this.ikRightWeight = 0;
    if (hand === 'left' || hand === 'both') this.ikLeftWeight = 0;
    if (this.focusMode === 'object') this.focusMode = 'student';
    this._clipRebuildNeeded = true;
  }

  lookAt(worldPos) {
    if (!worldPos) return;
    this.gazeWorld.copy(worldPos);
    this._clipRebuildNeeded = true;
  }

  yawFix() {
    const f = this.skelData?.basis?.fwd;
    return (f ? -Math.atan2(f.x, f.z) : 0) + (this.userYaw || 0);
  }

  faceToward(worldPos, immediate = false) {
    const p = worldPos?.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    const dx = p.x - this.root.position.x;
    const dz = p.z - this.root.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.targetYaw = Math.atan2(dx, dz) + this.yawFix();
      if (immediate) this.root.rotation.y = this.targetYaw;
    }
  }

  walkTo(worldPos, { lookAtPos = null, speed = 1.15 } = {}) {
    const target = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    target.y = 0;
    if (this.root.position.distanceTo(target) < 0.14) {
      if (lookAtPos) this.faceToward(lookAtPos, false);
      return;
    }
    this.walkTarget = target;
    this.walkEndLookAt = lookAtPos ? (lookAtPos.clone ? lookAtPos.clone() : new THREE.Vector3(...lookAtPos)) : null;
    this.walkSpeed = speed;
    this.isWalking = true;
    this.posture = 'walk';
    this._clipRebuildNeeded = true;
  }

  getHandWorldPosition(hand = 'right', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return (hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor).getWorldPosition(out);
  }

  getHandAnchor(hand = 'right') {
    return hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
  }

  // ---- Smooth Streaming Audio + Continuous Lip-Sync ----

  async startStreamingSpeech(sampleRate = 24000) {
    const ctx = await this._ensureAudioCtx();
    this._speechSessionId++;
    this._pcmStreamSampleRate = sampleRate;
    this._pcmBufferQueue = [];
    this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = false;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._visualClipQueue = [];
    this._currentVisualClip = null;
    this._streamNextPlayTime = ctx.currentTime + 0.04;
    this.isSpeaking = true;
    if (this.gesture === 'neutral') this.setGesture('explain_open');
    return this._speechSessionId;
  }

  async pushSpeechChunk(float32Samples, sessionId = this._speechSessionId) {
    if (sessionId !== this._speechSessionId || !float32Samples?.length) return;
    const ctx = await this._ensureAudioCtx();

    const buf = ctx.createBuffer(1, float32Samples.length, this._pcmStreamSampleRate);
    buf.getChannelData(0).set(float32Samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.015, this._streamNextPlayTime);
    src.start(startAt);
    this._streamNextPlayTime = startAt + buf.duration;
    this._activeSources.push(src);
    src.onended = () => {
      const idx = this._activeSources.indexOf(src);
      if (idx >= 0) this._activeSources.splice(idx, 1);
    };

    const segStartAudioTime = startAt - this._pcmQueuedSamples / this._pcmStreamSampleRate;
    this._pcmBufferQueue.push({ samples: float32Samples, startAudioTime: segStartAudioTime });
    this._pcmQueuedSamples += float32Samples.length;

    // Fast first chunk (0.36s), then smooth continuous segments (1.25s) to prevent stop-motion swaps!
    const thresholdSamples = this._streamFirstChunkSent
      ? Math.round(this._pcmStreamSampleRate * 1.25)
      : Math.round(this._pcmStreamSampleRate * 0.36);

    if (this._pcmQueuedSamples >= thresholdSamples) {
      await this._flushVisualSpeechSegment(sessionId);
    }
  }

  async finishStreamingSpeech(sessionId = this._speechSessionId) {
    if (sessionId !== this._speechSessionId) return;
    if (this._pcmQueuedSamples > 0) await this._flushVisualSpeechSegment(sessionId);
  }

  async _flushVisualSpeechSegment(sessionId) {
    if (!this._pcmBufferQueue.length || sessionId !== this._speechSessionId) return;
    const segAudioStart = this._pcmBufferQueue[0].startAudioTime;
    const merged = new Float32Array(this._pcmQueuedSamples);
    let offset = 0;
    for (const item of this._pcmBufferQueue) {
      merged.set(item.samples, offset);
      offset += item.samples.length;
    }
    this._pcmBufferQueue = [];
    this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = true;

    const raw = analyzeSpeech(merged, this._pcmStreamSampleRate);
    const track = buildTrack(raw, {
      smooth: this.lipSyncSettings.smooth,
      carryState: this._faceCarryState
    });
    this._faceCarryState = track.endState;

    const dur = raw.duration + 0.04;
    const clip = await this._bakeCompositedClip({
      track,
      duration: dur,
      fps: 30,
      clipName: 'gemini_live_speech',
      blendIn: 0.14
    });
    if (sessionId !== this._speechSessionId || !clip) return;

    this._visualClipQueue.push({ clip, startAudioTime: segAudioStart, duration: dur });
  }

  interruptSpeech() {
    this._speechSessionId++;
    for (const src of this._activeSources) {
      try { src.stop(); } catch {}
    }
    this._activeSources = [];
    this._pcmBufferQueue = [];
    this._pcmQueuedSamples = 0;
    this._visualClipQueue = [];
    this._currentVisualClip = null;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };

    if (this._fileAudio) {
      this._fileAudio.pause();
      this._fileAudio.currentTime = 0;
      this._fileAudio = null;
    }
    this.isSpeaking = false;
    this.gesture = 'neutral';
    this._clipRebuildNeeded = true;
  }

  async speakAudioFile(fileOrBlob) {
    this.interruptSpeech();
    const ctx = await this._ensureAudioCtx();
    const decoded = await ctx.decodeAudioData((await fileOrBlob.arrayBuffer()).slice(0));
    const n = decoded.length;
    const mono = new Float32Array(n);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += ch[i] / decoded.numberOfChannels;
    }
    const raw = analyzeSpeech(mono, decoded.sampleRate);
    const track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth });
    const clip = await this._bakeCompositedClip({
      track,
      duration: raw.duration + 0.3,
      fps: raw.duration > 40 ? 22 : 30,
      clipName: 'file_speech_lipsync',
      blendIn: 0.14
    });
    if (this._fileAudioUrl) URL.revokeObjectURL(this._fileAudioUrl);
    this._fileAudioUrl = URL.createObjectURL(fileOrBlob);
    const audio = new Audio(this._fileAudioUrl);
    audio.preload = 'auto';
    this._fileAudio = audio;
    this.isSpeaking = true;
    this._playClip(clip, { loop: false, startTime: 0 });
    await audio.play();
  }

  update(dt, elapsed, studentHeadWorld = null) {
    const safeDt = Math.min(dt, 0.05);
    this.bodyClock += safeDt;
    const k = 1 - Math.exp(-safeDt * 7);
    if (this._handR) this.rightHandAnchor.position.lerp(this._handR, k);
    if (this._handL) this.leftHandAnchor.position.lerp(this._handL, k);
    this.blinkClock += safeDt;

    if (studentHeadWorld) {
      this.studentHeadWorld.lerp(studentHeadWorld, 1 - Math.exp(-safeDt * 8));
    }

    // 1. Focus Mode Management (student vs board vs pointed object)
    if (this.focusMode !== 'student') {
      this.focusTimer -= safeDt;
      if (this.focusTimer <= 0) {
        this.focusMode = 'student';
        this.ikRightWeight = 0;
        this.ikLeftWeight = 0;
        this._clipRebuildNeeded = true;
      }
    }

    if (this.focusMode === 'student' && !this.isWalking) {
      // Continuously follow the student's head!
      const prevGaze = this.gazeWorld.clone();
      this.gazeWorld.lerp(this.studentHeadWorld, 1 - Math.exp(-safeDt * 6));
      if (prevGaze.distanceTo(this.gazeWorld) > 0.25) {
        this._idleRefreshTimer = Math.max(this._idleRefreshTimer, 0.01);
        this._clipRebuildNeeded = true;
      }
      // Gently turn body toward student whenever they move sideways
      this.faceToward(this.studentHeadWorld, false);
    }

    // 2. Smooth Locomotion + Smooth Body Turning
    if (this.isWalking && this.walkTarget) {
      const toDest = this.walkTarget.clone().sub(this.root.position);
      toDest.y = 0;
      const dist = toDest.length();
      if (dist < 0.06) {
        this.root.position.x = this.walkTarget.x;
        this.root.position.z = this.walkTarget.z;
        this.walkTarget = null;
        this.isWalking = false;
        this.posture = 'stand';
        if (this.walkEndLookAt) {
          this.faceToward(this.walkEndLookAt, false);
          this.walkEndLookAt = null;
        }
        this._clipRebuildNeeded = true;
      } else {
        const step = Math.min(dist, this.walkSpeed * safeDt);
        toDest.normalize();
        this.root.position.addScaledVector(toDest, step);
        this.targetYaw = Math.atan2(toDest.x, toDest.z) + this.yawFix();
      }
    }

    let yawDiff = this.targetYaw - this.root.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.root.rotation.y += yawDiff * Math.min(1, safeDt * 5.2);

    // 3. Natural gesture variation while speaking
    if (this.isSpeaking) {
      this.gestureTimer -= safeDt;
      if (this.gestureTimer <= 0) this.setGesture('auto');
    }

    // 4. Sync streaming / file lip-sync clips
    if (this._fileAudio && this.vsplatModel) {
      if (this._fileAudio.ended) {
        this._fileAudio = null;
        this.isSpeaking = false;
        this.gesture = 'neutral';
        this._clipRebuildNeeded = true;
      } else if (!this._fileAudio.paused && Math.abs((this.vsplatModel.time || 0) - this._fileAudio.currentTime) > 0.14) {
        this.vsplatModel.time = this._fileAudio.currentTime;
      }
    } else if (this.isSpeaking && this.audioCtx) {
      const nowA = this.audioCtx.currentTime;
      while (this._visualClipQueue.length && nowA >= this._visualClipQueue[0].startAudioTime) {
        const seg = this._visualClipQueue.shift();
        this._currentVisualClip = seg;
        this._playClip(seg.clip, {
          loop: false,
          startTime: Math.max(0, nowA - seg.startAudioTime)
        });
      }
      if (this._currentVisualClip && this.vsplatModel) {
        const targetT = Math.max(0, nowA - this._currentVisualClip.startAudioTime);
        if (Math.abs((this.vsplatModel.time || 0) - targetT) > 0.12) {
          this.vsplatModel.time = targetT;
        }
      }
      if (!this._activeSources.length && !this._pcmQueuedSamples && !this._visualClipQueue.length && nowA > this._streamNextPlayTime + 0.12) {
        this.isSpeaking = false;
        this.gesture = 'neutral';
        this._currentVisualClip = null;
        this._clipRebuildNeeded = true;
      }
    }

    // 5. Throttled idle rebuild (so moving head doesn't spam 30 rebuilds/sec!)
    this._idleRefreshTimer -= safeDt;
    if (this._clipRebuildNeeded && !this.isSpeaking && !this._isRebuildingClip && this._idleRefreshTimer <= 0) {
      this._idleRefreshTimer = 0.65;
      this.refreshIdleClip().catch(e => this.onError(e));
    }

    // 6. Advance VSplat clip playback
    if (this.vsplatModel && !this.vsplatModel.paused) {
      this.vsplatModel.update?.(safeDt);
    } else if (this.skeletonProxy) {
      this.skeletonProxy.position.y = Math.sin(elapsed * 2.1) * 0.008;
    }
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