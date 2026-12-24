import * as THREE from 'three';
import {
  MaterialLibrary,
  GlbModelLibrary,
  createLiquidVessel,
  createClothObject,
  AirDrawingSystem,
  compileDynamicObject
} from './generating.js';

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _qA = new THREE.Quaternion();

const isArabicText = txt => /[\u0600-\u06FF]/.test(String(txt || ''));
const AR_FONT = '"Cairo", "Noto Sans Arabic", Tahoma, system-ui, sans-serif';

export class SmartBoard {
  constructor(width = 3.2, height = 1.65) {
    this.width = width;
    this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 528;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    this.group = new THREE.Group();
    this.group.name = 'classroom_smartboard';
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.14, height + 0.14, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.45, metalness: 0.45 })
    );
    frame.position.z = -0.025;
    this.group.add(frame);

    const tray = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.72, 0.04, 0.09),
      new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.4, metalness: 0.5 })
    );
    tray.position.set(0, -height * 0.5 - 0.05, 0.04);
    this.group.add(tray);

    this.screen = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: this.texture })
    );
    this.screen.position.z = 0.015;
    this.group.add(this.screen);

    this.clear('القسم الذكي — السنة الأولى متوسط', ['اضغط Connect Teacher AI وابدأ الدرس بالدارجة!']);
  }

  _drawBg(title) {
    const { ctx, canvas } = this;
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#12332a');
    grad.addColorStop(1, '#0c241e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x < canvas.width; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    const rtl = isArabicText(title);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = rtl ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#9be8d0';
    ctx.font = `bold 38px ${AR_FONT}`;
    ctx.fillText(title || 'السبورة الذكية', rtl ? canvas.width - 42 : 42, 26);

    ctx.strokeStyle = 'rgba(155, 232, 208, 0.42)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(38, 82); ctx.lineTo(canvas.width - 38, 82); ctx.stroke();
  }

  clear(title = 'السبورة الذكية', lines = []) {
    this._drawBg(title);
    const { ctx, canvas } = this;
    lines.slice(0, 7).forEach((ln, i) => {
      const s = String(ln);
      const rtl = isArabicText(s);
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillStyle = '#eef8f5';
      ctx.font = `30px ${AR_FONT}`;
      ctx.fillText(s, rtl ? canvas.width - 46 : 46, 114 + i * 52);
    });
    this.texture.needsUpdate = true;
  }

  write(title, lines = [], highlight = '') {
    this._drawBg(title);
    const { ctx, canvas } = this;
    let y = 110;
    for (const raw of lines.slice(0, 7)) {
      const s = String(raw);
      const rtl = isArabicText(s);
      const hi = highlight && s.includes(String(highlight));
      if (hi) {
        ctx.fillStyle = 'rgba(255,224,102,0.16)';
        ctx.fillRect(38, y - 6, canvas.width - 76, 48);
      }
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillStyle = hi ? '#ffe066' : '#f1f8f5';
      ctx.font = `${hi ? 'bold ' : ''}30px ${AR_FONT}`;
      ctx.fillText('• ' + s, rtl ? canvas.width - 46 : 46, y);
      y += 54;
    }
    this.texture.needsUpdate = true;
  }

  drawFormula(formula, subtitle = '', highlightTerms = []) {
    this._drawBg('القانون / القاعدة');
    const { ctx, canvas } = this;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeStyle = '#7ce3c4';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(70, 118, canvas.width - 140, 150, 22);
    else ctx.rect(70, 118, canvas.width - 140, 150);
    ctx.fill();
    ctx.stroke();

    ctx.direction = isArabicText(formula) ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe066';
    ctx.font = `bold 52px ${AR_FONT}`;
    ctx.fillText(formula, canvas.width / 2, 193);

    if (subtitle) {
      const rtl = isArabicText(subtitle);
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#e5f4ef';
      ctx.font = `28px ${AR_FONT}`;
      ctx.fillText(subtitle, rtl ? canvas.width - 74 : 74, 304);
    }

    if (highlightTerms.length) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const count = Math.min(4, highlightTerms.length);
      const gap = 20;
      const bw = (canvas.width - 148 - gap * (count - 1)) / count;
      highlightTerms.slice(0, count).forEach((term, idx) => {
        const x = 74 + idx * (bw + gap);
        ctx.fillStyle = 'rgba(124,227,196,0.18)';
        ctx.strokeStyle = '#7ce3c4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, 382, bw, 54, 12);
        else ctx.rect(x, 382, bw, 54);
        ctx.fill();
        ctx.stroke();
        ctx.direction = isArabicText(term) ? 'rtl' : 'ltr';
        ctx.fillStyle = '#fff';
        ctx.font = `bold 24px ${AR_FONT}`;
        ctx.fillText(String(term), x + bw / 2, 409);
      });
    }
    this.texture.needsUpdate = true;
  }

  getWorldPoint(u = 0, v = 0, out = new THREE.Vector3()) {
    this.screen.updateMatrixWorld(true);
    out.set(u * this.width * 0.42, v * this.height * 0.38, 0.05);
    return this.screen.localToWorld(out);
  }

  dispose() {
    this.texture.dispose();
    this.group.traverse(n => {
      n.geometry?.dispose?.();
      n.material?.dispose?.();
    });
  }
}

const DEMO_SLOTS = [
  new THREE.Vector3(0.08, 1.18, -1.02),
  new THREE.Vector3(-0.42, 1.18, -1.08),
  new THREE.Vector3(0.52, 1.18, -1.08),
  new THREE.Vector3(0.08, 1.34, -0.76)
];

export class InteractiveWorld {
  constructor(scene, vfx, options = {}) {
    this.scene = scene;
    this.vfx = vfx;
    this.onObjectEvent = options.onObjectEvent || null;

    this.matLib = new MaterialLibrary();
    this.glbLib = new GlbModelLibrary(options.repoBaseUrl || './');
    this.airDrawing = new AirDrawingSystem(scene);

    this.classroomGroup = new THREE.Group();
    this.classroomGroup.name = 'classroom_environment';
    this.scene.add(this.classroomGroup);

    this.objectsGroup = new THREE.Group();
    this.objectsGroup.name = 'interactive_objects';
    this.scene.add(this.objectsGroup);

    this.smartboard = null;
    this.classroomVisible = true;
    this.classroomAnchors = {
      boardStand: new THREE.Vector3(-0.62, 0, -2.05),
      centerDemo: new THREE.Vector3(-0.22, 0, -1.32),
      deskStand: new THREE.Vector3(1.55, 0, -1.75)
    };

    this.objects = new Map();
    this.recentNames = [];
    this.colliders = [];
    this._seq = 1;
    this._slotIdx = 0;
    this.paused = false;

    this._vrControllers = [];
    this._raycaster = new THREE.Raycaster();
    this._tempMatrix = new THREE.Matrix4();
    this._twoHandResize = { active: false, id: null, initDist: 1, initScale: new THREE.Vector3(1, 1, 1) };

    this._pointerDrag = {
      active: false, pointerId: null, objectId: null, plane: new THREE.Plane(),
      offset: new THREE.Vector3(), lastPos: new THREE.Vector3(), vel: new THREE.Vector3(),
      downTime: 0, movedDist: 0, ndc: new THREE.Vector2()
    };

    this._buildClassroom();
  }

  setRepoBaseUrl(url) {
    this.glbLib.setBaseUrl(url);
  }

  _buildClassroom() {
    const W = 8.4, D = 8.4, H = 3.6;
    const floorMat = this.matLib.getMaterial({ material: 'wood', texture: 'wood_grain', color: '#8b623f' });
    if (floorMat.map) floorMat.map.repeat.set(6, 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
    floor.rotation.x = -Math.PI / 2;
    this.classroomGroup.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.9 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    this.classroomGroup.add(ceiling);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d5, roughness: 0.9 });
    const makeWall = (w, h, x, y, z, ry) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      this.classroomGroup.add(m);
    };
    makeWall(W, H, 0, H / 2, -D / 2, 0);
    makeWall(W, H, 0, H / 2, D / 2, Math.PI);
    makeWall(D, H, -W / 2, H / 2, 0, Math.PI / 2);
    makeWall(D, H, W / 2, H / 2, 0, -Math.PI / 2);

    this.smartboard = new SmartBoard(3.2, 1.65);
    this.smartboard.group.position.set(-0.15, 1.65, -D / 2 + 0.06);
    this.scene.add(this.smartboard.group);

    // Teacher's Desk
    const deskMat = this.matLib.getMaterial({ material: 'wood', texture: 'wood_grain', color: '#9b6b43' });
    const legMat = this.matLib.getMaterial({ material: 'metal', color: '#374151' });
    const desk = new THREE.Group();
    desk.position.set(2.05, 0, -2.35);
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.06, 0.78), deskMat);
    top.position.y = 0.75;
    desk.add(top);
    for (const [lx, lz] of [[-0.65, -0.32], [0.65, -0.32], [-0.65, 0.32], [0.65, 0.32]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.73, 0.06), legMat);
      leg.position.set(lx, 0.365, lz);
      desk.add(leg);
    }
    this.classroomGroup.add(desk);
    this.colliders.push({ minX: 1.32, maxX: 2.78, minZ: -2.74, maxZ: -1.96, topY: 0.78 });

    // Center demo mat
    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 36),
      this.matLib.getMaterial({ material: 'fabric', texture: 'woven', color: '#264653' })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.004, -1.2);
    this.classroomGroup.add(rug);
  }

  setClassroomVisible(visible, keepSmartboard = false) {
    this.classroomVisible = Boolean(visible);
    this.classroomGroup.visible = this.classroomVisible;
    if (this.smartboard?.group) {
      this.smartboard.group.visible = this.classroomVisible || Boolean(keepSmartboard);
    }
  }

  setSmartboardVisible(visible) {
    if (this.smartboard?.group) this.smartboard.group.visible = Boolean(visible);
  }

  drawAir(params = {}) {
    return this.airDrawing.draw(params);
  }

  _nextFreeSlot() {
    // Pick a slot furthest from existing objects so objects never pile up on top of each other
    let best = DEMO_SLOTS[this._slotIdx % DEMO_SLOTS.length];
    let bestMinD = -1;
    for (const cand of DEMO_SLOTS) {
      let minD = 999;
      for (const rec of this.objects.values()) {
        this.getObjectWorldPos(rec.id, _vB);
        minD = Math.min(minD, cand.distanceTo(_vB));
      }
      if (minD > bestMinD) { bestMinD = minD; best = cand; }
    }
    this._slotIdx++;
    return best.clone();
  }

  /**
   * Smart Object Spawner:
   *  1. Special physics types: cloth -> Verlet cloth | water_container/beaker -> sloshing liquid vessel
   *  2. GLB lookup by concept/name: checks models/<name>.glb (e.g. tree.glb)
   *  3. Procedural fallback: compiles improvised multi-part PBR geometry from parts[]
   */
  async spawnObject(params = {}, handWorldPos = null) {
    // Keep classroom uncluttered: auto-dissolve oldest object if > 4 active
    if (this.objects.size >= 4) {
      const oldestKey = this.objects.keys().next().value;
      if (oldestKey) this.removeObject(oldestKey, true);
    }

    const baseLabel = String(params.concept || params.model_name || params.name || params.type || 'obj').trim();
    const id = params.object_id || params.id || `${baseLabel.toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'obj'}_${this._seq++}`;
    if (this.objects.has(id)) this.removeObject(id, false);

    const pos = Array.isArray(params.position)
      ? new THREE.Vector3(Number(params.position[0]) || 0, Number(params.position[1]) || 1.2, Number(params.position[2]) || -1.05)
      : this._nextFreeSlot();
    const type = String(params.type || params.name || 'dynamic').toLowerCase().trim();

    if (type === 'cloth') {
      const cloth = createClothObject(this.matLib, {
        color: params.color || params.appearance || '#3b82f6',
        position: pos
      });
      cloth.mesh.name = id;
      cloth.mesh.userData.objectId = id;
      this.objectsGroup.add(cloth.mesh);

      const rec = {
        id, type: 'cloth', source: 'procedural_cloth',
        object: cloth.mesh, cloth,
        gripType: 'palm_wrap', gripRadius: 0.34,
        physicsEnabled: false, velocity: new THREE.Vector3(), mass: 0.2, restitution: 0.1,
        grabbedBy: null, grabAnchor: null, dims: { L: 0.58, H: 0.7, W: 0.04 }, customBehavior: null
      };
      this.objects.set(id, rec);
      this.recentNames.push(baseLabel);
      if (this.recentNames.length > 10) this.recentNames.shift();
      this.vfx.burstParticles(pos, { count: 14, color: 0x7ce3c4, speed: 0.65 });
      return rec;
    }

    let built = null;
    let source = 'procedural';

    if (type === 'water_container' || type === 'liquid_container' || type === 'tank' || type === 'beaker') {
      const d = params.dimensions || {};
      built = createLiquidVessel(this.matLib, {
        length: Number(d.length ?? 0.44),
        width: Number(d.width ?? 0.34),
        height: Number(d.height ?? 0.42),
        fill: Number(params.waterFill ?? params.fill ?? 0.6),
        color: params.color || '#0ea5e9',
        shape: type === 'beaker' || params.shape === 'cylinder' ? 'cylinder' : 'box'
      });
      source = 'procedural_liquid';
    } else {
      // Try loading models/<concept>.glb first!
      const glbCandidate = params.concept || params.model_name || params.name || '';
      if (glbCandidate) {
        built = await this.glbLib.tryLoadConcept(glbCandidate, Number(params.targetSize || 0.54));
        if (built) source = `glb:${built.fromGlb}.glb`;
      }
      // Fallback: compile improvised multi-part 3D geometry
      if (!built && params.parts) {
        built = compileDynamicObject(this.matLib, params);
        if (built) source = 'procedural_parts';
      }
    }

    // Last-resort creative procedural crystal/atom fallback if both GLB and parts[] were missing
    if (!built) {
      built = compileDynamicObject(this.matLib, {
        name: baseLabel,
        targetSize: 0.48,
        parts: [
          { shape: 'icosahedron', pos: [0, 0, 0], size: [0.14], color: params.color || '#38bdf8', material: 'glossy', anim: { spin_y: 0.6 } },
          { shape: 'torus', pos: [0, 0, 0], rot: [60, 20, 0], size: [0.22, 0.015], color: '#ffe066', material: 'neon', anim: { spin_z: 1.1 } },
          { shape: 'sphere', pos: [0.22, 0, 0], size: [0.035], color: '#f43f5e', material: 'metal', radial_count: 3, anim: { orbit: 1.6 } }
        ]
      });
      source = 'procedural_fallback';
    }

    const obj = built.group;
    obj.name = id;
    obj.userData.objectId = id;
    obj.traverse(n => { n.userData.objectId = id; });
    obj.position.copy(pos);
    if (Array.isArray(params.scale)) obj.scale.set(params.scale[0] ?? 1, params.scale[1] ?? 1, params.scale[2] ?? 1);
    this.objectsGroup.add(obj);

    const rec = {
      id, type, source, object: obj,
      gripType: built.gripType, gripRadius: built.gripRadius,
      dims: built.dims, customBehavior: built.customBehavior,
      physicsEnabled: Boolean(params.physics),
      velocity: new THREE.Vector3(), mass: 1, restitution: 0.42,
      grabbedBy: null, grabAnchor: null,
      spinRate: Number(params.spinRate ?? (params.spin ? 0.4 : 0))
    };
    this.objects.set(id, rec);
    this.recentNames.push(baseLabel);
    if (this.recentNames.length > 10) this.recentNames.shift();

    const anim = String(params.animation || 'smoke_reveal').toLowerCase();
    if (anim === 'smoke_reveal' || anim === 'smoke') {
      this.vfx.smokeReveal(obj, { handWorldPos, targetWorldPos: pos });
    } else if (anim === 'dissolve_in' || anim === 'dissolve') {
      this.vfx.dissolveIn(obj, { duration: 0.9 });
    }
    return rec;
  }

  getObject(id) {
    return this.objects.get(id) || null;
  }

  getObjectWorldPos(id, out = new THREE.Vector3()) {
    const rec = this.objects.get(id);
    if (!rec) return out.set(0, 0, 0);
    if (rec.cloth) return rec.cloth.getCenter(out);
    return rec.object.getWorldPosition(out);
  }

  removeObject(id, useDissolve = true) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    this.vfx.highlightObject(rec.object, false);
    this.vfx.clearMeasurements(rec.object);
    if (rec.cloth) {
      rec.cloth.dispose();
      this.objects.delete(id);
      return true;
    }
    const finalize = () => {
      rec.object.parent?.remove(rec.object);
      rec.object.traverse(n => { n.geometry?.dispose?.(); });
    };
    this.objects.delete(id);
    if (useDissolve) this.vfx.dissolveOut(rec.object, { duration: 0.72, onComplete: finalize });
    else finalize();
    return true;
  }

  clearAllObjects() {
    for (const id of Array.from(this.objects.keys())) this.removeObject(id, false);
  }

  transformObject(id, params = {}) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    if (!rec.cloth) {
      if (Array.isArray(params.position)) rec.object.position.set(params.position[0], params.position[1], params.position[2]);
      if (Array.isArray(params.rotation)) rec.object.rotation.set(params.rotation[0], params.rotation[1], params.rotation[2]);
      if (Array.isArray(params.scale)) rec.object.scale.set(params.scale[0], params.scale[1], params.scale[2]);
    }
    if (params.waterFill !== undefined && rec.customBehavior?.kind === 'liquid_vessel') {
      rec.customBehavior.state.setWaterFill(params.waterFill);
    }
    if (params.dimensions && rec.customBehavior?.kind === 'liquid_vessel') {
      const d = params.dimensions;
      rec.customBehavior.state.setDimensions(
        Number(d.length ?? rec.customBehavior.state.L),
        Number(d.width ?? rec.customBehavior.state.W),
        Number(d.height ?? rec.customBehavior.state.H)
      );
      rec.dims = { L: rec.customBehavior.state.L, W: rec.customBehavior.state.W, H: rec.customBehavior.state.H };
    }
    if (params.spinRate !== undefined) rec.spinRate = Number(params.spinRate);
    if (params.physics !== undefined) rec.physicsEnabled = Boolean(params.physics);
    if (params.explode !== undefined) this.vfx.explodeObject(rec.object, Number(params.explode));
    return true;
  }

  attachToAnchor(id, anchorObject3D, holderTag = 'teacher', offset = new THREE.Vector3()) {
    const rec = this.objects.get(id);
    if (!rec || !anchorObject3D) return false;
    if (rec.cloth) {
      rec.grabbedBy = holderTag; rec.grabAnchor = anchorObject3D;
      return true;
    }
    rec.grabbedBy = holderTag; rec.grabAnchor = anchorObject3D;
    rec.physicsEnabled = false; rec.velocity.set(0, 0, 0);
    anchorObject3D.add(rec.object);
    rec.object.position.copy(offset);
    rec.object.rotation.set(0, 0, 0);
    return true;
  }

  releaseObject(id, velocity = null, enablePhysics = true) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    if (rec.cloth) {
      rec.cloth.releaseGrabbed(false);
      rec.cloth.unpinAll();
      if (velocity) rec.cloth.applyImpulse(velocity);
      rec.grabbedBy = null; rec.grabAnchor = null;
      return true;
    }
    if (rec.object.parent && rec.object.parent !== this.objectsGroup) {
      rec.object.getWorldPosition(_vA);
      rec.object.getWorldQuaternion(_qA);
      this.objectsGroup.add(rec.object);
      rec.object.position.copy(_vA);
      rec.object.quaternion.copy(_qA);
    }
    rec.grabbedBy = null; rec.grabAnchor = null; rec.physicsEnabled = enablePhysics;
    if (velocity) rec.velocity.copy(velocity);
    if (velocity && velocity.lengthSq() > 0.6) this.vfx.createTrail(rec.object, { duration: 1.2 });
    return true;
  }

  teacherGrabObject(id, teacher, hand = 'right') {
    const rec = this.objects.get(id);
    if (!rec || !teacher) return false;
    this.getObjectWorldPos(id, _vA);
    // If far away, walk closer to demonstration spot
    const distXZ = Math.hypot(_vA.x - teacher.root.position.x, _vA.z - teacher.root.position.z);
    if (distXZ > 1.1) {
      const approach = _vA.clone().lerp(teacher.root.position, 0.55);
      approach.y = 0;
      teacher.walkTo(approach, { lookAtPos: teacher.studentHeadWorld });
    }
    // Hold object up comfortably at chest/presentation height in front of teacher
    const holdPos = teacher.root.position.clone().add(new THREE.Vector3(hand === 'left' ? 0.24 : -0.18, 1.22, 0.42));
    teacher.heldObject = rec;
    teacher.holdInHand(holdPos, hand, 10.0);
    const anchor = teacher.getHandAnchor(hand);
    this.attachToAnchor(id, anchor, 'teacher', new THREE.Vector3(0, 0.05, 0.08));
    this.vfx.burstParticles(_vA, { count: 12, color: 0xffe066, speed: 0.5 });
    return true;
  }

  teacherDropObject(id, teacher, enablePhysics = true) {
    const rec = this.objects.get(id || teacher?.heldObject?.id);
    if (!rec) { teacher?.clearIK?.(); return false; }
    this.releaseObject(rec.id, new THREE.Vector3(0, 0.2, 0.2), enablePhysics);
    if (teacher) {
      teacher.heldObject = null;
      teacher.clearIK();
    }
    return true;
  }

  setupPointerInteraction(camera, domElement, orbitControls) {
    const pd = this._pointerDrag;
    const setNDC = ev => {
      const rect = domElement.getBoundingClientRect();
      pd.ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pd.ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    domElement.addEventListener('pointerdown', ev => {
      if (pd.active) return;
      setNDC(ev);
      this._raycaster.setFromCamera(pd.ndc, camera);
      let hits = [];
      try { hits = this._raycaster.intersectObjects(this.objectsGroup.children, true); } catch { return; }
      if (!hits.length) return;
      const objId = hits[0].object?.userData?.objectId;
      const rec = this.objects.get(objId);
      if (!rec) return;

      pd.active = true; pd.pointerId = ev.pointerId; pd.objectId = objId;
      pd.downTime = performance.now(); pd.movedDist = 0;
      rec.grabbedBy = 'student_touch'; rec.physicsEnabled = false; rec.velocity.set(0, 0, 0);

      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);

      if (rec.cloth) {
        _vA.copy(hits[0].point);
        rec.cloth.grabNearest(_vA);
      } else {
        if (rec.object.parent !== this.objectsGroup) {
          rec.object.getWorldPosition(_vA);
          rec.object.getWorldQuaternion(_qA);
          this.objectsGroup.add(rec.object);
          rec.object.position.copy(_vA);
          rec.object.quaternion.copy(_qA);
        } else {
          rec.object.getWorldPosition(_vA);
        }
      }

      pd.plane.setFromNormalAndCoplanarPoint(camDir.negate(), _vA);
      this._raycaster.ray.intersectPlane(pd.plane, _vB);
      pd.offset.copy(_vA).sub(_vB);
      pd.lastPos.copy(_vA);
      pd.vel.set(0, 0, 0);
      if (orbitControls) orbitControls.enabled = false;
      domElement.setPointerCapture?.(ev.pointerId);
      this.vfx.highlightObject(rec.object, true, { color: 0x7ce3c4 });
      this.onObjectEvent?.('student_grab', { object_id: objId, hand: 'touch' });
    });

    domElement.addEventListener('pointermove', ev => {
      if (!pd.active || ev.pointerId !== pd.pointerId) return;
      const rec = this.objects.get(pd.objectId);
      if (!rec) return;
      setNDC(ev);
      this._raycaster.setFromCamera(pd.ndc, camera);
      if (this._raycaster.ray.intersectPlane(pd.plane, _vB)) {
        const nextPos = _vB.add(pd.offset);
        const delta = nextPos.clone().sub(pd.lastPos);
        pd.movedDist += delta.length();
        pd.vel.copy(delta).multiplyScalar(45).clampLength(0, 7);
        pd.lastPos.copy(nextPos);
        if (rec.cloth) {
          rec.cloth.moveGrabbed(nextPos);
        } else {
          rec.object.position.copy(nextPos);
          rec.object.rotation.y += delta.x * 1.4;
          if (rec.isLiquid) rec.object.rotation.z = THREE.MathUtils.clamp(-delta.x * 3.5, -0.45, 0.45);
        }
      }
    });

    const endDrag = ev => {
      if (!pd.active || ev.pointerId !== pd.pointerId) return;
      const rec = this.objects.get(pd.objectId), id = pd.objectId;
      const wasTap = pd.movedDist < 0.04 && performance.now() - pd.downTime < 350;
      pd.active = false; pd.objectId = null;
      if (orbitControls) orbitControls.enabled = true;
      if (!rec) return;
      this.vfx.highlightObject(rec.object, false);
      if (rec.cloth) {
        rec.grabbedBy = null;
        rec.cloth.releaseGrabbed(true);
        if (pd.vel.lengthSq() > 0.25) rec.cloth.applyImpulse(pd.vel);
        this.onObjectEvent?.(wasTap ? 'student_tap' : 'student_release', { object_id: id });
        return;
      }
      if (wasTap) {
        rec.grabbedBy = null;
        this.vfx.burstParticles(rec.object.position, { count: 18, color: 0x7ce3c4, speed: 0.7 });
        this.onObjectEvent?.('student_tap', { object_id: id });
      } else {
        this.releaseObject(id, pd.vel.lengthSq() > 0.25 ? pd.vel.clone() : null, true);
        this.onObjectEvent?.('student_release', { object_id: id, hand: 'touch', speed: pd.vel.length() });
      }
    };
    domElement.addEventListener('pointerup', endDrag);
    domElement.addEventListener('pointercancel', endDrag);
  }

  setupVRControllers(renderer) {
    if (this._vrControllers.length) return;
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -2.5)]);
    for (let i = 0; i < 2; i++) {
      const ctrl = renderer.xr.getController(i);
      ctrl.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x7ce3c4, transparent: true, opacity: 0.55 })));
      this.scene.add(ctrl);
      const state = { index: i, ctrl, heldId: null, lastPos: new THREE.Vector3(), vel: new THREE.Vector3() };

      const tryGrab = () => {
        if (state.heldId) return;
        ctrl.getWorldPosition(_vA);
        let best = null, bestDist = 0.45;
        for (const rec of this.objects.values()) {
          this.getObjectWorldPos(rec.id, _vB);
          const d = _vA.distanceTo(_vB);
          if (d < bestDist + rec.gripRadius) { bestDist = d; best = rec; }
        }
        if (!best) {
          this._tempMatrix.identity().extractRotation(ctrl.matrixWorld);
          this._raycaster.ray.origin.copy(_vA);
          this._raycaster.ray.direction.set(0, 0, -1).applyMatrix4(this._tempMatrix);
          let hits = [];
          try { hits = this._raycaster.intersectObjects(this.objectsGroup.children, true); } catch { return; }
          if (hits.length && hits[0].distance < 4.5) {
            const id = hits[0].object?.userData?.objectId;
            if (id) best = this.objects.get(id);
          }
        }
        if (!best) return;

        if (best.cloth) {
          state.heldId = best.id;
          best.grabbedBy = `student_${i}`;
          best.cloth.grabNearest(_vA);
          this.onObjectEvent?.('student_grab', { object_id: best.id, hand: i });
          return;
        }

        const other = this._vrControllers[1 - i];
        if (other && other.heldId === best.id) {
          other.ctrl.getWorldPosition(_vB);
          this._twoHandResize = {
            active: true, id: best.id,
            initDist: Math.max(0.08, _vA.distanceTo(_vB)),
            initScale: best.object.scale.clone()
          };
          state.heldId = best.id;
          return;
        }

        state.heldId = best.id;
        this.attachToAnchor(best.id, ctrl, `student_${i}`, new THREE.Vector3(0, 0, -Math.min(0.22, best.gripRadius)));
        this.onObjectEvent?.('student_grab', { object_id: best.id, hand: i });
      };

      const tryRelease = () => {
        if (!state.heldId) return;
        const id = state.heldId;
        state.heldId = null;
        const rec = this.objects.get(id);
        if (rec?.cloth) {
          rec.grabbedBy = null;
          rec.cloth.releaseGrabbed(true);
          rec.cloth.applyImpulse(state.vel);
          this.onObjectEvent?.('student_release', { object_id: id, hand: i, speed: state.vel.length() });
          return;
        }
        if (this._twoHandResize.active && this._twoHandResize.id === id) {
          this._twoHandResize.active = false;
          return;
        }
        this.releaseObject(id, state.vel.clone().multiplyScalar(1.15), true);
        this.onObjectEvent?.('student_release', { object_id: id, hand: i, speed: state.vel.length() });
      };

      ctrl.addEventListener('selectstart', tryGrab);
      ctrl.addEventListener('selectend', tryRelease);
      ctrl.addEventListener('squeezestart', tryGrab);
      ctrl.addEventListener('squeezeend', tryRelease);
      this._vrControllers.push(state);
    }
  }

  getSceneSummary() {
    const items = [];
    for (const rec of this.objects.values()) {
      this.getObjectWorldPos(rec.id, _vA);
      items.push({
        id: rec.id,
        type: rec.type,
        source: rec.source,
        position: [Number(_vA.x.toFixed(2)), Number(_vA.y.toFixed(2)), Number(_vA.z.toFixed(2))]
      });
    }
    return items;
  }

  update(dt, elapsed) {
    const safeDt = Math.min(dt, 0.04);
    this.airDrawing.update(safeDt);

    for (const st of this._vrControllers) {
      st.ctrl.getWorldPosition(_vA);
      if (safeDt > 1e-4) st.vel.subVectors(_vA, st.lastPos).divideScalar(safeDt).clampLength(0, 9);
      st.lastPos.copy(_vA);
      if (st.heldId) {
        const heldRec = this.objects.get(st.heldId);
        if (heldRec?.cloth) heldRec.cloth.moveGrabbed(_vA);
      }
    }

    if (this._twoHandResize.active && this._vrControllers.length === 2) {
      const rec = this.objects.get(this._twoHandResize.id);
      if (rec && !rec.cloth) {
        this._vrControllers[0].ctrl.getWorldPosition(_vA);
        this._vrControllers[1].ctrl.getWorldPosition(_vB);
        const factor = THREE.MathUtils.clamp(_vA.distanceTo(_vB) / this._twoHandResize.initDist, 0.35, 3.0);
        rec.object.scale.copy(this._twoHandResize.initScale).multiplyScalar(factor);
      }
    }

    if (this.paused) return;

    for (const rec of this.objects.values()) {
      if (rec.cloth) {
        if (rec.grabAnchor) {
          rec.grabAnchor.getWorldPosition(_vA);
          rec.cloth.setPinPosition(0, _vA.clone().add(new THREE.Vector3(-0.16, 0, 0)));
          rec.cloth.setPinPosition(1, _vA.clone().add(new THREE.Vector3(0.16, 0, 0)));
        }
        rec.cloth.update(safeDt, elapsed);
        continue;
      }
      if (rec.customBehavior?.update) rec.customBehavior.update(safeDt, elapsed);
      if (rec.spinRate && !rec.grabbedBy) rec.object.rotation.y += rec.spinRate * safeDt;
      if (!rec.physicsEnabled || rec.grabbedBy) continue;

      rec.velocity.y -= 9.81 * safeDt;
      rec.velocity.multiplyScalar(1 - 0.08 * safeDt);
      rec.object.position.addScaledVector(rec.velocity, safeDt);
      // Gradually settle liquid tilt upright on floor
      if (rec.isLiquid) rec.object.rotation.z = THREE.MathUtils.lerp(rec.object.rotation.z, 0, 1 - Math.exp(-safeDt * 4));

      const halfH = Math.max(0.08, (rec.dims?.H ?? 0.3) * 0.5 * rec.object.scale.y);
      const p = rec.object.position;
      if (p.y - halfH < 0) {
        p.y = halfH;
        rec.velocity.y = Math.abs(rec.velocity.y) > 0.45 ? -rec.velocity.y * rec.restitution : 0;
        rec.velocity.x *= 0.86;
        rec.velocity.z *= 0.86;
      }
      if (this.classroomVisible) {
        for (const col of this.colliders) {
          if (p.x > col.minX && p.x < col.maxX && p.z > col.minZ && p.z < col.maxZ && p.y - halfH < col.topY && p.y > col.topY - 0.15 && rec.velocity.y <= 0) {
            p.y = col.topY + halfH;
            rec.velocity.y = Math.abs(rec.velocity.y) > 0.4 ? -rec.velocity.y * rec.restitution : 0;
            rec.velocity.x *= 0.84;
            rec.velocity.z *= 0.84;
          }
        }
      }
    }
  }

  dispose() {
    this.clearAllObjects();
    this.airDrawing.dispose();
    this.matLib.dispose();
    this.smartboard?.dispose();
    this.scene.remove(this.smartboard?.group);
    this.classroomGroup.traverse(n => { n.geometry?.dispose?.(); });
    this.scene.remove(this.classroomGroup);
    this.scene.remove(this.objectsGroup);
  }
}