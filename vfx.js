import * as THREE from 'three';

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _tmpBox = new THREE.Box3();

/**
 * Quest-optimized Visual Effects Manager.
 * Handles hand smoke materialization, shader-based dissolve transitions,
 * surface highlights, animated measurement lines, particle bursts/trails,
 * exploded views, and Verlet cloth simulation.
 */
export class VFXManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.questMode = options.questMode ?? true;
    this.maxParticles = options.maxParticles ?? (this.questMode ? 420 : 900);

    this._activeEffects = [];
    this._cloths = new Map();
    this._highlights = new Map();
    this._measurements = new Map();
    this._explodeStates = new Map();
    this._clothSeq = 1;

    this._initParticlePool();
  }

  _initParticlePool() {
    const count = this.maxParticles;
    this._poolCount = count;
    this._pPos = new Float32Array(count * 3);
    this._pVel = new Float32Array(count * 3);
    this._pCol = new Float32Array(count * 3);
    this._pAge = new Float32Array(count);
    this._pLife = new Float32Array(count);
    this._pSize = new Float32Array(count);
    this._pMode = new Uint8Array(count); // 0=inactive, 1=smoke-swirl, 2=burst, 3=trail
    this._pTarget = new Float32Array(count * 3);
    this._pAge.fill(1);
    this._pLife.fill(0);

    this._pGeo = new THREE.BufferGeometry();
    this._posAttr = new THREE.BufferAttribute(this._pPos, 3);
    this._colAttr = new THREE.BufferAttribute(this._pCol, 3);
    this._sizeAttr = new THREE.BufferAttribute(this._pSize, 1);
    this._alphaArr = new Float32Array(count);
    this._alphaAttr = new THREE.BufferAttribute(this._alphaArr, 1);

    this._posAttr.setUsage(THREE.DynamicDrawUsage);
    this._colAttr.setUsage(THREE.DynamicDrawUsage);
    this._sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this._alphaAttr.setUsage(THREE.DynamicDrawUsage);

    this._pGeo.setAttribute('position', this._posAttr);
    this._pGeo.setAttribute('color', this._colAttr);
    this._pGeo.setAttribute('aSize', this._sizeAttr);
    this._pGeo.setAttribute('aAlpha', this._alphaAttr);

    this._pMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      uniforms: {
        uScale: { value: this.questMode ? 240.0 : 300.0 }
      },
      vertexShader: /* glsl */`
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uScale;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(0.35, -mvPosition.z), 2.0, 96.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */`
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = dot(uv, uv);
          if (d > 0.25) discard;
          float soft = exp(-d * 11.5);
          gl_FragColor = vec4(vColor, soft * vAlpha);
        }
      `
    });

    this._points = new THREE.Points(this._pGeo, this._pMat);
    this._points.frustumCulled = false;
    this._points.renderOrder = 30;
    this.scene.add(this._points);
    this._cursor = 0;
  }

  _allocParticle(pos, vel, colorHex, life, size, mode = 2, targetPos = null) {
    let idx = -1;
    for (let k = 0; k < this._poolCount; k++) {
      const probe = (this._cursor + k) % this._poolCount;
      if (this._pMode[probe] === 0) {
        idx = probe;
        this._cursor = (probe + 1) % this._poolCount;
        break;
      }
    }
    if (idx < 0) {
      idx = this._cursor;
      this._cursor = (this._cursor + 1) % this._poolCount;
    }

    const i3 = idx * 3;
    this._pPos[i3] = pos.x;
    this._pPos[i3 + 1] = pos.y;
    this._pPos[i3 + 2] = pos.z;

    this._pVel[i3] = vel.x;
    this._pVel[i3 + 1] = vel.y;
    this._pVel[i3 + 2] = vel.z;

    const c = new THREE.Color(colorHex);
    this._pCol[i3] = c.r;
    this._pCol[i3 + 1] = c.g;
    this._pCol[i3 + 2] = c.b;

    this._pAge[idx] = 0;
    this._pLife[idx] = Math.max(0.08, life);
    this._pSize[idx] = size;
    this._pMode[idx] = mode;
    this._alphaArr[idx] = 1.0;

    if (targetPos) {
      this._pTarget[i3] = targetPos.x;
      this._pTarget[i3 + 1] = targetPos.y;
      this._pTarget[i3 + 2] = targetPos.z;
    } else {
      this._pTarget[i3] = pos.x;
      this._pTarget[i3 + 1] = pos.y;
      this._pTarget[i3 + 2] = pos.z;
    }
  }

  burstParticles(position, { count = 32, color = 0x7ce3c4, speed = 1.15, size = 0.09, life = 0.9 } = {}) {
    const actualCount = this.questMode ? Math.min(count, 40) : count;
    for (let i = 0; i < actualCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = speed * (0.35 + Math.random() * 0.75);
      _tmpVecA.set(
        Math.sin(phi) * Math.cos(theta) * r,
        Math.abs(Math.cos(phi)) * r * 0.9 + 0.18,
        Math.sin(phi) * Math.sin(theta) * r
      );
      this._allocParticle(
        position,
        _tmpVecA,
        color,
        life * (0.7 + Math.random() * 0.6),
        size * (0.65 + Math.random() * 0.7),
        2
      );
    }
  }

  createTrail(targetObj, { color = 0x7ce3c4, duration = 1.8, size = 0.075 } = {}) {
    if (!targetObj) return null;
    const effect = {
      type: 'trail',
      target: targetObj,
      elapsed: 0,
      duration,
      emitAccum: 0,
      color,
      size,
      done: false
    };
    this._activeEffects.push(effect);
    return effect;
  }

  /**
   * Patches meshes on an Object3D for procedural 3D noise dissolve with a glowing edge.
   * Restores original materials once the transition ends.
   */
  _applyDissolveShader(object3D, { edgeColor = 0x4deeea, initialProgress = 0 } = {}) {
    const entries = [];
    const edge = new THREE.Color(edgeColor);

    object3D.traverse(node => {
      if (!node.isMesh || !node.material) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      const clonedMats = [];

      for (const orig of mats) {
        const cloned = orig.clone();
        const uProgress = { value: initialProgress };
        const uEdge = { value: edge.clone() };
        cloned.transparent = true;

        if (cloned.isMeshStandardMaterial || cloned.isMeshPhysicalMaterial || cloned.isMeshLambertMaterial || cloned.isMeshBasicMaterial) {
          cloned.onBeforeCompile = shader => {
            shader.uniforms.uDissolveProgress = uProgress;
            shader.uniforms.uDissolveEdge = uEdge;
            shader.vertexShader = shader.vertexShader
              .replace(
                '#include <common>',
                '#include <common>\nvarying vec3 vDissolveWorldPos;'
              )
              .replace(
                '#include <worldpos_vertex>',
                '#include <worldpos_vertex>\nvDissolveWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
              );

            shader.fragmentShader = shader.fragmentShader
              .replace(
                '#include <common>',
                `#include <common>
                varying vec3 vDissolveWorldPos;
                uniform float uDissolveProgress;
                uniform vec3 uDissolveEdge;
                float dissolveHash(vec3 p) {
                  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
                  p *= 17.0;
                  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
                }
                float dissolveNoise(vec3 x) {
                  vec3 i = floor(x);
                  vec3 f = fract(x);
                  f = f * f * (3.0 - 2.0 * f);
                  return mix(
                    mix(mix(dissolveHash(i + vec3(0,0,0)), dissolveHash(i + vec3(1,0,0)), f.x),
                        mix(dissolveHash(i + vec3(0,1,0)), dissolveHash(i + vec3(1,1,0)), f.x), f.y),
                    mix(mix(dissolveHash(i + vec3(0,0,1)), dissolveHash(i + vec3(1,0,1)), f.x),
                        mix(dissolveHash(i + vec3(0,1,1)), dissolveHash(i + vec3(1,1,1)), f.x), f.y), f.z
                  );
                }`
              )
              .replace(
                '#include <dithering_fragment>',
                `
                float dn = dissolveNoise(vDissolveWorldPos * 8.5);
                if (dn > uDissolveProgress) discard;
                float edgeBand = smoothstep(uDissolveProgress - 0.11, uDissolveProgress, dn);
                gl_FragColor.rgb = mix(gl_FragColor.rgb, uDissolveEdge * 1.6, edgeBand * 0.85);
                #include <dithering_fragment>`
              );
          };
          cloned.customProgramCacheKey = () => 'vfx-dissolve-v1';
          cloned.needsUpdate = true;
        } else {
          cloned.opacity = initialProgress * (orig.opacity ?? 1);
        }

        clonedMats.push({ orig, cloned, uProgress });
      }

      node.material = Array.isArray(node.material)
        ? clonedMats.map(x => x.cloned)
        : clonedMats[0].cloned;

      entries.push({ node, isArray: Array.isArray(mats), clonedMats });
    });

    return {
      setProgress(p) {
        const clamped = THREE.MathUtils.clamp(p, 0, 1.05);
        for (const e of entries) {
          for (const m of e.clonedMats) {
            m.uProgress.value = clamped;
            if (!m.cloned.onBeforeCompile) {
              m.cloned.opacity = THREE.MathUtils.clamp(p, 0, 1) * (m.orig.opacity ?? 1);
            }
          }
        }
      },
      restore() {
        for (const e of entries) {
          e.node.material = e.isArray
            ? e.clonedMats.map(x => x.orig)
            : e.clonedMats[0].orig;
          for (const m of e.clonedMats) m.cloned.dispose();
        }
      }
    };
  }

  dissolveIn(object3D, { duration = 1.2, edgeColor = 0x4deeea, onComplete } = {}) {
    if (!object3D) {
      onComplete?.();
      return null;
    }
    object3D.visible = true;
    const handle = this._applyDissolveShader(object3D, { edgeColor, initialProgress: 0 });
    const effect = {
      type: 'dissolve',
      direction: 1,
      object3D,
      handle,
      elapsed: 0,
      duration: Math.max(0.2, duration),
      onComplete,
      done: false
    };
    this._activeEffects.push(effect);
    return effect;
  }

  dissolveOut(object3D, { duration = 0.9, edgeColor = 0xff9f43, onComplete } = {}) {
    if (!object3D) {
      onComplete?.();
      return null;
    }
    const handle = this._applyDissolveShader(object3D, { edgeColor, initialProgress: 1.04 });
    object3D.getWorldPosition(_tmpVecA);
    this.burstParticles(_tmpVecA, { count: 24, color: edgeColor, speed: 0.75, size: 0.065, life: 0.75 });
    const effect = {
      type: 'dissolve',
      direction: -1,
      object3D,
      handle,
      elapsed: 0,
      duration: Math.max(0.2, duration),
      onComplete,
      done: false
    };
    this._activeEffects.push(effect);
    return effect;
  }

  /**
   * Magical smoke cloud gathers at the teacher's hand and reveals the object.
   */
  smokeReveal(object3D, {
    handWorldPos = null,
    targetWorldPos = null,
    duration = 1.65,
    color = 0x8ef7df,
    smokeColor = 0xc5e8f8,
    onComplete
  } = {}) {
    if (!object3D) {
      onComplete?.();
      return null;
    }
    const target = (targetWorldPos ? targetWorldPos.clone() : new THREE.Vector3());
    if (!targetWorldPos) object3D.getWorldPosition(target);
    const origin = (handWorldPos ? handWorldPos.clone() : target.clone().add(new THREE.Vector3(0, -0.1, 0.25)));

    object3D.visible = true;
    const dissolve = this._applyDissolveShader(object3D, { edgeColor: color, initialProgress: 0 });
    const finalScale = object3D.scale.clone();
    object3D.scale.copy(finalScale).multiplyScalar(0.18);

    const effect = {
      type: 'smokeReveal',
      object3D,
      dissolve,
      origin,
      target,
      finalScale,
      elapsed: 0,
      duration: Math.max(0.5, duration),
      emitAccum: 0,
      color,
      smokeColor,
      onComplete,
      done: false
    };

    // Initial smoke puff right around the teacher's hand
    const initialPuffs = this.questMode ? 36 : 60;
    for (let i = 0; i < initialPuffs; i++) {
      const a = (i / initialPuffs) * Math.PI * 2;
      const rad = 0.06 + Math.random() * 0.14;
      _tmpVecA.set(
        origin.x + Math.cos(a) * rad,
        origin.y + (Math.random() - 0.5) * 0.12,
        origin.z + Math.sin(a) * rad
      );
      _tmpVecB.set(
        (Math.random() - 0.5) * 0.25,
        0.12 + Math.random() * 0.25,
        (Math.random() - 0.5) * 0.25
      );
      this._allocParticle(
        _tmpVecA,
        _tmpVecB,
        i % 3 === 0 ? color : smokeColor,
        duration * (0.65 + Math.random() * 0.35),
        0.13 + Math.random() * 0.11,
        1,
        target
      );
    }

    this._activeEffects.push(effect);
    return effect;
  }

  highlightObject(object3D, enabled = true, { color = 0xffe066, pulse = true } = {}) {
    if (!object3D) return;
    const prev = this._highlights.get(object3D);
    if (!enabled) {
      if (prev) {
        for (const item of prev.entries) {
          if (item.mat.emissive) {
            item.mat.emissive.copy(item.origEmissive);
            item.mat.emissiveIntensity = item.origIntensity;
          }
        }
        if (prev.ring) {
          prev.ring.parent?.remove(prev.ring);
          prev.ring.geometry.dispose();
          prev.ring.material.dispose();
        }
        this._highlights.delete(object3D);
      }
      return;
    }

    if (prev) {
      prev.color.setHex(color);
      prev.pulse = pulse;
      return;
    }

    const entries = [];
    object3D.traverse(n => {
      if (!n.isMesh || !n.material) return;
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (const mat of mats) {
        if (mat.emissive) {
          entries.push({
            mat,
            origEmissive: mat.emissive.clone(),
            origIntensity: mat.emissiveIntensity ?? 1
          });
        }
      }
    });

    _tmpBox.setFromObject(object3D);
    const size = _tmpBox.getSize(_tmpVecA);
    const radius = Math.max(0.14, Math.max(size.x, size.z) * 0.65);
    const ringGeo = new THREE.RingGeometry(radius * 0.92, radius * 1.05, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = -size.y * 0.5 + 0.01;
    object3D.add(ring);

    this._highlights.set(object3D, {
      entries,
      ring,
      color: new THREE.Color(color),
      pulse
    });
  }

  _makeDimensionSprite(text, colorHex) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(10, 18, 28, 0.88)';
    ctx.strokeStyle = '#' + new THREE.Color(colorHex).getHexString();
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#eef8ff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.32, 0.09, 1);
    sprite.renderOrder = 35;
    return sprite;
  }

  /**
   * Renders animated 3D measurement lines + labels around an object's dimensions.
   */
  showMeasurements(object3D, dims = {}, { color = 0x66e3ff, unit = 'u' } = {}) {
    if (!object3D) return;
    this.clearMeasurements(object3D);

    object3D.updateMatrixWorld(true);
    _tmpBox.setFromObject(object3D);
    const sizeWorld = _tmpBox.getSize(_tmpVecA);
    const invScale = object3D.scale;
    const sx = sizeWorld.x / Math.max(0.001, Math.abs(invScale.x));
    const sy = sizeWorld.y / Math.max(0.001, Math.abs(invScale.y));
    const sz = sizeWorld.z / Math.max(0.001, Math.abs(invScale.z));

    const hx = sx * 0.5 + 0.05;
    const hy = sy * 0.5 + 0.05;
    const hz = sz * 0.5 + 0.05;

    const group = new THREE.Group();
    group.name = '__vfx_measurements';

    const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 });
    const addDim = (p0, p1, labelText, labelOffset) => {
      const tick = new THREE.Vector3().subVectors(p1, p0).normalize();
      const perp = Math.abs(tick.y) > 0.8 ? new THREE.Vector3(0.03, 0, 0) : new THREE.Vector3(0, 0.03, 0);
      const pts = [
        p0, p1,
        p0.clone().sub(perp), p0.clone().add(perp),
        p1.clone().sub(perp), p1.clone().add(perp)
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const lines = new THREE.LineSegments(geo, lineMat);
      lines.renderOrder = 32;
      group.add(lines);

      const sprite = this._makeDimensionSprite(labelText, color);
      sprite.position.copy(p0).add(p1).multiplyScalar(0.5).add(labelOffset);
      group.add(sprite);
    };

    const lx = dims.length ?? dims.width ?? Number((sizeWorld.x * 10).toFixed(1));
    const ly = dims.height ?? Number((sizeWorld.y * 10).toFixed(1));
    const lz = dims.depth ?? dims.width ?? Number((sizeWorld.z * 10).toFixed(1));

    addDim(
      new THREE.Vector3(-sx * 0.5, -hy, hz),
      new THREE.Vector3(sx * 0.5, -hy, hz),
      `L: ${lx} ${unit}`,
      new THREE.Vector3(0, -0.06, 0.03)
    );
    addDim(
      new THREE.Vector3(hx, -sy * 0.5, hz),
      new THREE.Vector3(hx, sy * 0.5, hz),
      `H: ${ly} ${unit}`,
      new THREE.Vector3(0.14, 0, 0.02)
    );
    addDim(
      new THREE.Vector3(hx, -hy, -sz * 0.5),
      new THREE.Vector3(hx, -hy, sz * 0.5),
      `W: ${lz} ${unit}`,
      new THREE.Vector3(0.11, -0.05, 0)
    );

    group.scale.setScalar(0.01);
    object3D.add(group);
    this._measurements.set(object3D, { group, age: 0 });
  }

  clearMeasurements(object3D) {
    const rec = this._measurements.get(object3D);
    if (!rec) return;
    rec.group.parent?.remove(rec.group);
    rec.group.traverse(n => {
      n.geometry?.dispose?.();
      if (n.material) {
        n.material.map?.dispose?.();
        n.material.dispose?.();
      }
    });
    this._measurements.delete(object3D);
  }

  /**
   * Separates direct child meshes outward from centroid (e.g., faces of a pyramid or parts of a heart).
   */
  explodeObject(object3D, factor = 0.35) {
    if (!object3D) return;
    let state = this._explodeStates.get(object3D);
    if (!state) {
      state = { parts: [], current: 0, target: factor };
      const children = object3D.children.filter(c => c.name !== '__vfx_measurements' && c.type !== 'RingGeometry');
      for (const c of children) {
        _tmpBox.setFromObject(c);
        const dir = _tmpBox.isEmpty()
          ? c.position.clone()
          : _tmpBox.getCenter(new THREE.Vector3());
        object3D.worldToLocal(dir);
        if (dir.lengthSq() < 1e-5) dir.set(0, 1, 0);
        dir.normalize();
        state.parts.push({ node: c, basePos: c.position.clone(), dir });
      }
      this._explodeStates.set(object3D, state);
    }
    state.target = THREE.MathUtils.clamp(factor, 0, 1.5);
  }

  /**
   * Quest-optimized Verlet cloth simulation.
   */
  createCloth({
    width = 0.55,
    height = 0.68,
    segsX = 9,
    segsY = 11,
    color = 0x3b82f6,
    position = new THREE.Vector3(0, 1.5, -0.6)
  } = {}) {
    const cols = segsX + 1;
    const rows = segsY + 1;
    const count = cols * rows;
    const dx = width / segsX;
    const dy = height / segsY;

    const pos = new Float32Array(count * 3);
    const prev = new Float32Array(count * 3);
    const pinned = new Uint8Array(count);
    const pinTargets = new Map();

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const x = position.x + (c - segsX * 0.5) * dx;
        const y = position.y - r * dy;
        const z = position.z;
        pos[idx * 3] = x;
        pos[idx * 3 + 1] = y;
        pos[idx * 3 + 2] = z;
        prev[idx * 3] = x;
        prev[idx * 3 + 1] = y;
        prev[idx * 3 + 2] = z;
      }
    }

    // Pin top corners initially so cloth drapes naturally
    pinned[0] = 1;
    pinned[cols - 1] = 1;

    const constraints = [];
    const addLink = (a, b) => {
      const ia = a * 3;
      const ib = b * 3;
      const rest = Math.hypot(pos[ia] - pos[ib], pos[ia + 1] - pos[ib + 1], pos[ia + 2] - pos[ib + 2]);
      constraints.push([a, b, rest]);
    };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (c < cols - 1) addLink(i, i + 1);
        if (r < rows - 1) addLink(i, i + cols);
        if (c < cols - 1 && r < rows - 1) addLink(i, i + cols + 1);
      }
    }

    const geo = new THREE.PlaneGeometry(width, height, segsX, segsY);
    const posAttr = geo.attributes.position;
    posAttr.setUsage(THREE.DynamicDrawUsage);

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 18;
    this.scene.add(mesh);

    const id = `cloth_${this._clothSeq++}`;
    const cloth = {
      id,
      mesh,
      cols,
      rows,
      count,
      pos,
      prev,
      pinned,
      pinTargets,
      constraints,
      pinCorner(cornerIndex, worldPos) {
        const vIdx = cornerIndex === 0 ? 0 : cornerIndex === 1 ? cols - 1 : cornerIndex === 2 ? (rows - 1) * cols : count - 1;
        pinned[vIdx] = 1;
        if (worldPos) {
          pinTargets.set(vIdx, worldPos.clone());
          pos[vIdx * 3] = worldPos.x;
          pos[vIdx * 3 + 1] = worldPos.y;
          pos[vIdx * 3 + 2] = worldPos.z;
          prev[vIdx * 3] = worldPos.x;
          prev[vIdx * 3 + 1] = worldPos.y;
          prev[vIdx * 3 + 2] = worldPos.z;
        }
      },
      setPinPosition(cornerIndex, worldPos) {
        const vIdx = cornerIndex === 0 ? 0 : cornerIndex === 1 ? cols - 1 : cornerIndex === 2 ? (rows - 1) * cols : count - 1;
        pinned[vIdx] = 1;
        let t = pinTargets.get(vIdx);
        if (!t) {
          t = new THREE.Vector3();
          pinTargets.set(vIdx, t);
        }
        t.copy(worldPos);
      },
      unpinAll() {
        pinned.fill(0);
        pinTargets.clear();
      },
      applyImpulse(vec) {
        for (let i = 0; i < count; i++) {
          if (pinned[i]) continue;
          const i3 = i * 3;
          prev[i3] -= vec.x * 0.016;
          prev[i3 + 1] -= vec.y * 0.016;
          prev[i3 + 2] -= vec.z * 0.016;
        }
      },
      update: (dt, elapsed) => {
        const stepDt = Math.min(dt, 0.025);
        const dt2 = stepDt * stepDt;
        const damping = 0.985;
        const windX = Math.sin(elapsed * 1.9) * 0.25;
        const windZ = Math.cos(elapsed * 1.3) * 0.18;

        for (let i = 0; i < count; i++) {
          const i3 = i * 3;
          if (pinned[i]) {
            const tgt = pinTargets.get(i);
            if (tgt) {
              pos[i3] = tgt.x;
              pos[i3 + 1] = tgt.y;
              pos[i3 + 2] = tgt.z;
              prev[i3] = tgt.x;
              prev[i3 + 1] = tgt.y;
              prev[i3 + 2] = tgt.z;
            }
            continue;
          }
          const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
          const vx = (x - prev[i3]) * damping;
          const vy = (y - prev[i3 + 1]) * damping;
          const vz = (z - prev[i3 + 2]) * damping;
          prev[i3] = x;
          prev[i3 + 1] = y;
          prev[i3 + 2] = z;

          pos[i3] = x + vx + windX * dt2;
          pos[i3 + 1] = y + vy - 7.5 * dt2;
          pos[i3 + 2] = z + vz + windZ * dt2;
        }

        const iters = this.questMode ? 4 : 6;
        for (let it = 0; it < iters; it++) {
          for (let k = 0; k < constraints.length; k++) {
            const [a, b, rest] = constraints[k];
            const ia = a * 3, ib = b * 3;
            const dxC = pos[ib] - pos[ia];
            const dyC = pos[ib + 1] - pos[ia + 1];
            const dzC = pos[ib + 2] - pos[ia + 2];
            const dist = Math.hypot(dxC, dyC, dzC) || 1e-5;
            const diff = (dist - rest) / dist;
            const pa = pinned[a], pb = pinned[b];
            if (pa && pb) continue;
            const wA = pa ? 0 : pb ? 1 : 0.5;
            const wB = pb ? 0 : pa ? 1 : 0.5;
            pos[ia] += dxC * diff * wA;
            pos[ia + 1] += dyC * diff * wA;
            pos[ia + 2] += dzC * diff * wA;
            pos[ib] -= dxC * diff * wB;
            pos[ib + 1] -= dyC * diff * wB;
            pos[ib + 2] -= dzC * diff * wB;
          }
          for (let i = 0; i < count; i++) {
            const i3 = i * 3;
            if (pos[i3 + 1] < 0.015) pos[i3 + 1] = 0.015;
          }
        }

        const arr = posAttr.array;
        for (let i = 0; i < count * 3; i++) arr[i] = pos[i];
        posAttr.needsUpdate = true;
        geo.computeVertexNormals();
      },
      dispose: () => {
        this.scene.remove(mesh);
        geo.dispose();
        mat.dispose();
        this._cloths.delete(id);
      }
    };

    this._cloths.set(id, cloth);
    return cloth;
  }

  update(dt, elapsed) {
    const safeDt = Math.min(dt, 0.05);

    // 1. Update pooled particles
    let anyParticleActive = false;
    for (let i = 0; i < this._poolCount; i++) {
      const mode = this._pMode[i];
      if (mode === 0) {
        this._alphaArr[i] = 0;
        continue;
      }
      anyParticleActive = true;
      this._pAge[i] += safeDt;
      const age = this._pAge[i];
      const life = this._pLife[i];
      if (age >= life) {
        this._pMode[i] = 0;
        this._alphaArr[i] = 0;
        continue;
      }

      const i3 = i * 3;
      const u = age / life;
      if (mode === 1) {
        // Swirling smoke moving toward target position
        const tx = this._pTarget[i3];
        const ty = this._pTarget[i3 + 1];
        const tz = this._pTarget[i3 + 2];
        const pull = 2.8 * safeDt;
        const dx = tx - this._pPos[i3];
        const dy = ty - this._pPos[i3 + 1];
        const dz = tz - this._pPos[i3 + 2];
        // Add tangential swirl around Y
        this._pVel[i3] += (dx * 3.5 - dz * 2.2) * safeDt;
        this._pVel[i3 + 1] += (dy * 3.5 + 0.15) * safeDt;
        this._pVel[i3 + 2] += (dz * 3.5 + dx * 2.2) * safeDt;
        this._pVel[i3] *= 0.92;
        this._pVel[i3 + 1] *= 0.92;
        this._pVel[i3 + 2] *= 0.92;
        this._pPos[i3] += this._pVel[i3] * safeDt + dx * pull * 0.25;
        this._pPos[i3 + 1] += this._pVel[i3 + 1] * safeDt + dy * pull * 0.25;
        this._pPos[i3 + 2] += this._pVel[i3 + 2] * safeDt + dz * pull * 0.25;
        this._alphaArr[i] = Math.sin(u * Math.PI) * 0.65;
      } else {
        // Burst / trail
        this._pVel[i3 + 1] -= 0.7 * safeDt;
        this._pVel[i3] *= 0.96;
        this._pVel[i3 + 2] *= 0.96;
        this._pPos[i3] += this._pVel[i3] * safeDt;
        this._pPos[i3 + 1] += this._pVel[i3 + 1] * safeDt;
        this._pPos[i3 + 2] += this._pVel[i3 + 2] * safeDt;
        this._alphaArr[i] = (1 - u) * 0.85;
      }
    }

    if (anyParticleActive) {
      this._posAttr.needsUpdate = true;
      this._colAttr.needsUpdate = true;
      this._sizeAttr.needsUpdate = true;
      this._alphaAttr.needsUpdate = true;
    }

    // 2. Update active transitions (dissolve, smokeReveal, trail)
    for (let i = this._activeEffects.length - 1; i >= 0; i--) {
      const fx = this._activeEffects[i];
      fx.elapsed += safeDt;

      if (fx.type === 'dissolve') {
        const u = THREE.MathUtils.clamp(fx.elapsed / fx.duration, 0, 1);
        const p = fx.direction > 0 ? u * 1.05 : (1 - u) * 1.05;
        fx.handle.setProgress(p);
        if (u >= 1) {
          fx.handle.restore();
          if (fx.direction < 0) fx.object3D.visible = false;
          fx.done = true;
          fx.onComplete?.();
          this._activeEffects.splice(i, 1);
        }
      } else if (fx.type === 'smokeReveal') {
        const u = THREE.MathUtils.clamp(fx.elapsed / fx.duration, 0, 1);
        const smooth = u * u * (3 - 2 * u);

        // Emit soft smoke particles spiraling from hand to target during first 70%
        if (u < 0.72) {
          fx.emitAccum += safeDt * (this.questMode ? 24 : 42);
          while (fx.emitAccum >= 1) {
            fx.emitAccum -= 1;
            const ang = Math.random() * Math.PI * 2;
            const r = 0.05 + Math.random() * 0.14;
            _tmpVecA.lerpVectors(fx.origin, fx.target, Math.min(1, u * 1.2));
            _tmpVecA.x += Math.cos(ang) * r;
            _tmpVecA.y += (Math.random() - 0.5) * 0.12;
            _tmpVecA.z += Math.sin(ang) * r;
            _tmpVecB.set((Math.random() - 0.5) * 0.15, 0.18 + Math.random() * 0.15, (Math.random() - 0.5) * 0.15);
            this._allocParticle(
              _tmpVecA,
              _tmpVecB,
              Math.random() > 0.35 ? fx.smokeColor : fx.color,
              0.65,
              0.11 + Math.random() * 0.09,
              1,
              fx.target
            );
          }
        }

        // Object emerges inside the smoke after 25% of duration
        const appearU = THREE.MathUtils.clamp((u - 0.22) / 0.78, 0, 1);
        fx.dissolve.setProgress(appearU * 1.05);
        const scaleMix = 0.18 + 0.82 * (appearU * appearU * (3 - 2 * appearU));
        fx.object3D.scale.copy(fx.finalScale).multiplyScalar(scaleMix);
        _tmpVecC.lerpVectors(fx.origin, fx.target, smooth);
        fx.object3D.position.copy(_tmpVecC);

        if (u >= 1) {
          fx.dissolve.restore();
          fx.object3D.scale.copy(fx.finalScale);
          fx.object3D.position.copy(fx.target);
          this.burstParticles(fx.target, { count: 18, color: fx.color, speed: 0.65, size: 0.06, life: 0.55 });
          fx.done = true;
          fx.onComplete?.();
          this._activeEffects.splice(i, 1);
        }
      } else if (fx.type === 'trail') {
        if (!fx.target?.parent || fx.elapsed >= fx.duration) {
          fx.done = true;
          this._activeEffects.splice(i, 1);
          continue;
        }
        fx.emitAccum += safeDt * (this.questMode ? 22 : 35);
        while (fx.emitAccum >= 1) {
          fx.emitAccum -= 1;
          fx.target.getWorldPosition(_tmpVecA);
          _tmpVecB.set((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06);
          this._allocParticle(_tmpVecA, _tmpVecB, fx.color, 0.45, fx.size, 3);
        }
      }
    }

    // 3. Update pulsing highlights
    for (const [obj, hl] of this._highlights) {
      if (!obj.parent) {
        this.highlightObject(obj, false);
        continue;
      }
      const pulse = hl.pulse ? 0.55 + 0.45 * Math.sin(elapsed * 4.2) : 0.85;
      for (const item of hl.entries) {
        item.mat.emissive.copy(hl.color);
        item.mat.emissiveIntensity = 0.45 * pulse;
      }
      if (hl.ring) {
        hl.ring.material.color.copy(hl.color);
        hl.ring.material.opacity = 0.45 + 0.35 * pulse;
        hl.ring.rotation.z += safeDt * 0.9;
      }
    }

    // 4. Animate measurement lines opening smoothly
    for (const [obj, rec] of this._measurements) {
      if (!obj.parent) {
        this.clearMeasurements(obj);
        continue;
      }
      rec.age = Math.min(1, rec.age + safeDt * 3.5);
      const ease = 1 - Math.pow(1 - rec.age, 3);
      rec.group.scale.setScalar(Math.max(0.01, ease));
    }

    // 5. Smoothly animate exploded-view parts
    for (const [obj, st] of this._explodeStates) {
      if (!obj.parent) {
        this._explodeStates.delete(obj);
        continue;
      }
      st.current = THREE.MathUtils.lerp(st.current, st.target, 1 - Math.exp(-safeDt * 7));
      for (const part of st.parts) {
        part.node.position.copy(part.basePos).addScaledVector(part.dir, st.current);
      }
    }

    // 6. Update Verlet cloths
    for (const cloth of this._cloths.values()) {
      cloth.update(safeDt, elapsed);
    }
  }

  dispose() {
    for (const obj of Array.from(this._highlights.keys())) this.highlightObject(obj, false);
    for (const obj of Array.from(this._measurements.keys())) this.clearMeasurements(obj);
    for (const cloth of Array.from(this._cloths.values())) cloth.dispose();
    for (const fx of this._activeEffects) {
      fx.handle?.restore?.();
      fx.dissolve?.restore?.();
    }
    this._activeEffects.length = 0;
    this._explodeStates.clear();
    if (this._points) {
      this.scene.remove(this._points);
      this._pGeo.dispose();
      this._pMat.dispose();
    }
  }
}