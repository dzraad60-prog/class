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
      const i = f * 4;
      const p = i - 4;
      if (a[i] * a[p] + a[i + 1] * a[p + 1] + a[i + 2] * a[p + 2] + a[i + 3] * a[p + 3] < 0) {
        a[i] = -a[i]; a[i + 1] = -a[i + 1]; a[i + 2] = -a[i + 2]; a[i + 3] = -a[i + 3];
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
  m.decompose(p, q, s);
  return q;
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
  return [
    v[0] + q[3] * t[0] + (q[1] * t[2] - q[2] * t[1]),
    v[1] + q[3] * t[1] + (q[2] * t[0] - q[0] * t[2]),
    v[2] + q[3] * t[2] + (q[0] * t[1] - q[1] * t[0])
  ];
};
const _qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
const _sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const _add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const _clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const _sstep = (a, b, x) => { const t = _clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function analyzeSpeech(x, sr) {
  const M = Math.max(1, Math.round(sr / 16000));
  const nd = Math.floor(x.length / M);
  const xd = new Float32Array(nd);
  for (let i = 0; i < nd; i++) {
    let s = 0;
    for (let k = 0; k < M; k++) s += x[i * M + k];
    xd[i] = s / M;
  }
  const fs = sr / M, FPS = 60;
  const nF = Math.max(2, Math.ceil((x.length / sr) * FPS) + 1);
  const W = Math.round(0.03 * fs), order = Math.round(fs / 1000) + 2;
  const hw = new Float32Array(W);
  for (let i = 0; i < W; i++) hw[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (W - 1));
  const grid = [];
  for (let f = 220; f <= 3600; f += 20) grid.push(f);
  const cosT = grid.map(f => {
    const w = (2 * Math.PI * f) / fs, c = new Float64Array(order + 1), s = new Float64Array(order + 1);
    for (let k = 0; k <= order; k++) { c[k] = Math.cos(w * k); s[k] = Math.sin(w * k); }
    return [c, s];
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
    eDb[i] = 20 * Math.log10(rms + 1e-9);
    hf[i] = rms > 1e-5 ? Math.sqrt(d / W) / rms : 0;
    F1[i] = 500; F2[i] = 1500;
    if (rms < 1e-4) continue;
    for (let k = 0; k <= order; k++) { let s = 0; for (let n = k; n < W; n++) s += frame[n] * frame[n - k]; r[k] = s; }
    if (r[0] < 1e-12) continue;
    r[0] = r[0] * 1.0001 + 1e-9;
    a.fill(0); a[0] = 1; let err = r[0];
    for (let m = 1; m <= order; m++) {
      let acc = r[m]; for (let k = 1; k < m; k++) acc += a[k] * r[m - k];
      const kk = -acc / err; tmp.set(a);
      for (let k = 1; k < m; k++) a[k] = tmp[k] + kk * tmp[m - k];
      a[m] = kk; err *= 1 - kk * kk; if (err <= 0) break;
    }
    const env = new Float64Array(grid.length);
    for (let g = 0; g < grid.length; g++) {
      let re = 0, im = 0; const [c, s] = cosT[g];
      for (let k = 0; k <= order; k++) { re += a[k] * c[k]; im -= a[k] * s[k]; }
      env[g] = -Math.log(re * re + im * im + 1e-12);
    }
    const peaks = [];
    for (let g = 1; g < grid.length - 1; g++) {
      if (env[g] > env[g - 1] && env[g] >= env[g + 1]) peaks.push({ f: grid[g], h: env[g] });
    }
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
      y += (src[i] - y) * (1 - Math.exp(-dt / tau));
      out[i] = y;
    }
    return { out, endY: y };
  };
  const j = one(raw.jaw, 0.028, 0.082, carryState?.jaw ?? 0);
  const r = one(raw.round, 0.042, 0.095, carryState?.round ?? 0);
  const w = one(raw.wide, 0.042, 0.095, carryState?.wide ?? 0);
  const c = one(raw.close, 0.02, 0.04, carryState?.close ?? 0);
  return {
    fps: raw.fps, n, duration: raw.duration,
    jaw: j.out, round: r.out, wide: w.out, close: c.out,
    endState: { jaw: j.endY, round: r.endY, wide: w.endY, close: c.endY }
  };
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
    this.jawMax = 0.27;
    this.gains = { jaw: 1, lips: 1, ...gains };
    this.track = track; this.lead = lead;
    this.out = new Map();
    this.params = { jaw: 0, round: 0, wide: 0, close: 0 };
  }
  paramsAt(t) {
    const tr = this.track, P = this.params;
    if (!tr) { P.jaw = P.round = P.wide = P.close = 0; return P; }
    let x = (t + this.lead) * tr.fps;
    x = x < 0 ? 0 : x > tr.n - 1 ? tr.n - 1 : x;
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
    if (b > 0) {
      for (const s of this.lidUpper) move(s, [0, -0.007 * b, 0]);
      for (const s of this.lidLower) move(s, [0, 0.002 * b, 0]);
    }
    return P;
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
  pose(name) { return this.out.get(name) || null; }
}

// ============================================================================
// 2. FAST SKELETON PARSER (TRUE FRONT DETECTION FROM FACIAL_C_Jaw!)
// ============================================================================

const CORE_BODY_NAMES = [
  'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r'
];

function parseSkeletonData(skeletonBuffer) {
  const { json, bin } = readGlb(skeletonBuffer);
  const nodes = json.nodes;
  if (!json.skins?.[0]?.joints?.length) throw new Error('Skeleton GLB has no skin joints.');
  if (!nodes.some(n => n.name === 'FACIAL_C_Jaw')) throw new Error('Skeleton GLB is missing FACIAL_C_Jaw.');

  const joints = json.skins[0].joints;
  const jointSet = new Set(joints);
  const tgtParent = new Map();
  for (const j of joints) {
    for (const c of nodes[j].children ?? []) if (jointSet.has(c)) tgtParent.set(c, j);
  }
  const rootNode = joints.find(j => !tgtParent.has(j));
  const tgtOrder = [];
  (function walk(n) {
    tgtOrder.push(n);
    for (const c of nodes[n].children ?? []) if (jointSet.has(c)) walk(c);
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

  // Exact rest-pose FRONT detection using FACIAL_C_Jaw relative to head!
  const up = new THREE.Vector3(0, 1, 0);
  const headN = tgtByName.get('head');
  const jawIdx = nodes.findIndex(nd => nd.name === 'FACIAL_C_Jaw');
  let fwd = new THREE.Vector3(0, 0, 1);

  if (jawIdx >= 0 && headN !== undefined) {
    // Compute world pos of jaw via node parent chain
    const worldPosOfNode = idx => {
      const m = new THREE.Matrix4();
      const chain = [];
      let cur = idx;
      const parAll = new Map();
      nodes.forEach((nd, i) => (nd.children || []).forEach(c => parAll.set(c, i)));
      while (cur !== undefined) { chain.push(cur); cur = parAll.get(cur); }
      for (let i = chain.length - 1; i >= 0; i--) m.multiply(nodeLocal(nodes[chain[i]]));
      return vsPosOf(m);
    };
    const jawW = W0pos.get(jawIdx) || worldPosOfNode(jawIdx);
    const headW = W0pos.get(headN);
    const jawDir = jawW.clone().sub(headW).projectOnPlane(up);
    if (jawDir.lengthSq() > 1e-5) fwd = jawDir.normalize();
  } else {
    const footL = W0pos.get(tgtByName.get('foot_l'));
    const ballL = W0pos.get(tgtByName.get('ball_l'));
    if (footL && ballL) {
      const toeDir = ballL.clone().sub(footL).projectOnPlane(up);
      if (toeDir.lengthSq() > 1e-5) fwd = toeDir.normalize();
    }
  }

  // Right-handed anatomical basis locked strictly to detected forward vector!
  const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
  const right = left.clone().negate();
  const fwdYawOffset = Math.atan2(fwd.x, fwd.z);
  const basis = { up, left, right, fwd, fwdYawOffset };

  // Build compact ~23-joint indexed body rig for ultra-fast FK/IK (50x faster than 441-joint Maps!)
  const bodyNodeSet = new Set([rootNode]);
  for (const name of CORE_BODY_NAMES) {
    const n = tgtByName.get(name);
    if (n !== undefined) bodyNodeSet.add(n);
  }
  const bodyOrder = tgtOrder.filter(n => bodyNodeSet.has(n));
  const bodyIdx = new Map(bodyOrder.map((n, i) => [n, i]));
  const bodyParent = bodyOrder.map(n => {
    let p = tgtParent.get(n);
    while (p !== undefined && !bodyIdx.has(p)) p = tgtParent.get(p);
    return p === undefined ? -1 : bodyIdx.get(p);
  });
  const bodyRestQ = bodyOrder.map(n => restQ.get(n).clone());
  const bodyRestT = bodyOrder.map(n => restT.get(n).clone());

  // Precompute facial bone specs once
  const nNodes = nodes.length;
  const par = new Array(nNodes).fill(-1);
  nodes.forEach((nd, i) => (nd.children || []).forEach(c => { par[c] = i; }));
  const wq = new Array(nNodes), wp = new Array(nNodes), done = new Array(nNodes).fill(false);
  const world = i => {
    if (done[i]) return; done[i] = true;
    const nd = nodes[i], q0 = nd.rotation || [0, 0, 0, 1], t0 = nd.translation || [0, 0, 0];
    if (par[i] < 0) { wq[i] = q0.slice(); wp[i] = t0.slice(); return; }
    world(par[i]); wq[i] = _qmul(wq[par[i]], q0); wp[i] = _add(wp[par[i]], _qrot(wq[par[i]], t0));
  };
  for (let i = 0; i < nNodes; i++) world(i);
  const byName = new Map();
  nodes.forEach((nd, i) => { if (nd.name) byName.set(nd.name, i); });
  const faceSpecs = new Map();
  const spec = name => {
    if (faceSpecs.has(name)) return faceSpecs.get(name);
    const i = byName.get(name); if (i === undefined) return null;
    const s = {
      name, q0: nodes[i].rotation || [0, 0, 0, 1], t0: nodes[i].translation || [0, 0, 0],
      Pq: par[i] >= 0 ? wq[par[i]] : [0, 0, 0, 1], p0: wp[i],
      side: name.startsWith('FACIAL_L_') ? 1 : name.startsWith('FACIAL_R_') ? -1 : 0
    };
    faceSpecs.set(name, s); return s;
  };
  const G = names => names.map(spec).filter(Boolean);
  const LR = base => [`FACIAL_L_${base}`, `FACIAL_R_${base}`];
  spec('FACIAL_C_Jaw');
  const lidNames = nodes.map(nd => nd.name || '').filter(x => /^FACIAL_[LR]_Eyelid(Upper|Lower)/.test(x) && jointSet.has(byName.get(x)));
  const faceGroups = {
    jawRot: G(['FACIAL_C_Jaw', 'FACIAL_C_LowerLipRotation']),
    follow: [
      ...LR('12IPV_UnderChin3').map(s => [s, 1]), ...LR('12IPV_UnderChin5').map(s => [s, 1]),
      ...LR('12IPV_UnderChin6').map(s => [s, 1]), ...LR('JawBulge').map(s => [s, 0.6]), ...LR('Masseter').map(s => [s, 0.4])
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
  const faceNodeList = [];
  for (const n of joints) {
    if (faceSpecs.has(nodes[n].name) || lidNames.includes(nodes[n].name)) faceNodeList.push(n);
  }

  return {
    json, bin, nodes, joints, tgtParent, rootNode, tgtOrder, tgtByName,
    restT, restQ, W0, W0rot, W0pos, basis,
    bodyOrder, bodyIdx, bodyParent, bodyRestQ, bodyRestT,
    faceSpecs, faceGroups, faceNodeList
  };
}

export function retargetFbxToGlb(FBXLoaderCls, skeletonBuffer, fbxBuffer) {
  const skel = parseSkeletonData(skeletonBuffer);
  const fbx = new FBXLoaderCls().parse(fbxBuffer, '');
  fbx.updateMatrixWorld(true);
  const clip = fbx.animations[0];
  if (!clip) throw new Error('FBX contains no animation clip');
  const srcBones = []; fbx.traverse(o => { if (o.isBone) srcBones.push(o); });
  const srcIdx = new Map(srcBones.map((b, i) => [vsShort(b.name), i]));
  const hipsI = srcIdx.get('Hips');
  if (hipsI === undefined) throw new Error('No mixamorig:Hips bone in FBX');
  const srcBase = srcBones[hipsI].parent ? srcBones[hipsI].parent.matrixWorld.clone() : new THREE.Matrix4();
  const srcRest = srcBones.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() }));
  const interps = new Map();
  let times = null, fallbackTimes = null;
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
  const srcRestW = srcWorlds(srcRest);
  const srcRestPos = i => vsPosOf(srcRestW[i]);
  const tgtRestPos = n => skel.W0pos.get(n).clone();
  const tPos = name => tgtRestPos(skel.tgtByName.get(name));
  const sPos = name => srcRestPos(srcIdx.get(name));
  const anatomyBasis = (upV, latV) => {
    const u = upV.clone().normalize(), l = latV.clone().sub(u.clone().multiplyScalar(latV.dot(u))).normalize();
    return new THREE.Matrix4().makeBasis(l, u, new THREE.Vector3().crossVectors(l, u).normalize());
  };
  const Ms = anatomyBasis(sPos('Head').sub(sPos('Hips')), sPos('LeftArm').sub(sPos('RightArm')));
  const Mt = anatomyBasis(tPos('head').sub(tPos('pelvis')), tPos('upperarm_l').sub(tPos('upperarm_r')));
  const qB = vsQuatOf(new THREE.Matrix4().multiplyMatrices(Mt, Ms.clone().transpose()));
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
    const cands = srcBones[s].children
      .filter(c => c.isBone && VSPLAT_MAP[vsShort(c.name)] !== undefined && skel.tgtByName.has(VSPLAT_MAP[vsShort(c.name)]) && isDescendant(skel.tgtByName.get(VSPLAT_MAP[vsShort(c.name)]), t))
      .map(c => srcBones.indexOf(c));
    if (!cands.length) continue;
    const ci = cands.find(i => vsShort(srcBones[i].name) === VSPLAT_PREFER_CHILD[sName]) ?? cands[0];
    childInfo.set(t, {
      sChild: ci,
      u0: srcRestPos(ci).sub(srcRestPos(s)).normalize().applyQuaternion(qB),
      t0: tgtRestPos(skel.tgtByName.get(VSPLAT_MAP[vsShort(srcBones[ci].name)])).sub(tgtRestPos(t)).normalize()
    });
  }
  return { times, fbxT0, fbxDuration, hipsI, srcLocals, srcWorlds, srcRestW, qB, qBinv, scale, srcOfTgt, childInfo };
}

// ============================================================================
// 3. ULTRA-FAST ~23-BONE HIERARCHICAL SOLVER + ORGANIC CONVERSATIONAL MOTION
// ============================================================================

const IDENTITY_Q = new THREE.Quaternion();
const _sV1 = new THREE.Vector3(), _sV2 = new THREE.Vector3(), _sV3 = new THREE.Vector3(), _sV4 = new THREE.Vector3();
const _sQ1 = new THREE.Quaternion(), _sQ2 = new THREE.Quaternion(), _sQ3 = new THREE.Quaternion();

function computeFastBodyFK(skel, bQ, bT, wP, wR) {
  const len = skel.bodyOrder.length;
  for (let i = 0; i < len; i++) {
    const p = skel.bodyParent[i];
    if (p < 0) {
      wP[i].copy(bT[i]);
      wR[i].copy(bQ[i]);
    } else {
      wP[i].copy(bT[i]).applyQuaternion(wR[p]).add(wP[p]);
      wR[i].copy(wR[p]).multiply(bQ[i]);
    }
  }
}

function rotateBodyDelta(skel, bQ, bT, wP, wR, bi, deltaWorldQ) {
  if (bi < 0) return;
  const p = skel.bodyParent[bi];
  _sQ1.copy(deltaWorldQ).multiply(wR[bi]);
  if (p < 0) bQ[bi].copy(_sQ1);
  else bQ[bi].copy(wR[p]).invert().multiply(_sQ1);
  computeFastBodyFK(skel, bQ, bT, wP, wR);
}

function aimBodyBone(skel, bQ, bT, wP, wR, pBi, cBi, targetDir, weight = 1) {
  if (pBi < 0 || cBi < 0 || weight <= 0.01) return;
  _sV1.copy(wP[cBi]).sub(wP[pBi]).normalize();
  _sV2.copy(targetDir).normalize();
  if (_sV1.lengthSq() < 1e-5 || _sV2.lengthSq() < 1e-5) return;
  _sQ2.setFromUnitVectors(_sV1, _sV2);
  if (weight < 0.999) _sQ2.slerp(IDENTITY_Q, 1 - weight);
  rotateBodyDelta(skel, bQ, bT, wP, wR, pBi, _sQ2);
}

function solveBodyArmIK(skel, bQ, bT, wP, wR, uBi, lBi, hBi, sideOut, targetPos, weight = 1) {
  if (uBi < 0 || lBi < 0 || hBi < 0 || weight <= 0.01 || !targetPos) return;
  const S = wP[uBi], E = wP[lBi], H = wP[hBi];
  const L1 = Math.max(0.05, S.distanceTo(E));
  const L2 = Math.max(0.05, E.distanceTo(H));
  const toT = targetPos.clone().sub(S);
  const d = THREE.MathUtils.clamp(toT.length(), Math.max(0.08, Math.abs(L1 - L2) + 0.04), (L1 + L2) * 0.96);
  const dir = toT.normalize();
  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const angA = Math.acos(cosA);

  const { up, fwd } = skel.basis;
  const pole = up.clone().multiplyScalar(-0.76).addScaledVector(fwd, -0.5).addScaledVector(sideOut, 0.44).normalize();
  let bendN = new THREE.Vector3().crossVectors(dir, pole);
  if (bendN.lengthSq() < 1e-4) bendN.copy(up);
  bendN.normalize();
  const orthoPole = new THREE.Vector3().crossVectors(bendN, dir).normalize();

  const desiredUpper = dir.clone().multiplyScalar(Math.cos(angA)).addScaledVector(orthoPole, Math.sin(angA)).normalize();
  const desiredElbow = S.clone().addScaledVector(desiredUpper, L1);
  const desiredHand = S.clone().addScaledVector(dir, d);
  const desiredLower = desiredHand.clone().sub(desiredElbow).normalize();

  aimBodyBone(skel, bQ, bT, wP, wR, uBi, lBi, desiredUpper, weight);
  aimBodyBone(skel, bQ, bT, wP, wR, lBi, hBi, desiredLower, weight);
}

/**
 * Super fast ~6ms/sec multi-layer compositor with organic human talking cadence,
 * air drawing paths, board sweep, speech-driven head nods, and zero stop-motion pops!
 */
export function buildCombinedClip(skel, {
  fbxCtx = null,
  fbxTimeOffset = 0,
  face = null,
  duration = 2.0,
  fps = 24,
  clipName = 'teacher_clip',
  isSpeaking = false,
  locomotionSpeed = 0,
  posture = 'stand',
  gesture = 'neutral',
  gestureTimeOffset = 0,
  ikRightLocal = null,
  ikRightWeight = 0,
  ikLeftLocal = null,
  ikLeftWeight = 0,
  drawPathLocal = null, // Array<THREE.Vector3> traced smoothly by right hand over duration
  gazeLocal = null,
  gazeWeight = 0.9,
  prevEndPose = null,
  blendInDuration = 0.14
} = {}) {
  const frameTimes = bakeFrameTimes(Math.max(0.16, duration), fps);
  const N = frameTimes.length;

  // Allocate output arrays once
  const rotArr = new Map();
  const transArr = new Map();
  for (const n of skel.joints) {
    const rq = skel.restQ.get(n);
    const rt = skel.restT.get(n);
    const r = new Float32Array(N * 4);
    const tr = new Float32Array(N * 3);
    // Prefill non-body/non-face joints cleanly with rest pose (zero per-frame Map overhead!)
    for (let f = 0; f < N; f++) {
      const f4 = f * 4, f3 = f * 3;
      r[f4] = rq.x; r[f4 + 1] = rq.y; r[f4 + 2] = rq.z; r[f4 + 3] = rq.w;
      tr[f3] = rt.x; tr[f3 + 1] = rt.y; tr[f3 + 2] = rt.z;
    }
    rotArr.set(n, r);
    transArr.set(n, tr);
  }

  const { up, left, right, fwd } = skel.basis;
  const down = up.clone().negate();
  const bLen = skel.bodyOrder.length;
  const bIdxOf = name => {
    const n = skel.tgtByName.get(name);
    return n === undefined ? -1 : (skel.bodyIdx.get(n) ?? -1);
  };

  const pelvisBi = bIdxOf('pelvis');
  const spine1Bi = bIdxOf('spine_01');
  const spine2Bi = bIdxOf('spine_02');
  const spine3Bi = bIdxOf('spine_03');
  const neckBi = bIdxOf('neck_01');
  const headBi = bIdxOf('head');
  const uArmR = bIdxOf('upperarm_r'), lArmR = bIdxOf('lowerarm_r'), handR = bIdxOf('hand_r');
  const uArmL = bIdxOf('upperarm_l'), lArmL = bIdxOf('lowerarm_l'), handL = bIdxOf('hand_l');
  const thighL = bIdxOf('thigh_l'), calfL = bIdxOf('calf_l'), footL = bIdxOf('foot_l');
  const thighR = bIdxOf('thigh_r'), calfR = bIdxOf('calf_r'), footR = bIdxOf('foot_r');

  const shR0 = uArmR >= 0 ? skel.W0pos.get(skel.bodyOrder[uArmR]).clone() : new THREE.Vector3(-0.18, 1.4, 0);
  const shL0 = uArmL >= 0 ? skel.W0pos.get(skel.bodyOrder[uArmL]).clone() : new THREE.Vector3(0.18, 1.4, 0);

  const bQ = skel.bodyRestQ.map(q => q.clone());
  const bT = skel.bodyRestT.map(t => t.clone());
  const wP = Array.from({ length: bLen }, () => new THREE.Vector3());
  const wR = Array.from({ length: bLen }, () => new THREE.Quaternion());

  const lastHandRight = new THREE.Vector3();
  const lastHandLeft = new THREE.Vector3();
  const endBodyQ = Array.from({ length: bLen }, () => new THREE.Quaternion());
  const endBodyT = Array.from({ length: bLen }, () => new THREE.Vector3());

  for (let f = 0; f < N; f++) {
    const t = frameTimes[f];
    const gt = t + gestureTimeOffset;

    for (let i = 0; i < bLen; i++) {
      bQ[i].copy(skel.bodyRestQ[i]);
      bT[i].copy(skel.bodyRestT[i]);
    }

    // Evaluate lip-sync FIRST so speech energy can drive realistic micro-nods & hand beats!
    let speechEnergy = 0;
    if (face) {
      const fp = face.setFrame(t);
      speechEnergy = Math.min(1, (fp.jaw * 1.4 + fp.wide * 0.4 + fp.round * 0.4));
    }

    // ---- LAYER 0: Base Body ----
    if (fbxCtx) {
      const tAbs = t + fbxTimeOffset;
      const tEval = fbxCtx.fbxDuration > 1e-6 ? fbxCtx.fbxT0 + (tAbs % fbxCtx.fbxDuration) : fbxCtx.fbxT0;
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
        Dt.set(n, new THREE.Quaternion().setFromUnitVectors(ci.t0, uF).multiply(new THREE.Quaternion().setFromAxisAngle(ci.t0, theta)));
      }
      const dy = vsPosOf(Ws[fbxCtx.hipsI]).sub(vsPosOf(fbxCtx.srcRestW[fbxCtx.hipsI])).applyQuaternion(fbxCtx.qB).multiplyScalar(fbxCtx.scale).y;
      for (let i = 0; i < bLen; i++) {
        const n = skel.bodyOrder[i];
        const wGlb = Dt.get(n).clone().multiply(skel.W0rot.get(n));
        if (n === skel.rootNode) { bQ[i].identity(); bT[i].set(0, 0, 0); }
        else if (skel.tgtParent.get(n) === skel.rootNode) bQ[i].copy(wGlb);
        else { const p = skel.tgtParent.get(n); bQ[i].copy(Dt.get(p).clone().multiply(skel.W0rot.get(p)).invert().multiply(wGlb)); }
        if (i === pelvisBi) bT[i].y += dy;
      }
      computeFastBodyFK(skel, bQ, bT, wP, wR);
    } else {
      computeFastBodyFK(skel, bQ, bT, wP, wR);

      // Organic human weight-shift, breathing, and asymmetric posture (multi-frequency!)
      const breath = Math.sin(gt * 1.85) * 0.022;
      const sway = Math.sin(gt * 0.63) * 0.03 + Math.sin(gt * 1.37) * 0.012;
      const twist = Math.sin(gt * 0.51) * 0.045 + (isSpeaking ? Math.sin(gt * 1.65) * 0.035 : 0);
      if (pelvisBi >= 0) bT[pelvisBi].addScaledVector(left, sway * 0.25);

      const qTorso = _sQ3.setFromAxisAngle(up, twist).multiply(_sQ2.setFromAxisAngle(left, breath + (isSpeaking ? 0.04 : 0)));
      rotateBodyDelta(skel, bQ, bT, wP, wR, spine2Bi, qTorso);
      rotateBodyDelta(skel, bQ, bT, wP, wR, spine3Bi, _sQ3.setFromAxisAngle(fwd, sway * 0.55));

      // Natural relaxed arms at sides
      const relaxUR = down.clone().multiplyScalar(0.95).addScaledVector(right, 0.22).addScaledVector(fwd, 0.08 + Math.sin(gt * 0.9) * 0.03);
      const relaxLR = down.clone().multiplyScalar(0.84).addScaledVector(right, 0.06).addScaledVector(fwd, 0.48 + Math.sin(gt * 1.1) * 0.04);
      const relaxUL = down.clone().multiplyScalar(0.95).addScaledVector(left, 0.22).addScaledVector(fwd, 0.08 - Math.sin(gt * 0.85) * 0.03);
      const relaxLL = down.clone().multiplyScalar(0.84).addScaledVector(left, 0.06).addScaledVector(fwd, 0.46 + Math.cos(gt * 1.05) * 0.04);

      aimBodyBone(skel, bQ, bT, wP, wR, uArmR, lArmR, relaxUR, 1);
      aimBodyBone(skel, bQ, bT, wP, wR, lArmR, handR, relaxLR, 1);
      aimBodyBone(skel, bQ, bT, wP, wR, uArmL, lArmL, relaxUL, 1);
      aimBodyBone(skel, bQ, bT, wP, wR, lArmL, handL, relaxLL, 1);

      if (posture === 'walk' || locomotionSpeed > 0.05) {
        const stride = gt * 5.8;
        const amp = Math.min(1, locomotionSpeed * 0.9);
        const legL = Math.sin(stride) * 0.36 * amp;
        const kneeL = Math.max(0, -Math.cos(stride)) * 0.48 * amp;
        const kneeR = Math.max(0, Math.cos(stride)) * 0.48 * amp;
        rotateBodyDelta(skel, bQ, bT, wP, wR, thighL, _sQ3.setFromAxisAngle(left, legL));
        rotateBodyDelta(skel, bQ, bT, wP, wR, calfL, _sQ3.setFromAxisAngle(left, -kneeL));
        rotateBodyDelta(skel, bQ, bT, wP, wR, thighR, _sQ3.setFromAxisAngle(left, -legL));
        rotateBodyDelta(skel, bQ, bT, wP, wR, calfR, _sQ3.setFromAxisAngle(left, -kneeR));
        if (pelvisBi >= 0) bT[pelvisBi].y += Math.abs(Math.sin(stride)) * 0.022 * amp;
      } else if (posture === 'squat') {
        if (pelvisBi >= 0) bT[pelvisBi].y -= 0.28;
        aimBodyBone(skel, bQ, bT, wP, wR, thighL, calfL, down.clone().multiplyScalar(0.6).addScaledVector(fwd, 0.8), 1);
        aimBodyBone(skel, bQ, bT, wP, wR, calfL, footL, down.clone().multiplyScalar(0.8).addScaledVector(fwd, -0.6), 1);
        aimBodyBone(skel, bQ, bT, wP, wR, thighR, calfR, down.clone().multiplyScalar(0.6).addScaledVector(fwd, 0.8), 1);
        aimBodyBone(skel, bQ, bT, wP, wR, calfR, footR, down.clone().multiplyScalar(0.8).addScaledVector(fwd, -0.6), 1);
      }
    }

    // ---- LAYER 1: Organic Multi-Beat Talking Gestures (NEVER stiff loops!) ----
    const hasDrawPath = Array.isArray(drawPathLocal) && drawPathLocal.length >= 2;
    if (!hasDrawPath && (!fbxCtx || ikRightWeight > 0.05 || ikLeftWeight > 0.05)) {
      const beat = isSpeaking ? (0.45 + speechEnergy * 0.75) : 0.25;
      const a1 = Math.sin(gt * 2.15) * 0.075 * beat + Math.sin(gt * 0.93) * 0.04;
      const a2 = Math.cos(gt * 1.67) * 0.065 * beat + Math.sin(gt * 3.1) * 0.03 * speechEnergy;
      const b1 = Math.sin(gt * 1.43 + 1.2) * 0.06 * beat;

      if (gesture === 'explain_open' && ikRightWeight < 0.2) {
        const tgtR = shR0.clone().addScaledVector(fwd, 0.36 + a2).addScaledVector(right, 0.1 + a1).addScaledVector(up, -0.15 + a1 * 0.9);
        const tgtL = shL0.clone().addScaledVector(fwd, 0.32 - a2 * 0.6).addScaledVector(left, 0.12 + b1).addScaledVector(up, -0.22 - b1 * 0.7);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.9);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmL, lArmL, handL, left, tgtL, 0.78);
      } else if (gesture === 'raise_finger' && ikRightWeight < 0.2) {
        const tgtR = shR0.clone().addScaledVector(fwd, 0.32).addScaledVector(right, 0.14 + a1 * 0.5).addScaledVector(up, 0.1 + a2 * 0.8);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.92);
      } else if (gesture === 'compare_hands' && ikRightWeight < 0.2) {
        const swing = Math.sin(gt * 2.4) * 0.11;
        const tgtR = shR0.clone().addScaledVector(fwd, 0.39).addScaledVector(right, 0.14).addScaledVector(up, -0.1 + swing);
        const tgtL = shL0.clone().addScaledVector(fwd, 0.39).addScaledVector(left, 0.14).addScaledVector(up, -0.1 - swing);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.9);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmL, lArmL, handL, left, tgtL, 0.9);
      } else if (gesture === 'present_demo' && ikRightWeight < 0.2) {
        const tgtR = shR0.clone().addScaledVector(fwd, 0.44).addScaledVector(right, 0.16 + a1 * 0.6).addScaledVector(up, -0.05 + a2 * 0.6);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.92);
      } else if (gesture === 'think' && ikRightWeight < 0.2) {
        const tgtR = shR0.clone().addScaledVector(fwd, 0.25).addScaledVector(right, -0.05).addScaledVector(up, 0.11);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.88);
      } else if (isSpeaking && ikRightWeight < 0.2) {
        // Gentle expressive rhythm even in neutral speaking mode!
        const tgtR = shR0.clone().addScaledVector(fwd, 0.29 + a2 * 0.7).addScaledVector(right, 0.08 + a1 * 0.6).addScaledVector(up, -0.22 + speechEnergy * 0.1);
        solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, tgtR, 0.68);
      }
    }

    // ---- LAYER 2: Explicit Draw-In-Air Path OR Object/Board IK ----
    if (hasDrawPath) {
      const u = THREE.MathUtils.clamp(t / Math.max(0.05, duration), 0, 1);
      const scaled = u * (drawPathLocal.length - 1);
      const i0 = Math.floor(scaled), i1 = Math.min(drawPathLocal.length - 1, i0 + 1);
      _sV4.lerpVectors(drawPathLocal[i0], drawPathLocal[i1], scaled - i0);
      solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, _sV4, 0.96);
    } else if (ikRightWeight > 0.02 && ikRightLocal) {
      solveBodyArmIK(skel, bQ, bT, wP, wR, uArmR, lArmR, handR, right, ikRightLocal, ikRightWeight);
    }
    if (ikLeftWeight > 0.02 && ikLeftLocal) {
      solveBodyArmIK(skel, bQ, bT, wP, wR, uArmL, lArmL, handL, left, ikLeftLocal, ikLeftWeight);
    }

    // ---- Head & Neck Gaze + Speech-Driven Micro-Nods ----
    if (headBi >= 0) {
      let yaw = 0, pitch = 0;
      if (gazeWeight > 0.02 && gazeLocal) {
        const toGaze = gazeLocal.clone().sub(wP[headBi]);
        if (toGaze.lengthSq() > 0.02) {
          toGaze.normalize();
          yaw = THREE.MathUtils.clamp(Math.atan2(toGaze.dot(left), Math.max(0.15, toGaze.dot(fwd))), -0.78, 0.78) * gazeWeight;
          pitch = THREE.MathUtils.clamp(-Math.asin(THREE.MathUtils.clamp(toGaze.dot(up), -0.65, 0.65)), -0.45, 0.45) * gazeWeight;
        }
      }
      // Subtle human head beat synchronized to speech energy + curiosity tilt!
      const nod = (isSpeaking ? speechEnergy * 0.095 + Math.sin(gt * 3.1) * 0.03 : 0) + (gesture === 'nod_yes' ? Math.sin(gt * 6.0) * 0.14 : 0);
      const tilt = isSpeaking ? Math.sin(gt * 1.1) * 0.055 : Math.sin(gt * 0.6) * 0.025;
      const qN = new THREE.Quaternion().setFromAxisAngle(up, yaw * 0.36).multiply(new THREE.Quaternion().setFromAxisAngle(left, (pitch + nod) * 0.35));
      const qH = new THREE.Quaternion().setFromAxisAngle(up, yaw * 0.64).multiply(new THREE.Quaternion().setFromAxisAngle(left, (pitch + nod) * 0.65)).multiply(new THREE.Quaternion().setFromAxisAngle(fwd, tilt));
      rotateBodyDelta(skel, bQ, bT, wP, wR, neckBi, qN);
      rotateBodyDelta(skel, bQ, bT, wP, wR, headBi, qH);
    }

    // ---- Smooth Pose Blend From Previous Clip (kills all snapping!) ----
    if (prevEndPose && blendInDuration > 0 && t < blendInDuration) {
      const u = THREE.MathUtils.clamp(t / blendInDuration, 0, 1);
      const smooth = u * u * (3 - 2 * u);
      for (let i = 0; i < bLen; i++) {
        bQ[i].slerpQuaternions(prevEndPose.q[i], bQ[i], smooth);
        bT[i].lerpVectors(prevEndPose.t[i], bT[i], smooth);
      }
    }

    if (f === N - 1) {
      computeFastBodyFK(skel, bQ, bT, wP, wR);
      if (handR >= 0) lastHandRight.copy(wP[handR]);
      if (handL >= 0) lastHandLeft.copy(wP[handL]);
      for (let i = 0; i < bLen; i++) { endBodyQ[i].copy(bQ[i]); endBodyT[i].copy(bT[i]); }
    }

    // Write ONLY ~23 body bones + ~35 face bones (huge speedup!)
    const f4 = f * 4, f3 = f * 3;
    for (let i = 0; i < bLen; i++) {
      const n = skel.bodyOrder[i];
      const rq = rotArr.get(n), rt = transArr.get(n);
      const q = bQ[i], tr = bT[i];
      rq[f4] = q.x; rq[f4 + 1] = q.y; rq[f4 + 2] = q.z; rq[f4 + 3] = q.w;
      rt[f3] = tr.x; rt[f3 + 1] = tr.y; rt[f3 + 2] = tr.z;
    }
    if (face) {
      for (const n of skel.faceNodeList) {
        const o = face.pose(skel.nodes[n].name);
        if (o) {
          const rq = rotArr.get(n), rt = transArr.get(n);
          rq[f4] = o.q[0]; rq[f4 + 1] = o.q[1]; rq[f4 + 2] = o.q[2]; rq[f4 + 3] = o.q[3];
          rt[f3] = o.t[0]; rt[f3 + 1] = o.t[1]; rt[f3 + 2] = o.t[2];
        }
      }
    }
  }

  const clipGlb = writeClipGlbFast(skel, rotArr, transArr, frameTimes, clipName);
  return { clipGlb, lastHandRight, lastHandLeft, endPose: { q: endBodyQ, t: endBodyT } };
}

// ============================================================================
// 4. TEACHER EMBODIMENT CONTROLLER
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
    this.root.position.set(-0.62, 0, -2.05);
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

    this.blinkEnabled = true;
    this.lipSyncSettings = { jaw: 1.05, lips: 1.05, lead: 0.05, smooth: 0.95 };
    this.posture = 'stand';
    this.gesture = 'explain_open';
    this.gesturePool = ['explain_open', 'raise_finger', 'present_demo', 'compare_hands', 'nod_yes', 'think'];
    this.lastGesture = '';
    this.gestureTimer = 0;
    this.bodyClock = 0;
    this.blinkClock = 0;

    this.ikRightWorld = null; this.ikRightWeight = 0;
    this.ikLeftWorld = null; this.ikLeftWeight = 0;
    this.drawPathWorld = null;
    this.gazeWorld = new THREE.Vector3(0, 1.48, 1.45);
    this.gazeWeight = 0.92;
    this.studentHeadWorld = new THREE.Vector3(0, 1.48, 1.45);

    this.focusMode = 'student';
    this.focusTimer = 0;
    this.targetYaw = 0;

    this.walkTarget = null; this.walkEndLookAt = null; this.walkSpeed = 1.15; this.isWalking = false;

    this._lastEndPose = null;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._idleRefreshTimer = 0;
    this._clipRebuildNeeded = false;
    this._isRebuildingClip = false;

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
    this._fileAudio = null; this._fileAudioUrl = null; this._idleClip = null;
  }

  async _ensureAudioCtx() {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    return this.audioCtx;
  }

  async _getFBXLoader() {
    if (!this.fbxLoaderClass) this.fbxLoaderClass = (await import('three/addons/loaders/FBXLoader.js')).FBXLoader;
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
    // Immediately turn true front toward the student!
    this.faceToward(this.studentHeadWorld, true);
    if (!this.vsplatModel) this._buildSkeletonProxyVisual();
    this._clipRebuildNeeded = true;
    this.onStatus(`Skeleton loaded (${this.skelData.joints.length} joints, frontYawOffset=${(this.skelData.basis.fwdYawOffset * 57.3).toFixed(0)}°).`);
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
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.44, 6, 12), new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.45 }));
    torso.position.set(0, 1.18, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.4 }));
    head.position.copy(this.skelData.W0pos.get(this.skelData.tgtByName.get('head')) || new THREE.Vector3(0, 1.56, 0));
    proxy.add(torso, head);
    this.skeletonProxy = proxy;
    this.root.add(proxy);
  }

  async loadVsplatFromUrl(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`VSplat fetch failed (${res.status}) at ${url}`);
    return this.loadVsplatFromBytes(await res.arrayBuffer(), url);
  }

  async loadVsplatFromBytes(bytes, label = 'teacher.vsplat') {
    this.onStatus(`Loading VSplat ${label}…`);
    const model = await new VSplatLoader().parseAsync(bytes.slice(0));
    model.renderOrder = 15; model.frustumCulled = false;
    model.traverse(n => {
      n.userData.isVsplat = true; n.frustumCulled = false; n.renderOrder = 15;
      for (const m of (Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []))) {
        m.fog = false; m.depthWrite = false; m.depthTest = false;
      }
    });
    if (this.vsplatModel) { try { this.vsplatModel.stop?.(); } catch {} this.root.remove(this.vsplatModel); }
    if (this.skeletonProxy) { this.root.remove(this.skeletonProxy); this.skeletonProxy = null; }
    this.vsplatModel = model;
    this.root.add(model);
    this._lastEndPose = null;
    this.faceToward(this.studentHeadWorld, true);
    this.onStatus(`VSplat teacher ready: ${label}`);
    await this.refreshIdleClip();
    return model;
  }

  async loadMixamoFbxFromBytes(bytes, name = 'animation.fbx') {
    if (!this.skeletonBytes) throw new Error('Skeleton GLB must be loaded first.');
    this.activeFbx = { name, bytes, ctx: retargetFbxToGlb(await this._getFBXLoader(), this.skeletonBytes, bytes) };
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

  async _bakeCompositedClip({ track = null, duration = 2.6, fps = 24, clipName = 'teacher_clip', blendIn = 0.14 } = {}) {
    if (!this.skelData) return null;
    const face = new LipSyncFace(this.skelData, {
      track,
      gains: { jaw: this.lipSyncSettings.jaw, lips: this.lipSyncSettings.lips },
      lead: this.lipSyncSettings.lead,
      blink: this.blinkEnabled ? { amount: 1, horizon: 120 } : null,
      blinkTimeOffset: this.blinkClock
    });

    const drawPathLocal = this.drawPathWorld ? this.drawPathWorld.map(pt => this._worldToLocal(pt)) : null;

    const res = buildCombinedClip(this.skelData, {
      fbxCtx: this.activeFbx?.ctx || null,
      fbxTimeOffset: this.bodyClock,
      face,
      duration,
      fps,
      clipName,
      isSpeaking: this.isSpeaking,
      locomotionSpeed: this.isWalking ? this.walkSpeed : 0,
      posture: this.isWalking ? 'walk' : this.posture,
      gesture: this.gesture,
      gestureTimeOffset: this.bodyClock,
      ikRightLocal: this._worldToLocal(this.ikRightWorld),
      ikRightWeight: this.ikRightWeight,
      ikLeftLocal: this._worldToLocal(this.ikLeftWorld),
      ikLeftWeight: this.ikLeftWeight,
      drawPathLocal,
      gazeLocal: this._worldToLocal(this.gazeWorld),
      gazeWeight: this.gazeWeight,
      prevEndPose: this._lastEndPose,
      blendInDuration: this._lastEndPose ? blendIn : 0
    });

    this._lastEndPose = res.endPose;
    if (res.lastHandRight.lengthSq() > 0.001) this.rightHandAnchor.position.copy(res.lastHandRight);
    if (res.lastHandLeft.lengthSq() > 0.001) this.leftHandAnchor.position.copy(res.lastHandLeft);
    return await this.clipLoader.parseAsync(res.clipGlb);
  }

  async refreshIdleClip() {
    if (!this.vsplatModel || !this.skelData || this._isRebuildingClip) return;
    this._isRebuildingClip = true;
    try {
      const dur = this.drawPathWorld ? 2.2 : this.isWalking ? 1.15 : this.activeFbx ? Math.min(4.5, Math.max(2, this.activeFbx.ctx.fbxDuration)) : 3.2;
      const clip = await this._bakeCompositedClip({ track: null, duration: dur, fps: 24, clipName: 'teacher_idle', blendIn: 0.16 });
      this._idleClip = clip;
      if (!this.isSpeaking) this._playClip(clip, { loop: !this.drawPathWorld, startTime: 0 });
      this._clipRebuildNeeded = false;
    } finally {
      this._isRebuildingClip = false;
    }
  }

  // ---- Focus, Face-Front Turn, Board Sweep & Air Drawing ----

  setGesture(name = 'auto') {
    if (name === 'auto') {
      const choices = this.gesturePool.filter(g => g !== this.lastGesture);
      name = choices[Math.floor(Math.random() * choices.length)] || 'explain_open';
    }
    this.lastGesture = name;
    this.gesture = name;
    this.gestureTimer = 3.0;
    this._clipRebuildNeeded = true;
  }

  setPosture(posture = 'stand') { this.posture = posture; this._clipRebuildNeeded = true; }

  focusBoard(boardWorldPos, duration = 4.2, hand = 'right') {
    const p = boardWorldPos?.clone ? boardWorldPos.clone() : new THREE.Vector3(...boardWorldPos);
    this.focusMode = 'board';
    this.focusTimer = duration;
    this.gazeWorld.copy(p);
    this.faceToward(p, false);
    // Sweep across board naturally while writing!
    const sweepLeft = p.clone().add(new THREE.Vector3(-0.35, 0.08, 0));
    const sweepRight = p.clone().add(new THREE.Vector3(0.35, 0.04, 0));
    const sweepDown = p.clone().add(new THREE.Vector3(-0.25, -0.14, 0));
    this.drawPathWorld = [sweepLeft, sweepRight, sweepDown];
    this.pointAt(p, hand, duration);
  }

  drawPath(worldPoints, duration = 2.6) {
    if (!Array.isArray(worldPoints) || worldPoints.length < 2) return;
    this.drawPathWorld = worldPoints.map(p => (p.clone ? p.clone() : new THREE.Vector3(...p)));
    const mid = this.drawPathWorld[Math.floor(this.drawPathWorld.length / 2)];
    this.gazeWorld.copy(mid);
    this.faceToward(mid, false);
    this.focusMode = 'object';
    this.focusTimer = duration;
    this._clipRebuildNeeded = true;
  }

  pointAt(worldPos, hand = 'right', focusDuration = 3.2) {
    const p = worldPos?.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    if (hand === 'left') { this.ikLeftWorld = p; this.ikLeftWeight = 0.94; }
    else { this.ikRightWorld = p; this.ikRightWeight = 0.94; }
    this.gazeWorld.copy(p);
    if (this.focusMode !== 'board') { this.focusMode = 'object'; this.focusTimer = focusDuration; }
    this._clipRebuildNeeded = true;
  }

  clearIK(hand = 'both') {
    if (hand === 'right' || hand === 'both') { this.ikRightWeight = 0; this.drawPathWorld = null; }
    if (hand === 'left' || hand === 'both') this.ikLeftWeight = 0;
    if (this.focusMode === 'object') this.focusMode = 'student';
    this._clipRebuildNeeded = true;
  }

  lookAt(worldPos) { if (worldPos) { this.gazeWorld.copy(worldPos); this._clipRebuildNeeded = true; } }

  /**
   * Turns the skeleton's TRUE FRONT FACE (FACIAL_C_Jaw vector!) directly toward worldPos!
   */
  faceToward(worldPos, immediate = false) {
    const p = worldPos?.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    const dx = p.x - this.root.position.x;
    const dz = p.z - this.root.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      const offset = this.skelData?.basis?.fwdYawOffset ?? 0;
      this.targetYaw = Math.atan2(dx, dz) - offset;
      if (immediate) this.root.rotation.y = this.targetYaw;
    }
  }

  walkTo(worldPos, { lookAtPos = null, speed = 1.15 } = {}) {
    const target = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    target.y = 0;
    if (this.root.position.distanceTo(target) < 0.14) { if (lookAtPos) this.faceToward(lookAtPos, false); return; }
    this.walkTarget = target;
    this.walkEndLookAt = lookAtPos ? (lookAtPos.clone ? lookAtPos.clone() : new THREE.Vector3(...lookAtPos)) : null;
    this.walkSpeed = speed; this.isWalking = true; this.posture = 'walk';
    this._clipRebuildNeeded = true;
  }

  getHandWorldPosition(hand = 'right', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return (hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor).getWorldPosition(out);
  }
  getHandAnchor(hand = 'right') { return hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor; }

  // ---- Low-Latency Smooth Streaming Audio + Lip-Sync ----

  async startStreamingSpeech(sampleRate = 24000) {
    const ctx = await this._ensureAudioCtx();
    this._speechSessionId++;
    this._pcmStreamSampleRate = sampleRate;
    this._pcmBufferQueue = []; this._pcmQueuedSamples = 0; this._streamFirstChunkSent = false;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    this._visualClipQueue = []; this._currentVisualClip = null;
    this._streamNextPlayTime = ctx.currentTime + 0.04;
    this.isSpeaking = true;
    this.setGesture('auto');
    return this._speechSessionId;
  }

  async pushSpeechChunk(float32Samples, sessionId = this._speechSessionId) {
    if (sessionId !== this._speechSessionId || !float32Samples?.length) return;
    const ctx = await this._ensureAudioCtx();
    const buf = ctx.createBuffer(1, float32Samples.length, this._pcmStreamSampleRate);
    buf.getChannelData(0).set(float32Samples);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.015, this._streamNextPlayTime);
    src.start(startAt);
    this._streamNextPlayTime = startAt + buf.duration;
    this._activeSources.push(src);
    src.onended = () => { const i = this._activeSources.indexOf(src); if (i >= 0) this._activeSources.splice(i, 1); };

    const segStartAudioTime = startAt - this._pcmQueuedSamples / this._pcmStreamSampleRate;
    this._pcmBufferQueue.push({ samples: float32Samples, startAudioTime: segStartAudioTime });
    this._pcmQueuedSamples += float32Samples.length;

    const thresholdSamples = this._streamFirstChunkSent
      ? Math.round(this._pcmStreamSampleRate * 1.4)
      : Math.round(this._pcmStreamSampleRate * 0.42);
    if (this._pcmQueuedSamples >= thresholdSamples) await this._flushVisualSpeechSegment(sessionId);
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
    for (const item of this._pcmBufferQueue) { merged.set(item.samples, offset); offset += item.samples.length; }
    this._pcmBufferQueue = []; this._pcmQueuedSamples = 0; this._streamFirstChunkSent = true;

    const raw = analyzeSpeech(merged, this._pcmStreamSampleRate);
    const track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth, carryState: this._faceCarryState });
    this._faceCarryState = track.endState;

    const dur = raw.duration + 0.04;
    const clip = await this._bakeCompositedClip({ track, duration: dur, fps: 24, clipName: 'gemini_live_speech', blendIn: 0.14 });
    if (sessionId !== this._speechSessionId || !clip) return;
    this._visualClipQueue.push({ clip, startAudioTime: segAudioStart, duration: dur });
  }

  interruptSpeech() {
    this._speechSessionId++;
    for (const src of this._activeSources) { try { src.stop(); } catch {} }
    this._activeSources = [];
    this._pcmBufferQueue = []; this._pcmQueuedSamples = 0;
    this._visualClipQueue = []; this._currentVisualClip = null;
    this._faceCarryState = { jaw: 0, round: 0, wide: 0, close: 0 };
    if (this._fileAudio) { this._fileAudio.pause(); this._fileAudio.currentTime = 0; this._fileAudio = null; }
    this.isSpeaking = false; this.gesture = 'neutral'; this._clipRebuildNeeded = true;
  }

  async speakAudioFile(fileOrBlob) {
    this.interruptSpeech();
    const ctx = await this._ensureAudioCtx();
    const decoded = await ctx.decodeAudioData((await fileOrBlob.arrayBuffer()).slice(0));
    const n = decoded.length, mono = new Float32Array(n);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const ch = decoded.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += ch[i] / decoded.numberOfChannels;
    }
    const raw = analyzeSpeech(mono, decoded.sampleRate);
    const track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth });
    const clip = await this._bakeCompositedClip({ track, duration: raw.duration + 0.3, fps: raw.duration > 40 ? 20 : 24, clipName: 'file_speech', blendIn: 0.14 });
    if (this._fileAudioUrl) URL.revokeObjectURL(this._fileAudioUrl);
    this._fileAudioUrl = URL.createObjectURL(fileOrBlob);
    const audio = new Audio(this._fileAudioUrl); audio.preload = 'auto'; this._fileAudio = audio;
    this.isSpeaking = true; this._playClip(clip, { loop: false, startTime: 0 });
    await audio.play();
  }

  update(dt, elapsed, studentHeadWorld = null) {
    const safeDt = Math.min(dt, 0.05);
    this.bodyClock += safeDt;
    this.blinkClock += safeDt;

    if (studentHeadWorld) this.studentHeadWorld.lerp(studentHeadWorld, 1 - Math.exp(-safeDt * 8));

    if (this.focusMode !== 'student') {
      this.focusTimer -= safeDt;
      if (this.focusTimer <= 0) {
        this.focusMode = 'student';
        this.ikRightWeight = 0; this.ikLeftWeight = 0; this.drawPathWorld = null;
        this._clipRebuildNeeded = true;
      }
    }
    if (this.focusMode === 'student' && !this.isWalking) {
      this.gazeWorld.lerp(this.studentHeadWorld, 1 - Math.exp(-safeDt * 6));
      this.faceToward(this.studentHeadWorld, false);
    }

    if (this.isWalking && this.walkTarget) {
      const toDest = this.walkTarget.clone().sub(this.root.position); toDest.y = 0;
      const dist = toDest.length();
      if (dist < 0.06) {
        this.root.position.x = this.walkTarget.x; this.root.position.z = this.walkTarget.z;
        this.walkTarget = null; this.isWalking = false; this.posture = 'stand';
        if (this.walkEndLookAt) { this.faceToward(this.walkEndLookAt, false); this.walkEndLookAt = null; }
        this._clipRebuildNeeded = true;
      } else {
        this.root.position.addScaledVector(toDest.normalize(), Math.min(dist, this.walkSpeed * safeDt));
        const offset = this.skelData?.basis?.fwdYawOffset ?? 0;
        this.targetYaw = Math.atan2(toDest.x, toDest.z) - offset;
      }
    }

    let yawDiff = this.targetYaw - this.root.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.root.rotation.y += yawDiff * Math.min(1, safeDt * 6.0);

    if (this.isSpeaking) {
      this.gestureTimer -= safeDt;
      if (this.gestureTimer <= 0) this.setGesture('auto');
    }

    if (this._fileAudio && this.vsplatModel) {
      if (this._fileAudio.ended) { this._fileAudio = null; this.isSpeaking = false; this.gesture = 'neutral'; this._clipRebuildNeeded = true; }
      else if (!this._fileAudio.paused && Math.abs((this.vsplatModel.time || 0) - this._fileAudio.currentTime) > 0.14) this.vsplatModel.time = this._fileAudio.currentTime;
    } else if (this.isSpeaking && this.audioCtx) {
      const nowA = this.audioCtx.currentTime;
      while (this._visualClipQueue.length && nowA >= this._visualClipQueue[0].startAudioTime) {
        const seg = this._visualClipQueue.shift();
        this._currentVisualClip = seg;
        this._playClip(seg.clip, { loop: false, startTime: Math.max(0, nowA - seg.startAudioTime) });
      }
      if (this._currentVisualClip && this.vsplatModel) {
        const targetT = Math.max(0, nowA - this._currentVisualClip.startAudioTime);
        if (Math.abs((this.vsplatModel.time || 0) - targetT) > 0.14) this.vsplatModel.time = targetT;
      }
      if (!this._activeSources.length && !this._pcmQueuedSamples && !this._visualClipQueue.length && nowA > this._streamNextPlayTime + 0.12) {
        this.isSpeaking = false; this.gesture = 'neutral'; this._currentVisualClip = null; this._clipRebuildNeeded = true;
      }
    }

    this._idleRefreshTimer -= safeDt;
    if (this._clipRebuildNeeded && !this.isSpeaking && !this._isRebuildingClip && this._idleRefreshTimer <= 0) {
      this._idleRefreshTimer = 0.85;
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