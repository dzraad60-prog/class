import * as THREE from 'three';
import { VSplatLoader, SplatClipLoader } from '@viggle/splat-engine-three';

// ============================================================================
// 1. PRESERVED GLB / MIXAMO RETARGETING / LIP-SYNC ENGINE (from reference lab)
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

function bakeFrameTimes(bake) {
  const M = Math.max(2, Math.ceil(bake.duration * bake.fps) + 1);
  return Array.from({ length: M }, (_, k) => k / bake.fps);
}

function writeClipGlb(json, bin, joints, rotArr, transArr, frameTimes, clipName) {
  const N = frameTimes.length;
  makeQuatContinuous(joints, rotArr, N);
  const chunks = [];
  let binLen = json.buffers[0].byteLength;
  const base = bin.subarray(0, binLen);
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
  for (const n of joints) {
    const rAcc = addAccessor(rotArr.get(n), 'VEC4', N);
    const tAcc = addAccessor(transArr.get(n), 'VEC3', N);
    samplers.push({ input: timeAcc, output: rAcc, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'rotation' } });
    samplers.push({ input: timeAcc, output: tAcc, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'translation' } });
  }
  json.animations = [{ name: clipName ?? 'mixamo_clip', samplers, channels }];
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

export function buildTrack(raw, { smooth = 1 } = {}) {
  const dt = 1 / raw.fps;
  const n = raw.n;
  const one = (src, atk, rel) => {
    const out = new Float32Array(n);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const tau = (src[i] > y ? atk : rel) * smooth;
      y += (src[i] - y) * (1 - Math.exp(-dt / tau));
      out[i] = y;
    }
    return out;
  };
  return {
    fps: raw.fps,
    n,
    duration: raw.duration,
    jaw: one(raw.jaw, 0.03, 0.085),
    round: one(raw.round, 0.045, 0.1),
    wide: one(raw.wide, 0.045, 0.1),
    close: one(raw.close, 0.02, 0.04)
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
  constructor(skeletonBuffer, { track = null, gains = {}, lead = 0.05, blink = null, blinkTimeOffset = 0 } = {}) {
    const { json } = readGlb(skeletonBuffer);
    const nodes = json.nodes;
    const n = nodes.length;
    const par = new Array(n).fill(-1);
    nodes.forEach((nd, i) => (nd.children || []).forEach(c => { par[c] = i; }));
    const wq = new Array(n);
    const wp = new Array(n);
    const done = new Array(n).fill(false);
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
    for (let i = 0; i < n; i++) world(i);
    const byName = new Map();
    nodes.forEach((nd, i) => {
      if (nd.name) byName.set(nd.name, i);
    });
    const spec = name => {
      const i = byName.get(name);
      if (i === undefined) return null;
      return {
        name,
        q0: nodes[i].rotation || [0, 0, 0, 1],
        t0: nodes[i].translation || [0, 0, 0],
        Pq: par[i] >= 0 ? wq[par[i]] : [0, 0, 0, 1],
        p0: wp[i],
        side: name.startsWith('FACIAL_L_') ? 1 : name.startsWith('FACIAL_R_') ? -1 : 0
      };
    };
    const G = names => names.map(spec).filter(Boolean);
    const LR = base => [`FACIAL_L_${base}`, `FACIAL_R_${base}`];

    this.jawSpec = spec('FACIAL_C_Jaw');
    this.ok = !!this.jawSpec;
    this.pivot = this.ok ? this.jawSpec.p0 : [0, 0, 0];
    this.jawRot = G(['FACIAL_C_Jaw', 'FACIAL_C_LowerLipRotation']);
    this.follow = [
      ...LR('12IPV_UnderChin3').map(s => [s, 1]),
      ...LR('12IPV_UnderChin5').map(s => [s, 1]),
      ...LR('12IPV_UnderChin6').map(s => [s, 1]),
      ...LR('JawBulge').map(s => [s, 0.6]),
      ...LR('Masseter').map(s => [s, 0.4])
    ].map(([s, k]) => ({ s: spec(s), k })).filter(o => o.s);
    this.upper = G(['FACIAL_C_LipUpper', ...LR('LipUpper'), ...LR('LipUpperOuter')]);
    this.upperSkin = G(['FACIAL_C_12IPV_LipUpperSkin1', 'FACIAL_C_12IPV_LipUpperSkin2', ...LR('12IPV_LipUpperSkin')]);
    this.lower = G(['FACIAL_C_MouthLower']);
    this.lowerSkin = G(['FACIAL_C_12IPV_LipLowerSkin1', ...LR('12IPV_LipLowerSkin'), ...LR('12IPV_LipLowerOuterSkin1')]);
    this.corners = G(LR('LipCorner'));
    this.cheeks = G([...LR('CheekLower'), ...LR('NasolabialBulge')]);
    const jointSet = new Set(json.skins?.[0]?.joints ?? []);
    const lidNames = nodes
      .map(nd => nd.name || '')
      .filter(x => /^FACIAL_[LR]_Eyelid(Upper|Lower)/.test(x) && jointSet.has(byName.get(x)));
    this.lidUpper = G(lidNames.filter(x => /Upper/.test(x)));
    this.lidLower = G(lidNames.filter(x => /Lower/.test(x)));
    this.lidCount = lidNames.length;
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
// 2. SKELETON ANALYZER + LAYERED BODY/GESTURE/IK COMPOSITOR
// ============================================================================

const _euler = new THREE.Euler();
const _qTmp = new THREE.Quaternion();
const _qTmp2 = new THREE.Quaternion();
const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vTmp3 = new THREE.Vector3();

/**
 * Precomputes static skeleton topology and rest world transforms once when skeleton.glb loads,
 * making real-time / per-chunk clip compositing fast enough for Quest WebXR.
 */
function parseSkeletonData(skeletonBuffer) {
  const { json, bin } = readGlb(skeletonBuffer);
  const nodes = json.nodes;
  if (!json.skins?.[0]?.joints?.length) {
    throw new Error('Skeleton GLB has no skin joints.');
  }
  if (!nodes.some(n => n.name === 'FACIAL_C_Jaw')) {
    throw new Error('Skeleton GLB is missing FACIAL_C_Jaw.');
  }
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

  if (tgtOrder.length !== joints.length) {
    throw new Error('Skeleton joint hierarchy is not a single connected tree');
  }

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

  return { json, bin, nodes, joints, tgtParent, rootNode, tgtOrder, tgtByName, restT, restQ, W0, W0rot, W0pos };
}

/**
 * Preserved core FBX retargeter returning an FBX sampling context compatible with layered compositing.
 */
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

/**
 * Analytical 2-bone arm IK solver in character-local space.
 * Computes world-aligned delta rotations for upperarm and lowerarm so the hand reaches targetLocalPos.
 */
function solveTwoBoneArmIK(skel, worldPosMap, worldRotMap, sideSuffix, targetLocalPos, weight = 1) {
  if (weight <= 0.01 || !targetLocalPos) return null;
  const upperN = skel.tgtByName.get(`upperarm${sideSuffix}`);
  const lowerN = skel.tgtByName.get(`lowerarm${sideSuffix}`);
  const handN = skel.tgtByName.get(`hand${sideSuffix}`);
  if (upperN === undefined || lowerN === undefined || handN === undefined) return null;

  const S = worldPosMap.get(upperN);
  const E = worldPosMap.get(lowerN);
  const H = worldPosMap.get(handN);
  if (!S || !E || !H) return null;

  const L1 = S.distanceTo(E);
  const L2 = E.distanceTo(H);
  const toTarget = _vTmp1.copy(targetLocalPos).sub(S);
  const maxReach = (L1 + L2) * 0.985;
  const minReach = Math.abs(L1 - L2) + 0.04;
  const d = THREE.MathUtils.clamp(toTarget.length(), minReach, maxReach);
  const dir = toTarget.clone().normalize();

  // Cosine law for shoulder & elbow interior angles
  const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const angA = Math.acos(cosA);

  // Pole direction: elbows point backward (-Z) and slightly outward
  const sideSign = sideSuffix === '_r' ? 1 : -1;
  const pole = new THREE.Vector3(sideSign * 0.45, -0.3, -0.85).normalize();
  const bendPlaneNormal = new THREE.Vector3().crossVectors(dir, pole);
  if (bendPlaneNormal.lengthSq() < 1e-4) bendPlaneNormal.set(0, 1, 0);
  bendPlaneNormal.normalize();
  const orthoPole = new THREE.Vector3().crossVectors(bendPlaneNormal, dir).normalize();

  const desiredUpperDir = dir.clone().multiplyScalar(Math.cos(angA)).addScaledVector(orthoPole, Math.sin(angA)).normalize();
  const desiredElbow = S.clone().addScaledVector(desiredUpperDir, L1);
  const desiredLowerDir = dir.clone().multiplyScalar(d).sub(desiredUpperDir.clone().multiplyScalar(L1)).normalize();

  const curUpperDir = E.clone().sub(S).normalize();
  const curLowerDir = H.clone().sub(E).normalize();

  const qUpperDelta = new THREE.Quaternion().setFromUnitVectors(curUpperDir, desiredUpperDir);
  const rotatedCurLower = curLowerDir.clone().applyQuaternion(qUpperDelta);
  const qLowerDelta = new THREE.Quaternion().setFromUnitVectors(rotatedCurLower, desiredLowerDir);

  if (weight < 0.999) {
    qUpperDelta.slerp(new THREE.Quaternion(), 1 - weight);
    qLowerDelta.slerp(new THREE.Quaternion(), 1 - weight);
  }

  return {
    upperN,
    lowerN,
    handN,
    qUpperWorld: qUpperDelta.clone().multiply(worldRotMap.get(upperN)),
    qLowerWorld: qLowerDelta.clone().multiply(qUpperDelta).multiply(worldRotMap.get(lowerN)),
    elbowPos: desiredElbow,
    handPos: S.clone().addScaledVector(dir, d)
  };
}

/**
 * Multi-layer compositor producing a complete SplatClip GLB.
 * Combines:
 *  Layer 0: Retargeted FBX body OR procedural locomotion / weight-shift / squat / lean
 *  Layer 1: Contextual upper-body teacher gestures
 *  Layer 2: 2-bone analytical arm IK + neck/head gaze IK
 *  Layer 3: LipSyncFace speech + automatic blinking
 */
export function buildCombinedClip(skel, {
  fbxCtx = null,
  fbxTimeOffset = 0,
  face = null,
  duration = 4,
  fps = 24,
  clipName = 'teacher_clip',
  locomotionSpeed = 0,
  posture = 'stand',       // 'stand' | 'lean_desk' | 'squat' | 'walk'
  gesture = 'neutral',     // 'neutral' | 'explain_open' | 'raise_finger' | 'compare_hands' | 'present_demo' | 'nod_yes' | 'think'
  gestureTimeOffset = 0,
  ikRightLocal = null,
  ikRightWeight = 0,
  ikLeftLocal = null,
  ikLeftWeight = 0,
  gazeLocal = null,
  gazeWeight = 0.7
} = {}) {
  const frameTimes = bakeFrameTimes({ duration: Math.max(0.15, duration), fps });
  const N = frameTimes.length;
  const rotArr = new Map(skel.joints.map(n => [n, new Float32Array(N * 4)]));
  const transArr = new Map(skel.joints.map(n => [n, new Float32Array(N * 3)]));

  const pelvisNode = skel.tgtByName.get('pelvis');
  const spine1 = skel.tgtByName.get('spine_01');
  const spine2 = skel.tgtByName.get('spine_02');
  const spine3 = skel.tgtByName.get('spine_03');
  const neck1 = skel.tgtByName.get('neck_01');
  const headNode = skel.tgtByName.get('head');
  const uArmR = skel.tgtByName.get('upperarm_r');
  const lArmR = skel.tgtByName.get('lowerarm_r');
  const uArmL = skel.tgtByName.get('upperarm_l');
  const lArmL = skel.tgtByName.get('lowerarm_l');
  const thighL = skel.tgtByName.get('thigh_l');
  const calfL = skel.tgtByName.get('calf_l');
  const thighR = skel.tgtByName.get('thigh_r');
  const calfR = skel.tgtByName.get('calf_r');

  const applyDeltaWorld = (Dt, node, axisX, axisY, axisZ) => {
    if (node === undefined) return;
    _euler.set(axisX, axisY, axisZ, 'XYZ');
    _qTmp.setFromEuler(_euler);
    Dt.get(node).premultiply(_qTmp);
  };

  let lastHandRight = new THREE.Vector3();
  let lastHandLeft = new THREE.Vector3();

  for (let f = 0; f < N; f++) {
    const t = frameTimes[f];
    const gt = t + gestureTimeOffset;
    const Dt = new Map();
    let pelvisDeltaPos = new THREE.Vector3(0, 0, 0);

    // ---- LAYER 0: Base Body (FBX or Procedural Locomotion / Posture) ----
    if (fbxCtx) {
      const tAbs = t + fbxTimeOffset;
      const tEval = fbxCtx.fbxDuration > 1e-6
        ? fbxCtx.fbxT0 + (tAbs % fbxCtx.fbxDuration)
        : fbxCtx.fbxT0;
      const Ws = fbxCtx.srcWorlds(fbxCtx.srcLocals(tEval));
      for (const n of skel.tgtOrder) {
        if (n === skel.rootNode) {
          Dt.set(n, new THREE.Quaternion());
          continue;
        }
        if (!fbxCtx.srcOfTgt.has(n)) {
          Dt.set(n, Dt.get(skel.tgtParent.get(n)).clone());
          continue;
        }
        const si = fbxCtx.srcOfTgt.get(n);
        const Ds = vsQuatOf(Ws[si]).multiply(vsQuatOf(fbxCtx.srcRestW[si]).invert());
        const Dfull = fbxCtx.qB.clone().multiply(Ds).multiply(fbxCtx.qBinv);
        const ci = fbxCtx.childInfo.get(n);
        if (!ci) {
          Dt.set(n, Dfull);
          continue;
        }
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
      pelvisDeltaPos.y += dy;
    } else {
      for (const n of skel.tgtOrder) Dt.set(n, new THREE.Quaternion());

      const breath = Math.sin(gt * 1.8) * 0.02;
      const sway = Math.sin(gt * 0.85) * 0.025;
      applyDeltaWorld(Dt, spine2, breath, sway * 0.5, 0);
      applyDeltaWorld(Dt, spine3, breath * 0.8, 0, sway * 0.6);

      // Natural relaxed arms at sides by default (away from T-pose!)
      applyDeltaWorld(Dt, uArmR, 0.08, 0.06, -1.12);
      applyDeltaWorld(Dt, lArmR, 0.25, 0.18, -0.05);
      applyDeltaWorld(Dt, uArmL, 0.08, -0.06, 1.12);
      applyDeltaWorld(Dt, lArmL, 0.25, -0.18, 0.05);

      if (posture === 'walk' || locomotionSpeed > 0.05) {
        const stride = gt * 5.8;
        const amp = Math.min(1, locomotionSpeed * 0.9);
        const legSwing = Math.sin(stride) * 0.42 * amp;
        const kneeL = Math.max(0, -Math.cos(stride)) * 0.55 * amp;
        const kneeR = Math.max(0, Math.cos(stride)) * 0.55 * amp;
        applyDeltaWorld(Dt, thighL, -legSwing, 0, 0);
        applyDeltaWorld(Dt, calfL, kneeL, 0, 0);
        applyDeltaWorld(Dt, thighR, legSwing, 0, 0);
        applyDeltaWorld(Dt, calfR, kneeR, 0, 0);
        // Counter-swing arms
        applyDeltaWorld(Dt, uArmR, -legSwing * 0.55, 0, 0);
        applyDeltaWorld(Dt, uArmL, legSwing * 0.55, 0, 0);
        pelvisDeltaPos.y += Math.abs(Math.sin(stride)) * 0.025 * amp;
      } else if (posture === 'squat') {
        pelvisDeltaPos.y -= 0.34;
        applyDeltaWorld(Dt, thighL, -0.85, 0, 0.12);
        applyDeltaWorld(Dt, calfL, 1.55, 0, 0);
        applyDeltaWorld(Dt, thighR, -0.85, 0, -0.12);
        applyDeltaWorld(Dt, calfR, 1.55, 0, 0);
        applyDeltaWorld(Dt, spine1, 0.32, 0, 0);
      } else if (posture === 'lean_desk') {
        pelvisDeltaPos.x += 0.04;
        applyDeltaWorld(Dt, spine1, 0.1, 0.08, -0.09);
        applyDeltaWorld(Dt, uArmR, 0.25, -0.15, 0.35);
        applyDeltaWorld(Dt, lArmR, 0.4, 0, 0);
      }
    }

    // ---- LAYER 1: Contextual Teacher Gestures (additive upper-body) ----
    if (gesture !== 'neutral') {
      const gWave = Math.sin(gt * 3.1);
      const gPulse = 0.5 + 0.5 * Math.sin(gt * 2.4);
      if (gesture === 'explain_open') {
        applyDeltaWorld(Dt, uArmR, 0.55 + gWave * 0.12, -0.35, 0.45);
        applyDeltaWorld(Dt, lArmR, 0.85 + gPulse * 0.15, -0.45, 0.2);
        applyDeltaWorld(Dt, uArmL, 0.45 - gWave * 0.1, 0.32, -0.38);
        applyDeltaWorld(Dt, lArmL, 0.78, 0.4, -0.15);
      } else if (gesture === 'raise_finger') {
        applyDeltaWorld(Dt, uArmR, 0.85, -0.25, 0.55);
        applyDeltaWorld(Dt, lArmR, 1.25 + gWave * 0.14, 0.1, 0.15);
      } else if (gesture === 'compare_hands') {
        applyDeltaWorld(Dt, uArmR, 0.6 + gWave * 0.16, -0.2, 0.38);
        applyDeltaWorld(Dt, lArmR, 0.95, 0, 0);
        applyDeltaWorld(Dt, uArmL, 0.6 - gWave * 0.16, 0.2, -0.38);
        applyDeltaWorld(Dt, lArmL, 0.95, 0, 0);
      } else if (gesture === 'present_demo') {
        applyDeltaWorld(Dt, uArmR, 0.78, -0.3, 0.32);
        applyDeltaWorld(Dt, lArmR, 0.55, -0.3, 0.1);
        applyDeltaWorld(Dt, spine2, 0.08, -0.1, 0);
      } else if (gesture === 'nod_yes') {
        applyDeltaWorld(Dt, headNode, 0.16 + Math.sin(gt * 6.5) * 0.14, 0, 0);
      } else if (gesture === 'think') {
        applyDeltaWorld(Dt, uArmR, 0.7, -0.45, 0.3);
        applyDeltaWorld(Dt, lArmR, 1.65, 0.35, 0.3);
        applyDeltaWorld(Dt, headNode, 0.08, 0.14, 0.08);
      }
    }

    // Compute propagated world positions & rotations for FK / IK
    const Wpos = new Map();
    const Wrot = new Map();
    for (const n of skel.tgtOrder) {
      if (n === skel.rootNode) {
        Wpos.set(n, new THREE.Vector3(0, 0, 0));
        Wrot.set(n, new THREE.Quaternion());
        continue;
      }
      const p = skel.tgtParent.get(n);
      const localT = skel.restT.get(n).clone();
      if (n === pelvisNode) localT.add(pelvisDeltaPos);
      const wp = Wpos.get(p).clone().add(localT.applyQuaternion(Wrot.get(p)));
      const wr = Dt.get(n).clone().multiply(skel.W0rot.get(n));
      Wpos.set(n, wp);
      Wrot.set(n, wr);
    }

    // ---- LAYER 2: Analytical 2-Bone Arm IK + Gaze IK ----
    if (ikRightWeight > 0.01 && ikRightLocal) {
      const ik = solveTwoBoneArmIK(skel, Wpos, Wrot, '_r', ikRightLocal, ikRightWeight);
      if (ik) {
        Wrot.set(ik.upperN, ik.qUpperWorld);
        Wrot.set(ik.lowerN, ik.qLowerWorld);
        Wpos.set(ik.lowerN, ik.elbowPos);
        Wpos.set(ik.handN, ik.handPos);
        Dt.set(ik.upperN, ik.qUpperWorld.clone().multiply(skel.W0rot.get(ik.upperN).clone().invert()));
        Dt.set(ik.lowerN, ik.qLowerWorld.clone().multiply(skel.W0rot.get(ik.lowerN).clone().invert()));
      }
    }
    if (ikLeftWeight > 0.01 && ikLeftLocal) {
      const ik = solveTwoBoneArmIK(skel, Wpos, Wrot, '_l', ikLeftLocal, ikLeftWeight);
      if (ik) {
        Wrot.set(ik.upperN, ik.qUpperWorld);
        Wrot.set(ik.lowerN, ik.qLowerWorld);
        Wpos.set(ik.lowerN, ik.elbowPos);
        Wpos.set(ik.handN, ik.handPos);
        Dt.set(ik.upperN, ik.qUpperWorld.clone().multiply(skel.W0rot.get(ik.upperN).clone().invert()));
        Dt.set(ik.lowerN, ik.qLowerWorld.clone().multiply(skel.W0rot.get(ik.lowerN).clone().invert()));
      }
    }

    if (gazeWeight > 0.01 && gazeLocal && headNode !== undefined) {
      const headP = Wpos.get(headNode);
      const lookDir = _vTmp1.copy(gazeLocal).sub(headP);
      if (lookDir.lengthSq() > 0.01) {
        lookDir.normalize();
        const yaw = THREE.MathUtils.clamp(Math.atan2(lookDir.x, lookDir.z), -0.68, 0.68) * gazeWeight;
        const pitch = THREE.MathUtils.clamp(-Math.asin(THREE.MathUtils.clamp(lookDir.y, -0.85, 0.85)), -0.45, 0.45) * gazeWeight;
        if (neck1 !== undefined) applyDeltaWorld(Dt, neck1, pitch * 0.35, yaw * 0.35, 0);
        applyDeltaWorld(Dt, headNode, pitch * 0.65, yaw * 0.65, 0);
      }
    }

    const hr = skel.tgtByName.get('hand_r');
    const hl = skel.tgtByName.get('hand_l');
    if (hr !== undefined && Wpos.get(hr)) lastHandRight.copy(Wpos.get(hr));
    if (hl !== undefined && Wpos.get(hl)) lastHandLeft.copy(Wpos.get(hl));

    // Write local rotations and translations into GLB buffers
    for (const n of skel.tgtOrder) {
      const wGlb = Dt.get(n).clone().multiply(skel.W0rot.get(n));
      let rOut;
      if (n === skel.rootNode) {
        rOut = new THREE.Quaternion();
      } else if (skel.tgtParent.get(n) === skel.rootNode) {
        rOut = wGlb;
      } else {
        const p = skel.tgtParent.get(n);
        rOut = Dt.get(p).clone().multiply(skel.W0rot.get(p)).invert().multiply(wGlb);
      }

      const tOut = skel.restT.get(n).clone();
      if (n === pelvisNode) tOut.add(pelvisDeltaPos);
      if (n === skel.rootNode) tOut.set(0, 0, 0);

      rotArr.get(n).set([rOut.x, rOut.y, rOut.z, rOut.w], f * 4);
      transArr.get(n).set([tOut.x, tOut.y, tOut.z], f * 3);
    }

    // ---- LAYER 3: Facial Lip-Sync + Blinking ----
    if (face) {
      face.setFrame(t);
      for (const n of skel.tgtOrder) {
        const o = face.pose(skel.nodes[n].name);
        if (o) {
          rotArr.get(n).set(o.q, f * 4);
          transArr.get(n).set(o.t, f * 3);
        }
      }
    }
  }

  const jsonClone = structuredClone(skel.json);
  const clipGlb = writeClipGlb(jsonClone, skel.bin, skel.joints, rotArr, transArr, frameTimes, clipName);
  return { clipGlb, lastHandRight, lastHandLeft };
}

// ============================================================================
// 3. TEACHER EMBODIMENT CONTROLLER (VSplat + Skeleton Proxy + Audio Sync)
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
    this.root.position.set(-0.95, 0, -2.15);
    this.scene.add(this.root);

    this.rightHandAnchor = new THREE.Object3D();
    this.rightHandAnchor.position.set(-0.24, 1.05, 0.28);
    this.leftHandAnchor = new THREE.Object3D();
    this.leftHandAnchor.position.set(0.24, 1.05, 0.28);
    this.headAnchor = new THREE.Object3D();
    this.headAnchor.position.set(0, 1.56, 0);
    this.root.add(this.rightHandAnchor, this.leftHandAnchor, this.headAnchor);

    this.skeletonBytes = null;
    this.skelData = null;
    this.vsplatModel = null;
    this.skeletonProxy = null;
    this.fbxLoaderClass = null;
    this.activeFbx = null; // { name, bytes, ctx }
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

    // IK & Gaze targets (world space)
    this.ikRightWorld = null;
    this.ikRightWeight = 0;
    this.ikLeftWorld = null;
    this.ikLeftWeight = 0;
    this.gazeWorld = new THREE.Vector3(0, 1.45, 0.65);
    this.gazeWeight = 0.75;

    // Locomotion state
    this.walkTarget = null;
    this.walkEndLookAt = null;
    this.walkSpeed = 1.15;
    this.isWalking = false;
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
    this._visualClipQueue = []; // { clip, startAudioTime, duration }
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

  /**
   * Automatically fetches models/skeleton.glb from the configured GitHub repository URL.
   */
  async loadSkeletonFromRepo(customUrl = null) {
    const url = customUrl || (this.repoBaseUrl + this.skeletonPath);
    this.onStatus(`Loading skeleton from ${url}…`);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch skeleton.glb (${res.status} ${res.statusText}) at ${url}`);
    }
    const bytes = await res.arrayBuffer();
    return this.loadSkeletonBytes(bytes, url);
  }

  loadSkeletonBytes(arrayBuffer, label = 'skeleton.glb') {
    this.skeletonBytes = arrayBuffer;
    this.skelData = parseSkeletonData(arrayBuffer);
    if (!this.vsplatModel) {
      this._buildSkeletonProxyVisual();
    }
    this._clipRebuildNeeded = true;
    this.onStatus(`Skeleton loaded (${this.skelData.joints.length} joints) from ${label}.`);
    this.refreshIdleClip().catch(e => this.onError(e));
    return this.skelData;
  }

  /**
   * Clean geometric proxy built strictly from models/skeleton.glb joints so the classroom
   * has a physical embodied rig before a .vsplat file is uploaded/configured.
   */
  _buildSkeletonProxyVisual() {
    if (this.skeletonProxy) {
      this.root.remove(this.skeletonProxy);
      this.skeletonProxy.traverse(n => {
        n.geometry?.dispose?.();
        n.material?.dispose?.();
      });
    }
    if (!this.skelData) return;

    const proxy = new THREE.Group();
    proxy.name = 'skeleton_proxy_rig';
    const boneMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.45, metalness: 0.15 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.4 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });

    const headPos = this.skelData.W0pos.get(this.skelData.tgtByName.get('head')) || new THREE.Vector3(0, 1.56, 0);
    const pelvisPos = this.skelData.W0pos.get(this.skelData.tgtByName.get('pelvis')) || new THREE.Vector3(0, 0.95, 0);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.44, 6, 12), boneMat);
    torso.position.set(0, pelvisPos.y + 0.28, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), headMat);
    head.position.copy(headPos);

    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), eyeMat);
      eye.position.set(headPos.x + sx * 0.04, headPos.y + 0.02, headPos.z + 0.1);
      proxy.add(eye);
    }

    const rArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.46, 4, 10), boneMat);
    rArm.position.set(-0.22, 1.18, 0.05);
    const lArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.46, 4, 10), boneMat);
    lArm.position.set(0.22, 1.18, 0.05);
    const rLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.72, 4, 10), boneMat);
    rLeg.position.set(-0.1, 0.45, 0);
    const lLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.72, 4, 10), boneMat);
    lLeg.position.set(0.1, 0.45, 0);

    proxy.add(torso, head, rArm, lArm, rLeg, lLeg);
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
    this.onStatus(`VSplat teacher loaded: ${label}`);
    await this.refreshIdleClip();
    return model;
  }

  async loadMixamoFbxFromBytes(bytes, name = 'animation.fbx') {
    if (!this.skeletonBytes) throw new Error('Skeleton GLB must be loaded before retargeting FBX.');
    const Loader = await this._getFBXLoader();
    const ctx = retargetFbxToGlb(Loader, this.skeletonBytes, bytes);
    this.activeFbx = { name, bytes, ctx };
    this._clipRebuildNeeded = true;
    await this.refreshIdleClip();
    this.onStatus(`Mixamo FBX retargeted: ${name}`);
  }

  clearMixamoFbx() {
    this.activeFbx = null;
    this._clipRebuildNeeded = true;
    this.refreshIdleClip().catch(e => this.onError(e));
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

  async _bakeCompositedClip({ track = null, duration = 4.5, fps = 22, clipName = 'teacher_idle' } = {}) {
    if (!this.skelData || !this.skeletonBytes) return null;
    const face = new LipSyncFace(this.skeletonBytes, {
      track,
      gains: { jaw: this.lipSyncSettings.jaw, lips: this.lipSyncSettings.lips },
      lead: this.lipSyncSettings.lead,
      blink: this.blinkEnabled ? { amount: 1, horizon: 120 } : null,
      blinkTimeOffset: this.blinkClock
    });

    const { clipGlb, lastHandRight, lastHandLeft } = buildCombinedClip(this.skelData, {
      fbxCtx: this.activeFbx?.ctx || null,
      fbxTimeOffset: this.bodyClock,
      face,
      duration,
      fps,
      clipName,
      locomotionSpeed: this.isWalking ? this.walkSpeed : 0,
      posture: this.isWalking ? 'walk' : this.posture,
      gesture: this.gesture,
      gestureTimeOffset: this.bodyClock,
      ikRightLocal: this._worldToLocal(this.ikRightWorld),
      ikRightWeight: this.ikRightWeight,
      ikLeftLocal: this._worldToLocal(this.ikLeftWorld),
      ikLeftWeight: this.ikLeftWeight,
      gazeLocal: this._worldToLocal(this.gazeWorld),
      gazeWeight: this.gazeWeight
    });

    // Keep hand anchors matched to the skeleton's FK/IK wrist pose
    if (lastHandRight.lengthSq() > 0.001) this.rightHandAnchor.position.copy(lastHandRight);
    if (lastHandLeft.lengthSq() > 0.001) this.leftHandAnchor.position.copy(lastHandLeft);

    return await this.clipLoader.parseAsync(clipGlb);
  }

  async refreshIdleClip() {
    if (!this.vsplatModel || !this.skelData || this._isRebuildingClip) return;
    this._isRebuildingClip = true;
    try {
      const dur = this.isWalking ? 1.4 : this.activeFbx ? Math.min(6, Math.max(2, this.activeFbx.ctx.fbxDuration)) : 5.0;
      const clip = await this._bakeCompositedClip({
        track: null,
        duration: dur,
        fps: 20,
        clipName: this.isWalking ? 'teacher_walk' : 'teacher_idle'
      });
      this._idleClip = clip;
      if (!this.isSpeaking) {
        this._playClip(clip, { loop: true, startTime: 0 });
      }
      this._clipRebuildNeeded = false;
    } finally {
      this._isRebuildingClip = false;
    }
  }

  // ---- Physical Embodiment Actions ----

  setGesture(name = 'auto') {
    if (name === 'auto') {
      const choices = this.gesturePool.filter(g => g !== this.lastGesture);
      name = choices[Math.floor(Math.random() * choices.length)] || 'explain_open';
    }
    this.lastGesture = name;
    this.gesture = name;
    this.gestureTimer = 2.6;
    this._clipRebuildNeeded = true;
  }

  setPosture(posture = 'stand') {
    this.posture = posture;
    this._clipRebuildNeeded = true;
  }

  pointAt(worldPos, hand = 'right') {
    const p = worldPos?.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    if (hand === 'left') {
      this.ikLeftWorld = p;
      this.ikLeftWeight = 0.92;
    } else {
      this.ikRightWorld = p;
      this.ikRightWeight = 0.92;
    }
    this.gazeWorld = p.clone();
    this._clipRebuildNeeded = true;
  }

  clearIK(hand = 'both') {
    if (hand === 'right' || hand === 'both') this.ikRightWeight = 0;
    if (hand === 'left' || hand === 'both') this.ikLeftWeight = 0;
    this._clipRebuildNeeded = true;
  }

  lookAt(worldPos) {
    if (!worldPos) return;
    this.gazeWorld = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    this._clipRebuildNeeded = true;
  }

  walkTo(worldPos, { lookAtPos = null, speed = 1.15 } = {}) {
    const target = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    target.y = 0;
    if (this.root.position.distanceTo(target) < 0.14) {
      if (lookAtPos) this.faceToward(lookAtPos);
      return;
    }
    this.walkTarget = target;
    this.walkEndLookAt = lookAtPos ? (lookAtPos.clone ? lookAtPos.clone() : new THREE.Vector3(...lookAtPos)) : null;
    this.walkSpeed = speed;
    this.isWalking = true;
    this.posture = 'walk';
    this._clipRebuildNeeded = true;
  }

  faceToward(worldPos) {
    const p = worldPos.clone ? worldPos.clone() : new THREE.Vector3(...worldPos);
    const dx = p.x - this.root.position.x;
    const dz = p.z - this.root.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.root.rotation.y = Math.atan2(dx, dz);
    }
    this.lookAt(p);
  }

  getHandWorldPosition(hand = 'right', out = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    const anchor = hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
    return anchor.getWorldPosition(out);
  }

  getHandAnchor(hand = 'right') {
    return hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
  }

  // ---- Streaming Gemini Live 24 kHz PCM Lip-Sync & Audio Playback ----

  async startStreamingSpeech(sampleRate = 24000) {
    const ctx = await this._ensureAudioCtx();
    this._speechSessionId++;
    this._pcmStreamSampleRate = sampleRate;
    this._pcmBufferQueue = [];
    this._pcmQueuedSamples = 0;
    this._streamFirstChunkSent = false;
    this._visualClipQueue = [];
    this._currentVisualClip = null;
    this._streamNextPlayTime = ctx.currentTime + 0.04;
    this.isSpeaking = true;
    if (this.gesture === 'neutral') this.setGesture('auto');
    return this._speechSessionId;
  }

  async pushSpeechChunk(float32Samples, sessionId = this._speechSessionId) {
    if (sessionId !== this._speechSessionId || !float32Samples?.length) return;
    const ctx = await this._ensureAudioCtx();

    // 1. Schedule seamless audio playback immediately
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

    // 2. Accumulate short segments for incremental LipSyncFace baking
    const segStartAudioTime = startAt - this._pcmQueuedSamples / this._pcmStreamSampleRate;
    this._pcmBufferQueue.push({ samples: float32Samples, startAudioTime: segStartAudioTime });
    this._pcmQueuedSamples += float32Samples.length;

    const thresholdSamples = this._streamFirstChunkSent
      ? Math.round(this._pcmStreamSampleRate * 0.72)
      : Math.round(this._pcmStreamSampleRate * 0.28);

    if (this._pcmQueuedSamples >= thresholdSamples) {
      await this._flushVisualSpeechSegment(sessionId);
    }
  }

  async finishStreamingSpeech(sessionId = this._speechSessionId) {
    if (sessionId !== this._speechSessionId) return;
    if (this._pcmQueuedSamples > 0) {
      await this._flushVisualSpeechSegment(sessionId);
    }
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
    const track = buildTrack(raw, { smooth: this.lipSyncSettings.smooth });
    const dur = raw.duration + 0.06;
    const clip = await this._bakeCompositedClip({
      track,
      duration: dur,
      fps: 22,
      clipName: 'gemini_live_speech'
    });
    if (sessionId !== this._speechSessionId || !clip) return;

    this._visualClipQueue.push({
      clip,
      startAudioTime: segAudioStart,
      duration: dur
    });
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

    if (this._fileAudio) {
      this._fileAudio.pause();
      this._fileAudio.currentTime = 0;
      this._fileAudio = null;
    }
    this.isSpeaking = false;
    this.gesture = 'neutral';
    this._playClip(this._idleClip, { loop: true, startTime: 0 });
  }

  /**
   * Plays a full audio file/blob with exact lip-sync (preserving lab file workflow).
   */
  async speakAudioFile(fileOrBlob) {
    this.interruptSpeech();
    const ctx = await this._ensureAudioCtx();
    const ab = await fileOrBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab.slice(0));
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
      fps: raw.duration > 40 ? 20 : 28,
      clipName: 'file_speech_lipsync'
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

  update(dt, elapsed) {
    const safeDt = Math.min(dt, 0.05);
    this.bodyClock += safeDt;
    this.blinkClock += safeDt;

    // 1. Locomotion update
    if (this.isWalking && this.walkTarget) {
      const toDest = _vTmp1.copy(this.walkTarget).sub(this.root.position);
      toDest.y = 0;
      const dist = toDest.length();
      if (dist < 0.06) {
        this.root.position.x = this.walkTarget.x;
        this.root.position.z = this.walkTarget.z;
        this.walkTarget = null;
        this.isWalking = false;
        this.posture = 'stand';
        if (this.walkEndLookAt) {
          this.faceToward(this.walkEndLookAt);
          this.walkEndLookAt = null;
        }
        this._clipRebuildNeeded = true;
      } else {
        const step = Math.min(dist, this.walkSpeed * safeDt);
        toDest.normalize();
        this.root.position.addScaledVector(toDest, step);
        const desiredYaw = Math.atan2(toDest.x, toDest.z);
        let diff = desiredYaw - this.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.root.rotation.y += diff * Math.min(1, safeDt * 7);
      }
    }

    // 2. Contextual gesture variation timer while speaking
    if (this.isSpeaking) {
      this.gestureTimer -= safeDt;
      if (this.gestureTimer <= 0) {
        this.setGesture('auto');
      }
    }

    // 3. Synchronize streaming or file speech clips with audio clock
    if (this._fileAudio && this.vsplatModel) {
      if (this._fileAudio.ended) {
        this._fileAudio = null;
        this.isSpeaking = false;
        this.gesture = 'neutral';
        this._playClip(this._idleClip, { loop: true, startTime: 0 });
      } else if (!this._fileAudio.paused) {
        if (Math.abs((this.vsplatModel.time || 0) - this._fileAudio.currentTime) > 0.16) {
          this.vsplatModel.time = this._fileAudio.currentTime;
        }
      }
    } else if (this.isSpeaking && this.audioCtx) {
      const nowA = this.audioCtx.currentTime;
      while (this._visualClipQueue.length && nowA >= this._visualClipQueue[0].startAudioTime) {
        const nextSeg = this._visualClipQueue.shift();
        this._currentVisualClip = nextSeg;
        this._playClip(nextSeg.clip, {
          loop: false,
          startTime: Math.max(0, nowA - nextSeg.startAudioTime)
        });
      }
      if (this._currentVisualClip && this.vsplatModel) {
        const targetT = Math.max(0, nowA - this._currentVisualClip.startAudioTime);
        if (Math.abs((this.vsplatModel.time || 0) - targetT) > 0.14) {
          this.vsplatModel.time = targetT;
        }
      }
      if (!this._activeSources.length && !this._pcmQueuedSamples && !this._visualClipQueue.length && nowA > this._streamNextPlayTime + 0.12) {
        this.isSpeaking = false;
        this.gesture = 'neutral';
        this._currentVisualClip = null;
        this._playClip(this._idleClip, { loop: true, startTime: 0 });
      }
    }

    // 4. Rebuild idle clip smoothly when posture/IK/FBX changes while not speaking
    if (this._clipRebuildNeeded && !this.isSpeaking && !this._isRebuildingClip) {
      this.refreshIdleClip().catch(e => this.onError(e));
    }

    // 5. Advance VSplat animation or skeleton proxy subtle motion
    if (this.vsplatModel && !this.vsplatModel.paused) {
      this.vsplatModel.update?.(safeDt);
    } else if (this.skeletonProxy) {
      this.skeletonProxy.position.y = Math.sin(elapsed * 2.1) * 0.008;
      if (this.isSpeaking) {
        this.rightHandAnchor.position.set(-0.24, 1.08 + Math.sin(elapsed * 4.5) * 0.05, 0.34);
      }
    }
  }

  dispose() {
    this.interruptSpeech();
    if (this._fileAudioUrl) URL.revokeObjectURL(this._fileAudioUrl);
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      this.audioCtx.close().catch(() => {});
    }
    if (this.vsplatModel) {
      try { this.vsplatModel.stop?.(); } catch {}
      this.root.remove(this.vsplatModel);
    }
    if (this.skeletonProxy) {
      this.root.remove(this.skeletonProxy);
    }
    this.scene.remove(this.root);
  }
}