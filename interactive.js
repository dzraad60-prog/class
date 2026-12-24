import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _box = new THREE.Box3();

function makeWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#8b623f';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 64) {
    ctx.fillStyle = y % 128 === 0 ? '#7d5636' : '#926945';
    ctx.fillRect(0, y, 512, 62);
    ctx.fillStyle = 'rgba(45, 25, 10, 0.35)';
    ctx.fillRect(0, y + 62, 512, 2);
    for (let s = 0; s < 14; s++) {
      ctx.fillStyle = 'rgba(55, 30, 12, 0.14)';
      ctx.fillRect(Math.random() * 512, y + Math.random() * 58, 40 + Math.random() * 140, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWallTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e8e2d5';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#d4cab8';
  ctx.fillRect(0, 185, 256, 71);
  ctx.fillStyle = '#b9ad97';
  ctx.fillRect(0, 182, 256, 5);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SmartBoard {
  constructor(width = 3.2, height = 1.65) {
    this.width = width;
    this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 528;
    this.ctx = this.canvas.getContext('2d');
    const raw = this.ctx.fillText.bind(this.ctx);
    this.ctx.fillText = (text, x, y, ...r) => {
      const c = this.ctx, ar = /[\u0600-\u06FF]/.test(text);
      c.save();
      if (ar) {
        c.direction = 'rtl';
        if (c.textAlign === 'left' && x < 90) { c.textAlign = 'right'; x = c.canvas.width - x; }
      }
      raw(text, x, y, ...r);
      c.restore();
    };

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

    this.state = { title: 'Interactive Classroom', lines: [], formula: '', diagram: null };
    this.clear('Interactive Classroom', ['Speak naturally or tap Verify Volume Demo to begin!']);
  }

  _drawHeader(title) {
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

    ctx.fillStyle = '#9be8d0';
    ctx.font = 'bold 36px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(title || 'السبورة', 38, 28);

    ctx.strokeStyle = 'rgba(155, 232, 208, 0.4)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(36, 78);
    ctx.lineTo(canvas.width - 36, 78);
    ctx.stroke();
  }

  clear(title = 'السبورة', lines = []) {
    this.state = { title, lines, formula: '', diagram: null };
    this._drawHeader(title);
    const { ctx } = this;
    ctx.fillStyle = '#eef8f5';
    ctx.font = '28px system-ui, sans-serif';
    lines.slice(0, 8).forEach((ln, i) => {
      ctx.fillText(String(ln), 42, 110 + i * 48);
    });
    this.texture.needsUpdate = true;
  }

  write(title, lines = [], highlight = '') {
    this.state = { title, lines, formula: '', diagram: null };
    this._drawHeader(title);
    const { ctx, canvas } = this;
    let y = 108;
    for (const raw of lines.slice(0, 8)) {
      const text = String(raw);
      const isHi = highlight && text.toLowerCase().includes(String(highlight).toLowerCase());
      if (isHi) {
        ctx.fillStyle = 'rgba(255, 224, 102, 0.16)';
        ctx.fillRect(36, y - 6, canvas.width - 72, 46);
        ctx.fillStyle = '#ffe066';
      } else {
        ctx.fillStyle = '#f1f8f5';
      }
      ctx.font = isHi ? 'bold 29px system-ui, sans-serif' : '27px system-ui, sans-serif';
      ctx.fillText('• ' + text, 44, y);
      y += 50;
    }
    this.texture.needsUpdate = true;
  }

  drawFormula(formula, subtitle = '', highlightTerms = []) {
    this.state.formula = formula;
    this._drawHeader('Formula & Concept');
    const { ctx, canvas } = this;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.strokeStyle = '#7ce3c4';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(70, 118, canvas.width - 140, 150, 22);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffe066';
    ctx.font = 'bold 58px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formula, canvas.width / 2, 193);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    if (subtitle) {
      ctx.fillStyle = '#e5f4ef';
      ctx.font = '27px system-ui, sans-serif';
      ctx.fillText(subtitle, 74, 300);
    }

    if (highlightTerms.length) {
      let x = 74;
      const y = 378;
      for (const term of highlightTerms.slice(0, 4)) {
        const w = Math.min(260, ctx.measureText(term).width + 44);
        ctx.fillStyle = 'rgba(124, 227, 196, 0.16)';
        ctx.strokeStyle = '#7ce3c4';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, y, w, 46, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.fillText(term, x + 16, y + 11);
        x += w + 18;
      }
    }
    this.texture.needsUpdate = true;
  }

  drawDiagram(kind = 'volume_prism', data = {}) {
    this._drawHeader(data.title || 'Visual Diagram');
    const { ctx, canvas } = this;
    const cx = canvas.width * 0.34;
    const cy = 295;

    ctx.save();
    ctx.lineWidth = 3;
    if (kind === 'volume_prism' || kind === 'rectangle') {
      const w = 220, h = 150, dx = 75, dy = -55;
      ctx.strokeStyle = '#7ce3c4';
      ctx.fillStyle = 'rgba(90, 200, 250, 0.22)';
      ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
      ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
      ctx.beginPath();
      ctx.moveTo(cx - w / 2, cy - h / 2); ctx.lineTo(cx - w / 2 + dx, cy - h / 2 + dy);
      ctx.lineTo(cx + w / 2 + dx, cy - h / 2 + dy); ctx.lineTo(cx + w / 2, cy - h / 2);
      ctx.moveTo(cx + w / 2 + dx, cy - h / 2 + dy); ctx.lineTo(cx + w / 2 + dx, cy + h / 2 + dy);
      ctx.lineTo(cx + w / 2, cy + h / 2);
      ctx.stroke();
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText(data.lLabel || 'الطول', cx - 45, cy + h / 2 + 18);
      ctx.fillText(data.hLabel || 'الارتفاع', cx + w / 2 + 88, cy - 10);
      ctx.fillText(data.wLabel || 'العرض', cx + w / 2 + 22, cy + h / 2 + 4);
    } else if (kind === 'pyramid') {
      ctx.strokeStyle = '#ffe066';
      ctx.fillStyle = 'rgba(255, 224, 102, 0.16)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 140);
      ctx.lineTo(cx - 125, cy + 95);
      ctx.lineTo(cx + 90, cy + 115);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - 140);
      ctx.lineTo(cx + 150, cy + 50);
      ctx.lineTo(cx + 90, cy + 115);
      ctx.stroke();
    } else {
      const nodes = data.nodes || ['Concept', 'Visual', 'Practice'];
      nodes.slice(0, 4).forEach((label, idx) => {
        const bx = 95 + idx * 220;
        const by = 240;
        ctx.fillStyle = 'rgba(124, 227, 196, 0.18)';
        ctx.strokeStyle = '#7ce3c4';
        ctx.beginPath();
        ctx.roundRect(bx, by, 180, 74, 14);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.fillText(String(label), bx + 18, by + 24);
        if (idx < nodes.length - 1) {
          ctx.beginPath();
          ctx.moveTo(bx + 184, by + 37);
          ctx.lineTo(bx + 214, by + 37);
          ctx.stroke();
        }
      });
    }

    const notes = data.notes || [];
    ctx.fillStyle = '#e7f5f0';
    ctx.font = '25px system-ui, sans-serif';
    notes.slice(0, 5).forEach((n, i) => {
      ctx.fillText('• ' + n, canvas.width * 0.60, 140 + i * 54);
    });
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  drawImageSource(imgElement, caption = '') {
    this._drawHeader(caption || 'Visual Illustration');
    const { ctx, canvas } = this;
    const maxW = canvas.width - 120;
    const maxH = canvas.height - 140;
    const scale = Math.min(maxW / imgElement.width, maxH / imgElement.height);
    const dw = imgElement.width * scale;
    const dh = imgElement.height * scale;
    ctx.drawImage(imgElement, (canvas.width - dw) * 0.5, 96 + (maxH - dh) * 0.5, dw, dh);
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

export class InteractiveWorld {
  constructor(scene, vfx, options = {}) {
    this.scene = scene;
    this.vfx = vfx;
    this.onObjectEvent = options.onObjectEvent || null;
    this.imageGeneratorUrl = options.imageGeneratorUrl || '';
    this.publicAssetCatalog = options.publicAssetCatalog || {};

    this.classroomGroup = new THREE.Group();
    this.classroomGroup.name = 'classroom_environment';
    this.scene.add(this.classroomGroup);

    this.objectsGroup = new THREE.Group();
    this.objectsGroup.name = 'interactive_objects';
    this.scene.add(this.objectsGroup);

    this.smartboard = null;
    this.classroomVisible = true;
    this.classroomAnchors = {
      boardStand: new THREE.Vector3(-0.65, 0, -2.05),
      centerDemo: new THREE.Vector3(0.0, 0, -1.25),
      deskStand: new THREE.Vector3(1.55, 0, -1.75),
      studentDefault: new THREE.Vector3(0.0, 0, 0.95)
    };

    this.objects = new Map();
    this.colliders = [];
    this.gltfLoader = new GLTFLoader();
    this.assetCache = new Map();
    this._seq = 1;
    this.paused = false;

    this._vrControllers = [];
    this._raycaster = new THREE.Raycaster();
    this._tempMatrix = new THREE.Matrix4();

    // Mobile touch / desktop mouse drag state
    this._pointerDrag = {
      active: false,
      pointerId: null,
      objectId: null,
      plane: new THREE.Plane(),
      offset: new THREE.Vector3(),
      lastPos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      downTime: 0,
      movedDist: 0,
      ndc: new THREE.Vector2()
    };

    this._buildClassroom();
  }

  _buildClassroom() {
    const W = 8.4, D = 8.4, H = 3.6;
    const woodTex = makeWoodTexture();
    const wallTex = makeWallTexture();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.78, metalness: 0.04 })
    );
    floor.rotation.x = -Math.PI / 2;
    this.classroomGroup.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.9 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    this.classroomGroup.add(ceiling);

    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.88 });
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

    // Smartboard is placed directly in scene so it can remain visible OR be hidden independently of the classroom walls when SPZ loads
    this.smartboard = new SmartBoard(3.2, 1.65);
    this.smartboard.group.position.set(-0.15, 1.65, -D / 2 + 0.06);
    this.scene.add(this.smartboard.group);

    // Teacher's Desk
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x9b6b43, roughness: 0.6 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.5, metalness: 0.4 });
    const deskGroup = new THREE.Group();
    deskGroup.position.set(2.05, 0, -2.35);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.06, 0.78), deskMat);
    deskTop.position.y = 0.75;
    deskGroup.add(deskTop);
    for (const [lx, lz] of [[-0.65, -0.32], [0.65, -0.32], [-0.65, 0.32], [0.65, 0.32]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.73, 0.06), legMat);
      leg.position.set(lx, 0.365, lz);
      deskGroup.add(leg);
    }
    for (let i = 0; i < 3; i++) {
      const bk = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.04, 0.18),
        new THREE.MeshStandardMaterial({ color: [0x2563eb, 0xdc2626, 0x059669][i], roughness: 0.7 })
      );
      bk.position.set(0.42, 0.8 + i * 0.042, 0.08);
      bk.rotation.y = (i - 1) * 0.12;
      deskGroup.add(bk);
    }
    const globeStand = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.08, 14), legMat);
    globeStand.position.set(-0.46, 0.82, -0.14);
    const globeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 18, 14),
      new THREE.MeshStandardMaterial({ color: 0x2b8cbe, roughness: 0.45 })
    );
    globeSphere.position.set(-0.46, 0.96, -0.14);
    deskGroup.add(globeStand, globeSphere);
    this.classroomGroup.add(deskGroup);
    this.colliders.push({ minX: 1.32, maxX: 2.78, minZ: -2.74, maxZ: -1.96, topY: 0.78 });

    // Teacher's Chair
    const chairGroup = new THREE.Group();
    chairGroup.position.set(2.05, 0, -2.95);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.46), new THREE.MeshStandardMaterial({ color: 0x2b3648, roughness: 0.7 }));
    seat.position.y = 0.46;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.06), new THREE.MeshStandardMaterial({ color: 0x2b3648, roughness: 0.7 }));
    back.position.set(0, 0.72, -0.2);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.18, 0.42, 12), legMat);
    stem.position.y = 0.22;
    chairGroup.add(seat, back, stem);
    this.classroomGroup.add(chairGroup);

    // Bookshelf
    const shelf = new THREE.Group();
    shelf.position.set(W / 2 - 0.28, 0, 0.2);
    const shelfBody = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.9, 1.6), new THREE.MeshStandardMaterial({ color: 0x7c5334, roughness: 0.72 }));
    shelfBody.position.y = 0.95;
    shelf.add(shelfBody);
    const bookColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899];
    for (let row = 0; row < 3; row++) {
      for (let b = 0; b < 7; b++) {
        const bk = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.24 + (b % 3) * 0.04, 0.07),
          new THREE.MeshStandardMaterial({ color: bookColors[(row + b) % bookColors.length], roughness: 0.75 })
        );
        bk.position.set(-0.14, 0.42 + row * 0.52, -0.58 + b * 0.14);
        shelf.add(bk);
      }
    }
    this.classroomGroup.add(shelf);

    // Windows
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.5 });
    const skyMat = new THREE.MeshBasicMaterial({ color: 0xbde4ff });
    for (const wz of [-1.4, 1.2]) {
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.45), skyMat);
      glass.position.set(-W / 2 + 0.03, 1.78, wz);
      glass.rotation.y = Math.PI / 2;
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 1.85), frameMat);
      topBar.position.set(-W / 2 + 0.04, 2.52, wz);
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 1.88), frameMat);
      botBar.position.set(-W / 2 + 0.05, 1.04, wz);
      this.classroomGroup.add(glass, topBar, botBar);
    }

    // Center demo mat
    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 36),
      new THREE.MeshStandardMaterial({ color: 0x264653, roughness: 0.92 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.004, -1.2);
    this.classroomGroup.add(rug);
  }

  /**
   * Hides/shows the built-in procedural classroom (called automatically when an SPZ environment loads).
   */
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

  _parseColor(val, fallback = 0x38bdf8) {
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
      const map = {
        solid_blue: 0x3b82f6, blue: 0x3b82f6,
        red: 0xef4444, green: 0x10b981,
        yellow: 0xfacc15, gold: 0xf59e0b,
        purple: 0x8b5cf6, orange: 0xf97316,
        white: 0xf8fafc, glass: 0x93c5fd,
        pink: 0xec4899, teal: 0x14b8a6
      };
      if (map[val.toLowerCase()]) return map[val.toLowerCase()];
      try { return new THREE.Color(val).getHex(); } catch { return fallback; }
    }
    return fallback;
  }

  _buildProceduralObject(type, opts = {}) {
    const t = String(type || 'box').toLowerCase().trim();
    const color = this._parseColor(opts.appearance || opts.color, 0x38bdf8);
    const group = new THREE.Group();
    const dims = opts.dimensions || {};
    let L = Number(dims.length ?? dims.x ?? 0.42);
    let H = Number(dims.height ?? dims.y ?? 0.42);
    let W = Number(dims.width ?? dims.z ?? 0.42);
    let gripType = 'sides';
    let gripRadius = Math.max(L, H, W) * 0.5;
    let customBehavior = null;

    if (t === 'water_container' || t === 'rectangular_prism_water' || t === 'tank' || t === 'volume_container') {
      L = Number(dims.length ?? 0.48);
      H = Number(dims.height ?? 0.42);
      W = Number(dims.width ?? 0.34);
      gripType = 'two_handed';
      gripRadius = Math.max(L, W) * 0.5;

      const glassGeo = new THREE.BoxGeometry(L, H, W);
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xdbeafe, transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.05, depthWrite: false, side: THREE.DoubleSide
      });
      const glassBox = new THREE.Mesh(glassGeo, glassMat);
      group.add(glassBox);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(glassGeo),
        new THREE.LineBasicMaterial({ color: 0x7dd3fc })
      );
      group.add(edges);

      const waterFill = THREE.MathUtils.clamp(Number(opts.waterFill ?? 0.6), 0, 0.98);
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.25, transparent: true, opacity: 0.72, roughness: 0.14
      });
      const waterMesh = new THREE.Mesh(new THREE.BoxGeometry(L * 0.95, 1, W * 0.95), waterMat);
      group.add(waterMesh);

      const surfaceMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(L * 0.95, W * 0.95, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
      );
      surfaceMesh.rotation.x = -Math.PI / 2;
      group.add(surfaceMesh);

      const state = {
        L, H, W, fill: waterFill, targetFill: waterFill,
        setWaterFill(f) { this.targetFill = THREE.MathUtils.clamp(Number(f), 0, 0.98); },
        setDimensions(nl, nw, nh) {
          this.L = Math.max(0.15, nl); this.W = Math.max(0.15, nw); this.H = Math.max(0.15, nh);
          glassBox.geometry.dispose(); glassBox.geometry = new THREE.BoxGeometry(this.L, this.H, this.W);
          edges.geometry.dispose(); edges.geometry = new THREE.EdgesGeometry(glassBox.geometry);
          waterMesh.geometry.dispose(); waterMesh.geometry = new THREE.BoxGeometry(this.L * 0.95, 1, this.W * 0.95);
          surfaceMesh.geometry.dispose(); surfaceMesh.geometry = new THREE.PlaneGeometry(this.L * 0.95, this.W * 0.95, 6, 6);
        }
      };

      customBehavior = {
        kind: 'water_container', state,
        update(dt, elapsed) {
          state.fill = THREE.MathUtils.lerp(state.fill, state.targetFill, 1 - Math.exp(-dt * 2.5));
          const wh = Math.max(0.005, state.H * state.fill);
          waterMesh.visible = state.fill > 0.01;
          surfaceMesh.visible = state.fill > 0.01;
          waterMesh.scale.y = wh;
          waterMesh.position.y = -state.H * 0.5 + wh * 0.5 + 0.004;
          surfaceMesh.position.y = -state.H * 0.5 + wh + 0.005 + Math.sin(elapsed * 3.8) * 0.004;
        }
      };
    } else if (t === 'pyramid') {
      const r = Math.max(L, W) * 0.55;
      const h = H * 1.1;
      gripType = 'underneath';
      gripRadius = r;
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.42, 0.025, r * 1.42),
        new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.45 })
      );
      base.position.y = -h * 0.5;
      group.add(base);

      const apex = new THREE.Vector3(0, h * 0.5, 0);
      const half = r * 0.71;
      const corners = [
        new THREE.Vector3(-half, -h * 0.5, half),
        new THREE.Vector3(half, -h * 0.5, half),
        new THREE.Vector3(half, -h * 0.5, -half),
        new THREE.Vector3(-half, -h * 0.5, -half)
      ];
      const faceMat = new THREE.MeshStandardMaterial({ color, roughness: 0.35, side: THREE.DoubleSide });
      for (let i = 0; i < 4; i++) {
        const c0 = corners[i], c1 = corners[(i + 1) % 4];
        const triGeo = new THREE.BufferGeometry();
        triGeo.setAttribute('position', new THREE.Float32BufferAttribute([c0.x, c0.y, c0.z, c1.x, c1.y, c1.z, apex.x, apex.y, apex.z], 3));
        triGeo.computeVertexNormals();
        group.add(new THREE.Mesh(triGeo, faceMat));
      }
      const coneWire = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.ConeGeometry(r, h, 4)),
        new THREE.LineBasicMaterial({ color: 0xffe066 })
      );
      coneWire.rotation.y = Math.PI / 4;
      group.add(coneWire);

      const vMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
      const vGeo = new THREE.SphereGeometry(0.022, 10, 10);
      [apex, ...corners].forEach(pt => {
        const dot = new THREE.Mesh(vGeo, vMat);
        dot.position.copy(pt);
        group.add(dot);
      });
    } else if (t === 'sphere' || t === 'ball' || t === 'heavy_ball' || t === 'light_ball') {
      const rad = t === 'heavy_ball' ? 0.18 : t === 'light_ball' ? 0.11 : 0.15;
      gripType = 'palm_wrap';
      gripRadius = rad;
      group.add(new THREE.Mesh(
        new THREE.SphereGeometry(rad, 24, 18),
        new THREE.MeshStandardMaterial({
          color: t === 'heavy_ball' ? 0x334155 : t === 'light_ball' ? 0xfef08a : color,
          metalness: t === 'heavy_ball' ? 0.75 : 0.15,
          roughness: t === 'heavy_ball' ? 0.3 : 0.45
        })
      ));
    } else if (t === 'heart' || t === 'human_heart') {
      gripType = 'palm_wrap';
      gripRadius = 0.2;
      const lv = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 }));
      lv.scale.set(0.95, 1.35, 0.9); lv.position.set(0.04, -0.04, 0); lv.rotation.z = 0.25;
      const rv = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 14), new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45 }));
      rv.scale.set(0.9, 1.25, 0.85); rv.position.set(-0.06, -0.02, 0.02);
      const aorta = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.028, 12, 20, Math.PI * 1.1), new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 }));
      aorta.position.set(0, 0.12, 0);
      const pulm = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.14, 12), new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.4 }));
      pulm.position.set(-0.04, 0.13, 0.05); pulm.rotation.z = 0.4;
      group.add(lv, rv, aorta, pulm);
      customBehavior = {
        kind: 'heart',
        update(_dt, elapsed) {
          group.scale.setScalar(1 + Math.pow(Math.max(0, Math.sin(elapsed * 4.2)), 6) * 0.09);
        }
      };
    } else if (t === 'cat') {
      gripType = 'underneath';
      gripRadius = 0.22;
      const fur = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.82 });
      const belly = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.85 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.22, 8, 14), fur);
      body.rotation.x = Math.PI / 2;
      const chest = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), belly);
      chest.position.set(0, -0.02, 0.1);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 14), fur);
      head.position.set(0, 0.13, 0.18);
      for (const sx of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.08, 4), fur);
        ear.position.set(sx * 0.065, 0.23, 0.18); ear.rotation.z = -sx * 0.22;
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), eyeMat);
        eye.position.set(sx * 0.04, 0.145, 0.27);
        const legF = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.02, 0.16, 10), fur);
        legF.position.set(sx * 0.06, -0.11, 0.11);
        const legB = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.16, 10), fur);
        legB.position.set(sx * 0.065, -0.11, -0.1);
        group.add(ear, eye, legF, legB);
      }
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf472b6 }));
      nose.position.set(0, 0.115, 0.285);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.26, 10), fur);
      tail.position.set(0, 0.06, -0.22); tail.rotation.x = -0.8;
      group.add(body, chest, head, nose, tail);
      customBehavior = {
        kind: 'cat',
        update(_dt, elapsed) {
          tail.rotation.z = Math.sin(elapsed * 3.2) * 0.35;
          head.rotation.y = Math.sin(elapsed * 1.1) * 0.12;
        }
      };
    } else if (t === 'apple') {
      gripType = 'palm_wrap'; gripRadius = 0.11;
      const apple = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 16), new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 }));
      apple.scale.set(1.05, 0.94, 1.05);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.05, 8), new THREE.MeshStandardMaterial({ color: 0x78350f }));
      stem.position.y = 0.11;
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshStandardMaterial({ color: 0x16a34a }));
      leaf.scale.set(1.4, 0.25, 0.7); leaf.position.set(0.03, 0.12, 0);
      group.add(apple, stem, leaf);
    } else if (t === 'table') {
      gripType = 'two_handed'; gripRadius = 0.45;
      const wood = new THREE.MeshStandardMaterial({ color: 0x92623a, roughness: 0.65 });
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.045, 0.5), wood);
      top.position.y = 0.2;
      group.add(top);
      for (const [lx, lz] of [[-0.32, -0.2], [0.32, -0.2], [-0.32, 0.2], [0.32, 0.2]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.42, 0.045), wood);
        leg.position.set(lx, -0.02, lz);
        group.add(leg);
      }
    } else if (t === 'airplane') {
      gripType = 'palm_wrap'; gripRadius = 0.22;
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.2 });
      const accent = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4 });
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.032, 0.45, 14), bodyMat);
      fuse.rotation.x = Math.PI / 2;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.015, 0.11), accent);
      const tailWing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.012, 0.06), accent);
      tailWing.position.set(0, 0.02, -0.19);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.09, 0.07), accent);
      fin.position.set(0, 0.055, -0.19);
      const prop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.016, 0.012), new THREE.MeshStandardMaterial({ color: 0x1f2937 }));
      prop.position.set(0, 0, 0.235);
      group.add(fuse, wing, tailWing, fin, prop);
      customBehavior = { kind: 'airplane', update(dt) { prop.rotation.z += dt * 18; } };
    } else if (t === 'atom' || t === 'molecule') {
      gripType = 'palm_wrap'; gripRadius = 0.22;
      const nuc = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 14), new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0x9a3412, emissiveIntensity: 0.4 }));
      group.add(nuc);
      const electrons = [];
      for (let i = 0; i < 3; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.004, 8, 36), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 }));
        ring.rotation.set(i * 0.9, i * 1.1, 0);
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 10), new THREE.MeshBasicMaterial({ color: 0x7ce3c4 }));
        ring.add(e);
        group.add(ring);
        electrons.push({ e, speed: 2.2 + i * 0.7, phase: i * 2 });
      }
      customBehavior = {
        kind: 'atom',
        update(_dt, elapsed) {
          for (const item of electrons) {
            const a = elapsed * item.speed + item.phase;
            item.e.position.set(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0);
          }
        }
      };
    } else {
      if (t === 'rectangle' || t === 'flat_rectangle') H = Math.min(H, 0.04);
      gripType = Math.max(L, W) > 0.36 ? 'two_handed' : 'sides';
      gripRadius = Math.max(L, H, W) * 0.5;
      const geo = new THREE.BoxGeometry(L, H, W);
      group.add(
        new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.08 })),
        new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65 }))
      );
    }

    return { group, gripType, gripRadius, dims: { L, H, W }, customBehavior };
  }

  async _loadGlbAsset(url) {
    if (this.assetCache.has(url)) return this.assetCache.get(url).clone(true);
    const gltf = await this.gltfLoader.loadAsync(url);
    const root = gltf.scene;
    _box.setFromObject(root);
    const size = _box.getSize(_vA);
    const scale = 0.45 / (Math.max(size.x, size.y, size.z) || 1);
    root.scale.multiplyScalar(scale);
    root.position.sub(_box.getCenter(_vB).multiplyScalar(scale));
    const wrapper = new THREE.Group();
    wrapper.add(root);
    this.assetCache.set(url, wrapper);
    return wrapper.clone(true);
  }

  _buildImageCard(imgOrCanvas, caption = '') {
    const tex = new THREE.Texture(imgOrCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const aspect = (imgOrCanvas.width || 1) / Math.max(1, imgOrCanvas.height || 1);
    const h = 0.55, w = Math.min(0.95, h * aspect);
    const group = new THREE.Group();
    const card = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    const border = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.02), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 }));
    border.position.z = -0.015;
    group.add(border, card);
    return { group, gripType: 'sides', gripRadius: w * 0.5, dims: { L: w, H: h, W: 0.03 }, customBehavior: null };
  }

  async generateVisualImage(prompt, caption = '') {
    if (this.imageGeneratorUrl) {
      try {
        const res = await fetch(this.imageGeneratorUrl, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.dataUrl || data.url) {
            const img = await new Promise((resolve, reject) => {
              const el = new Image();
              el.crossOrigin = 'anonymous';
              el.onload = () => resolve(el);
              el.onerror = reject;
              el.src = data.dataUrl || data.url;
            });
            return { element: img, source: 'ai', caption: caption || prompt };
          }
        }
      } catch (e) { console.warn('Image generator unavailable, using canvas card:', e); }
    }
    const c = document.createElement('canvas');
    c.width = 640; c.height = 420;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 640, 420);
    g.addColorStop(0, '#0f2942'); g.addColorStop(1, '#1e3a5f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 640, 420);
    ctx.strokeStyle = '#7ce3c4'; ctx.lineWidth = 5; ctx.strokeRect(18, 18, 604, 384);
    ctx.fillStyle = '#7ce3c4'; ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('Visual Teaching Card (2D)', 42, 66);
    ctx.fillStyle = '#f8fafc'; ctx.font = '24px system-ui, sans-serif';
    const words = String(prompt || caption || 'Concept Illustration').split(/\s+/);
    let line = '', y = 136;
    for (const w of words) {
      if ((line + w).length > 36) { ctx.fillText(line.trim(), 42, y); line = w + ' '; y += 38; }
      else line += w + ' ';
    }
    if (line.trim()) ctx.fillText(line.trim(), 42, y);
    return { element: c, source: 'canvas_fallback', caption: caption || prompt };
  }

  async spawnObject(params = {}, handWorldPos = null) {
    const id = params.object_id || params.id || `${params.type || 'object'}_${this._seq++}`;
    if (this.objects.has(id)) this.removeObject(id, false);
    const pos = Array.isArray(params.position)
      ? new THREE.Vector3(params.position[0], params.position[1], params.position[2])
      : new THREE.Vector3(0.15, 1.18, -1.05);
    const type = String(params.type || 'box').toLowerCase();

    if (type === 'cloth') {
      const cloth = this.vfx.createCloth({ color: this._parseColor(params.appearance || params.color, 0x3b82f6), position: pos });
      const rec = {
        id, type: 'cloth', object: cloth.mesh, cloth, gripType: 'palm_wrap', gripRadius: 0.2,
        physicsEnabled: false, velocity: new THREE.Vector3(), angularVelocity: new THREE.Vector3(),
        mass: 0.2, restitution: 0.1, grabbedBy: null, dims: { L: 0.55, H: 0.68, W: 0.04 }, customBehavior: null
      };
      this.objects.set(id, rec);
      return rec;
    }

    let built = null;
    const catalogUrl = params.assetUrl || this.publicAssetCatalog[type];
    if (catalogUrl) {
      try {
        built = { group: await this._loadGlbAsset(catalogUrl), gripType: 'sides', gripRadius: 0.24, dims: { L: 0.4, H: 0.4, W: 0.4 }, customBehavior: null };
      } catch (e) { console.warn(`Asset load failed for ${type}:`, e); }
    }
    if (!built && (type === 'image_card' || type === 'illustration')) {
      const visual = await this.generateVisualImage(params.prompt || params.caption || 'Concept', params.caption);
      built = this._buildImageCard(visual.element, visual.caption);
    }
    if (!built) built = this._buildProceduralObject(type, params);

    const obj = built.group;
    obj.name = id;
    obj.userData.objectId = id;
    // Tag all descendants so raycasting finds the interactive object ID immediately
    obj.traverse(n => { n.userData.objectId = id; });
    obj.position.copy(pos);
    if (Array.isArray(params.scale)) obj.scale.set(params.scale[0] ?? 1, params.scale[1] ?? 1, params.scale[2] ?? 1);
    this.objectsGroup.add(obj);

    const rec = {
      id, type, object: obj, gripType: built.gripType, gripRadius: built.gripRadius,
      dims: built.dims, customBehavior: built.customBehavior,
      physicsEnabled: Boolean(params.physics),
      velocity: new THREE.Vector3(), angularVelocity: new THREE.Vector3(),
      mass: Number(params.mass ?? (type === 'heavy_ball' ? 5 : type === 'light_ball' ? 0.2 : 1)),
      restitution: Number(params.restitution ?? 0.42),
      grabbedBy: null, grabAnchor: null, spinRate: Number(params.spinRate ?? 0)
    };
    this.objects.set(id, rec);

    const anim = String(params.animation || 'smoke_reveal').toLowerCase();
    if (anim === 'smoke_reveal' || anim === 'smoke') {
      this.vfx.smokeReveal(obj, { handWorldPos, targetWorldPos: pos });
    } else if (anim === 'dissolve_in' || anim === 'dissolve') {
      this.vfx.dissolveIn(obj, { duration: 1.0 });
    }
    return rec;
  }

  getObject(id) { return this.objects.get(id) || null; }

  removeObject(id, useDissolve = true) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    this.vfx.highlightObject(rec.object, false);
    this.vfx.clearMeasurements(rec.object);
    if (rec.cloth) { rec.cloth.dispose(); this.objects.delete(id); return true; }
    const finalize = () => {
      rec.object.parent?.remove(rec.object);
      rec.object.traverse(n => {
        n.geometry?.dispose?.();
        if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => { m.map?.dispose?.(); m.dispose?.(); });
      });
    };
    this.objects.delete(id);
    if (useDissolve) this.vfx.dissolveOut(rec.object, { duration: 0.75, onComplete: finalize });
    else finalize();
    return true;
  }

  clearAllObjects() {
    for (const id of Array.from(this.objects.keys())) this.removeObject(id, false);
  }

  transformObject(id, params = {}) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    if (Array.isArray(params.position)) rec.object.position.set(params.position[0], params.position[1], params.position[2]);
    if (Array.isArray(params.rotation)) rec.object.rotation.set(params.rotation[0], params.rotation[1], params.rotation[2]);
    if (Array.isArray(params.scale)) rec.object.scale.set(params.scale[0], params.scale[1], params.scale[2]);
    if (params.waterFill !== undefined && rec.customBehavior?.kind === 'water_container') {
      rec.customBehavior.state.setWaterFill(params.waterFill);
    }
    if (params.dimensions && rec.customBehavior?.kind === 'water_container') {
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
    if (rec.cloth) { rec.grabbedBy = holderTag; rec.grabAnchor = anchorObject3D; return true; }
    rec.grabbedBy = holderTag; rec.grabAnchor = anchorObject3D; rec.physicsEnabled = false; rec.velocity.set(0, 0, 0);
    anchorObject3D.add(rec.object);
    rec.object.position.copy(offset); rec.object.rotation.set(0, 0, 0);
    return true;
  }

  releaseObject(id, velocity = null, enablePhysics = true) {
    const rec = this.objects.get(id);
    if (!rec) return false;
    if (rec.cloth) {
      rec.cloth.unpinAll();
      if (velocity) rec.cloth.applyImpulse(velocity);
      rec.grabbedBy = null; rec.grabAnchor = null; return true;
    }
    if (rec.object.parent && rec.object.parent !== this.objectsGroup) {
      rec.object.getWorldPosition(_vA); rec.object.getWorldQuaternion(_qA);
      this.objectsGroup.add(rec.object);
      rec.object.position.copy(_vA); rec.object.quaternion.copy(_qA);
    }
    rec.grabbedBy = null; rec.grabAnchor = null; rec.physicsEnabled = enablePhysics;
    if (velocity) rec.velocity.copy(velocity);
    if (velocity && velocity.lengthSq() > 0.6) this.vfx.createTrail(rec.object, { duration: 1.2 });
    return true;
  }

  /**
   * Direct Touch (Android phone) & Mouse (Desktop) grab, drag, throw, and tap interaction!
   */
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
      const hits = this._raycaster.intersectObjects(this.objectsGroup.children, true);
      if (!hits.length) return;
      const objId = hits[0].object?.userData?.objectId;
      const rec = this.objects.get(objId);
      if (!rec) return;

      pd.active = true;
      pd.pointerId = ev.pointerId;
      pd.objectId = objId;
      pd.downTime = performance.now();
      pd.movedDist = 0;
      rec.grabbedBy = 'student_touch';
      rec.physicsEnabled = false;
      rec.velocity.set(0, 0, 0);

      const camDir = new THREE.Vector3();
      camera.getWorldDirection(camDir);
      rec.object.getWorldPosition(_vA);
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
        rec.object.position.copy(nextPos);
        rec.object.rotation.y += delta.x * 1.4;
      }
    });

    const endDrag = ev => {
      if (!pd.active || ev.pointerId !== pd.pointerId) return;
      const rec = this.objects.get(pd.objectId);
      const id = pd.objectId;
      const wasTap = pd.movedDist < 0.04 && performance.now() - pd.downTime < 350;
      pd.active = false;
      pd.objectId = null;
      if (orbitControls) orbitControls.enabled = true;
      if (!rec) return;

      this.vfx.highlightObject(rec.object, false);
      if (wasTap) {
        rec.grabbedBy = null;
        this.vfx.burstParticles(rec.object.position, { count: 16, color: 0x7ce3c4, speed: 0.6 });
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
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x7ce3c4, transparent: true, opacity: 0.55 }));
      ctrl.add(line);
      this.scene.add(ctrl);

      const state = { index: i, ctrl, line, heldId: null, lastPos: new THREE.Vector3(), vel: new THREE.Vector3() };

      const tryGrab = () => {
        if (state.heldId) return;
        ctrl.getWorldPosition(_vA);
        let best = null, bestDist = 0.45;
        for (const rec of this.objects.values()) {
          rec.object.getWorldPosition(_vB);
          const d = _vA.distanceTo(_vB);
          if (d < bestDist + rec.gripRadius) { bestDist = d; best = rec; }
        }
        if (!best) {
          this._tempMatrix.identity().extractRotation(ctrl.matrixWorld);
          this._raycaster.ray.origin.copy(_vA);
          this._raycaster.ray.direction.set(0, 0, -1).applyMatrix4(this._tempMatrix);
          const hits = this._raycaster.intersectObjects(this.objectsGroup.children, true);
          if (hits.length && hits[0].distance < 4.5) {
            const id = hits[0].object?.userData?.objectId;
            if (id) best = this.objects.get(id);
          }
        }
        if (best) {
          state.heldId = best.id;
          this.attachToAnchor(best.id, ctrl, `student_${i}`, new THREE.Vector3(0, 0, -Math.min(0.22, best.gripRadius)));
          this.onObjectEvent?.('student_grab', { object_id: best.id, hand: i });
        }
      };

      const tryRelease = () => {
        if (!state.heldId) return;
        const id = state.heldId;
        state.heldId = null;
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
      rec.object.getWorldPosition(_vA);
      items.push({
        id: rec.id, type: rec.type,
        position: [Number(_vA.x.toFixed(2)), Number(_vA.y.toFixed(2)), Number(_vA.z.toFixed(2))],
        dimensions: rec.dims,
        waterFill: rec.customBehavior?.kind === 'water_container' ? Number(rec.customBehavior.state.targetFill.toFixed(2)) : undefined,
        grabbedBy: rec.grabbedBy, physicsEnabled: rec.physicsEnabled
      });
    }
    return items;
  }

  update(dt, elapsed) {
    const safeDt = Math.min(dt, 0.04);
    for (const st of this._vrControllers) {
      st.ctrl.getWorldPosition(_vA);
      if (safeDt > 1e-4) {
        st.vel.subVectors(_vA, st.lastPos).divideScalar(safeDt).clampLength(0, 9);
      }
      st.lastPos.copy(_vA);
    }
    if (this.paused) return;

    for (const rec of this.objects.values()) {
      if (rec.cloth && rec.grabAnchor) {
        rec.grabAnchor.getWorldPosition(_vA);
        rec.cloth.setPinPosition(0, _vA.clone().add(new THREE.Vector3(-0.14, 0, 0)));
        rec.cloth.setPinPosition(1, _vA.clone().add(new THREE.Vector3(0.14, 0, 0)));
      }
      if (rec.customBehavior?.update) rec.customBehavior.update(safeDt, elapsed);
      if (rec.spinRate) rec.object.rotation.y += rec.spinRate * safeDt;
      if (!rec.physicsEnabled || rec.grabbedBy) continue;

      rec.velocity.y -= 9.81 * safeDt;
      rec.velocity.multiplyScalar(1 - 0.08 * safeDt);
      rec.object.position.addScaledVector(rec.velocity, safeDt);

      const halfH = Math.max(0.08, (rec.dims?.H ?? 0.3) * 0.5 * rec.object.scale.y);
      const p = rec.object.position;
      if (p.y - halfH < 0) {
        p.y = halfH;
        rec.velocity.y = Math.abs(rec.velocity.y) > 0.45 ? -rec.velocity.y * rec.restitution : 0;
        rec.velocity.x *= 0.86; rec.velocity.z *= 0.86;
      }
      if (this.classroomVisible) {
        for (const col of this.colliders) {
          if (p.x > col.minX && p.x < col.maxX && p.z > col.minZ && p.z < col.maxZ) {
            if (p.y - halfH < col.topY && p.y > col.topY - 0.15 && rec.velocity.y <= 0) {
              p.y = col.topY + halfH;
              rec.velocity.y = Math.abs(rec.velocity.y) > 0.4 ? -rec.velocity.y * rec.restitution : 0;
              rec.velocity.x *= 0.84; rec.velocity.z *= 0.84;
            }
          }
        }
      }
      if (p.x < -3.8) { p.x = -3.8; rec.velocity.x = Math.abs(rec.velocity.x) * 0.6; }
      if (p.x > 3.8) { p.x = 3.8; rec.velocity.x = -Math.abs(rec.velocity.x) * 0.6; }
      if (p.z < -3.8) { p.z = -3.8; rec.velocity.z = Math.abs(rec.velocity.z) * 0.6; }
      if (p.z > 3.8) { p.z = 3.8; rec.velocity.z = -Math.abs(rec.velocity.z) * 0.6; }
    }
  }

  dispose() {
    this.clearAllObjects();
    this.smartboard?.dispose();
    this.scene.remove(this.smartboard?.group);
    this.classroomGroup.traverse(n => {
      n.geometry?.dispose?.();
      if (n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => { m.map?.dispose?.(); m.dispose?.(); });
    });
    this.scene.remove(this.classroomGroup);
    this.scene.remove(this.objectsGroup);
  }
}