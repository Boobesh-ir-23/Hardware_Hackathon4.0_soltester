// The two pictures: the board from above, and the machine in 3D. Both follow the real position.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { PX } from './board.js';

// The board nest, as cut from the CAD (OnHand/make.py)
export const NEST = { width: 100.4, height: 100.6, strips: [3, 4, 5, 10, 20, 40], frontStrip: 28, sideStrip: 99 };

// Which strips fill a gap best without overfilling it
export function strips(gap) {
  let best = [], sum = 0;
  for (let m = 0; m < 1 << NEST.strips.length; m++) { const s = NEST.strips.filter((_, i) => m >> i & 1), t = s.reduce((a, b) => a + b, 0); if (t <= gap + 0.01 && (t > sum || t === sum && s.length < best.length)) { sum = t; best = s; } }
  return { use: best.reverse(), left: gap - sum };
}

export class BoardView {
  board = null; mode = 'board'; probe = null; marks = new Map(); current = null; targets = []; faults = []; selected = -1; onHover = null;
  #netImage = new Map();

  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d');
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('pointermove', e => this.onHover?.(this.#pad(e)));
    canvas.addEventListener('pointerleave', () => this.onHover?.(null));
  }
  set(board) { this.board = board; this.#netImage.clear(); this.marks.clear(); this.faults = []; this.targets = []; this.selected = -1; this.current = null; this.draw(); }

  #frame() {
    const b = this.board, W = this.c.clientWidth, H = this.c.clientHeight, nest = this.mode === 'place';
    const w = nest ? NEST.width + 16 : b.width, h = nest ? NEST.height + 22 : b.height, s = Math.min((W - 40) / w, (H - 40) / h);
    const ox = (W - w * s) / 2, oy = (H - h * s) / 2;
    return nest ? { s, ox: ox + (8 + NEST.width - b.width) * s, oy: oy + 11 * s, nx: ox + 8 * s, ny: oy + 11 * s } : { s, ox, oy };
  }
  #pad(e) {
    if (!this.board) return null;
    const r = this.c.getBoundingClientRect(), f = this.#frame(), u = (e.clientX - r.left - f.ox) / f.s, v = (e.clientY - r.top - f.oy) / f.s;
    return this.board.pads.find(p => u >= p.box[0] && v >= p.box[1] && u <= p.box[0] + p.box[2] && v <= p.box[1] + p.box[3]) || null;
  }
  // The copper of one net, as an overlay
  #net(id, color) {
    const key = id + color; if (this.#netImage.has(key)) return this.#netImage.get(key);
    const b = this.board, cv = new OffscreenCanvas(b.w, b.h), x = cv.getContext('2d'), img = x.createImageData(b.w, b.h), rgb = parseInt(color.slice(1), 16);
    for (const l of b.copper) for (let i = 0; i < l.label.length; i++) if (l.label[i] === id) { const a = l.side === b.side ? 235 : 140; if (img.data[i * 4 + 3] < a) { img.data[i * 4] = rgb >> 16; img.data[i * 4 + 1] = rgb >> 8 & 255; img.data[i * 4 + 2] = rgb & 255; img.data[i * 4 + 3] = a; } }
    x.putImageData(img, 0, 0); this.#netImage.set(key, cv); return cv;
  }

  draw() {
    const dpr = devicePixelRatio || 1, W = this.c.clientWidth, H = this.c.clientHeight, c = this.x;
    if (!W || !H) return;
    if (this.c.width !== Math.round(W * dpr) || this.c.height !== Math.round(H * dpr)) { this.c.width = Math.round(W * dpr); this.c.height = Math.round(H * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const b = this.board; if (!b) return;
    const f = this.#frame(), X = u => f.ox + u * f.s, Y = v => f.oy + v * f.s;
    if (this.mode === 'place') this.#nest(f);
    c.imageSmoothingQuality = 'high';
    const image = i => c.drawImage(i, f.ox - f.s / PX, f.oy - f.s / PX, b.w * f.s / PX, b.h * f.s / PX);
    image(b.image);
    if (this.mode === 'place') return;

    const fault = this.faults[this.selected];
    if (fault) { image(this.#net((fault.net || fault.nets[0]).id, '#ff6a4d')); if (fault.nets) image(this.#net(fault.nets[1].id, '#ffc23d')); }
    const ring = (p, r, color, width) => { c.beginPath(); c.arc(X(p.u), Y(p.v), r, 0, 7); c.strokeStyle = color; c.lineWidth = width; c.stroke(); };
    const dot = Math.max(2.2, Math.min(5, 0.35 * f.s));
    for (const p of b.pads) {
      const m = this.marks.get(p.id); if (!m) continue;
      c.beginPath(); c.arc(X(p.u), Y(p.v), dot, 0, 7); c.fillStyle = m === 'ok' ? '#ffffff' : '#b92a1c'; c.fill(); c.strokeStyle = '#16211c'; c.lineWidth = 1; c.stroke();
    }
    for (const p of this.targets) { ring(p, 15, '#16211c', 5); ring(p, 15, '#ffd54a', 3); }
    this.faults.forEach((q, i) => {
      if (!q.at) return; const on = i === this.selected, r = on ? 19 : 13;
      ring(q.at, r, '#fff', on ? 7 : 5); ring(q.at, r, '#b92a1c', on ? 4 : 3);
      const n = String(i + 1), a = X(q.at.u) + r + 4, t = Y(q.at.v) - r - 2; c.font = '600 14px "Segoe UI", sans-serif'; const w = c.measureText(n).width + 10;
      c.fillStyle = '#b92a1c'; c.fillRect(a, t, w, 20); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(n, a + w / 2, t + 10.5);
    });
    if (this.current) { ring(this.current, 13, '#16211c', 5); ring(this.current, 13, '#ffd54a', 3); }
    if (this.probe) {                                        // live position of the tip
      const x = X(this.probe.u), y = Y(this.probe.v), down = this.probe.z > 1;
      for (const [color, w] of [['#16211c', 4], [down ? '#ffd54a' : '#ffffff', 2]]) { c.strokeStyle = color; c.lineWidth = w; c.beginPath(); c.moveTo(x - 24, y); c.lineTo(x - 6, y); c.moveTo(x + 6, y); c.lineTo(x + 24, y); c.moveTo(x, y - 24); c.lineTo(x, y - 6); c.moveTo(x, y + 6); c.lineTo(x, y + 24); c.stroke(); }
      if (down) { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fillStyle = '#ffd54a'; c.fill(); c.lineWidth = 1; c.strokeStyle = '#16211c'; c.stroke(); }
    }
  }

  // How to place this board: nest, fixed edges and the strips that fill the gaps
  #nest(f) {
    const c = this.x, b = this.board, { s, nx, ny } = f, W = NEST.width * s, H = NEST.height * s, t = 3 * s;
    c.fillStyle = '#fff'; c.fillRect(nx - t, ny - t, W + 2 * t, H + 2 * t);
    c.fillStyle = '#52849a'; c.fillRect(nx - t, ny - t, W + 2 * t, t); c.fillRect(nx - t, ny + H, W + 2 * t, t); c.fillRect(nx - t, ny, t, H); c.fillRect(nx + W, ny, t, H);
    c.fillStyle = '#c9d0cc'; c.fillRect(nx, ny, W, H);
    c.font = '600 13px "Segoe UI", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const side = strips(NEST.width - b.width), front = strips(NEST.height - b.height);
    const strip = (x, y, w, h, n, tall) => { c.fillStyle = '#f08a3c'; c.fillRect(x, y, w, h); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.strokeRect(x, y, w, h); c.fillStyle = '#16211c'; if ((tall ? w : h) > 15) c.fillText(n, x + w / 2, y + h / 2); };
    let x = nx + (NEST.width - b.width) * s; for (const n of side.use) { x -= n * s; strip(x, ny + s, n * s, NEST.sideStrip * s, n, true); }
    const fw = Math.min(NEST.frontStrip, b.width), fx = nx + (NEST.width - b.width / 2 - fw / 2) * s;
    let y = ny + b.height * s; for (const n of front.use) { strip(fx, y, fw * s, n * s, n, false); y += n * s; }
    c.fillStyle = '#16211c'; c.fillText('Back of the machine', nx + W / 2, ny - t - 13); c.fillText('Front, facing you', nx + W / 2, ny + H + t + 14);
  }
}

export class MachineView {
  #board = null; #parts = {}; #dirty = true; #plate = null;
  constructor(canvas) {
    this.c = canvas;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); this.r.setPixelRatio(Math.min(2, devicePixelRatio));
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(30, 1, 1, 3000); this.cam.position.set(-215, 330, 400);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8d9a94, 2.4)); const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(-200, 400, 250); this.scene.add(sun);
    this.o = new OrbitControls(this.cam, canvas); this.o.target.set(0, 28, 0); this.o.minDistance = 150; this.o.maxDistance = 1100; this.o.addEventListener('change', () => this.#dirty = true); this.o.update();
    new ResizeObserver(() => this.#size()).observe(canvas);
    const loop = () => { requestAnimationFrame(loop); if (this.#dirty) { this.#dirty = false; this.r.render(this.scene, this.cam); } }; loop();
    this.ready = new GLTFLoader().loadAsync('models/machine.glb').then(g => {
      const root = g.scene; root.scale.setScalar(1000);      // the file is in metres, this view is in mm
      root.traverse(o => {
        const n = o.userData.name || o.name, m = /^(Chassis|Platen|Shuttle|Crank|Ram|XDrive|YDrive|SizeStrips):?1$/.exec(n);
        if (m && !this.#parts[m[1]]) this.#parts[m[1]] = o;
        if (/^(Board[ _]100|Test[ _]pad)/.test(n)) o.visible = false;
        if (o.isMesh) o.material.side = THREE.DoubleSide;
      });
      this.#parts.SizeStrips.visible = false;
      this.scene.add(root); this.#pivot('Crank', [-10, 0, 44]); this.#pivot('XDrive', [0, 70, 0]); this.#pivot('YDrive', [9, -9, 0]);
      if (this.#board) this.set(this.#board); this.pose(this.last || { x: 50, y: 50, z: 0 });
    });
  }
  // Parts keep their CAD coordinates: mm, z up. This lets a part turn about a CAD point.
  #pivot(name, [x, y, z]) { const p = this.#parts[name], g = new THREE.Group(), c = new THREE.Vector3(x, y, z); p.parent.add(g); g.add(p); p.position.sub(c); g.userData.base = c; g.position.copy(c); this.#parts[name] = g; }
  #size() { const w = this.c.clientWidth, h = this.c.clientHeight; if (!w || !h) return; this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.fov = 2 * Math.atan(Math.max(0.25, 0.3 / this.cam.aspect)) * 180 / Math.PI; this.cam.updateProjectionMatrix(); this.#dirty = true; }

  // Shows the uploaded board and its strips on the bed
  set(board) {
    this.#board = board; const bed = this.#parts.Platen; if (!bed) return;
    if (this.#plate) { bed.remove(this.#plate); this.#plate.traverse(o => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose(); } }); this.#plate = null; }
    if (board && board.width <= NEST.width && board.height <= NEST.height) {
      const g = this.#plate = new THREE.Group();
      const box = (x0, y0, z0, w, d, h, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat); m.position.set(x0 + w / 2, y0 + d / 2, z0 + h / 2); g.add(m); };
      const right = NEST.width / 2, back = 41.2;             // inside faces of the nest in CAD
      const flat = document.createElement('canvas'); flat.width = board.w; flat.height = board.h; flat.getContext('2d').drawImage(board.image, 0, 0);
      const map = new THREE.CanvasTexture(flat); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
      const edge = new THREE.MeshLambertMaterial({ color: 0xb9a86a }), face = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.5 }), under = new THREE.MeshLambertMaterial({ color: 0x0f5a3c });
      box(right - board.width, back - board.height, 15.4, board.width, board.height, 1.6, [edge, edge, edge, edge, face, under]);
      const orange = new THREE.MeshLambertMaterial({ color: 0xf08a3c });
      let x = right - board.width; for (const n of strips(NEST.width - board.width).use) { x -= n; box(x + 0.1, back - 100, 15.4, n - 0.2, NEST.sideStrip, 3, orange); }
      const fw = Math.min(NEST.frontStrip, board.width); let y = back - board.height; for (const n of strips(NEST.height - board.height).use) { y -= n; box(right - board.width / 2 - fw / 2, y + 0.1, 15.4, fw, n - 0.2, 3, orange); }
      bed.add(g);
    }
    this.#dirty = true;
  }
  // Machine x, y, z in mm, exactly as reported by the ESP32
  pose(s) {
    this.last = s; const p = this.#parts; if (!p.Platen) return;
    const X = 50 - s.x, Y = s.y - 50;
    p.Shuttle.position.x = X; p.Ram.position.set(X, 0, -s.z); p.Platen.position.y = Y;
    p.Crank.position.x = p.Crank.userData.base.x + X; p.Crank.rotation.y = Math.asin(Math.min(1, s.z / 11.3));
    p.XDrive.rotation.z = X / 9; p.YDrive.rotation.z = -Y / 9;
    this.#dirty = true;
  }
}
