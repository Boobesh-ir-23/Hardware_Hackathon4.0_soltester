// Turns Gerber layers into nets and touchable pads by tracing the copper itself.
// Positions: u = mm from the left edge, v = mm from the back edge, as you look at the side facing up.
import { classify, parseGerber, parseExcellon, drillFromGerber, paint } from './gerber.js';

export const PX = 25;                                        // pixels per mm used for tracing (0.04 mm)
const breathe = () => new Promise(r => setTimeout(r));       // lets the page redraw between heavy steps

// Labels connected pixels. 0 = empty.
export function connected(on, w, h) {
  const label = new Int32Array(w * h), parent = [0];
  const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!on[i]) continue;
    const l = x ? label[i - 1] : 0, u = y ? label[i - w] : 0;
    if (l && u) { const a = find(l), b = find(u); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); label[i] = Math.min(a, b); }
    else if (l || u) label[i] = l || u;
    else { label[i] = parent.length; parent.push(parent.length); }
  }
  const map = new Int32Array(parent.length); let count = 0;
  for (let i = 1; i < parent.length; i++) { const r = find(i); if (!map[r]) map[r] = ++count; map[i] = map[r]; }
  for (let i = 0; i < label.length; i++) if (label[i]) label[i] = map[label[i]];
  return { label, count };
}

// Distance in pixels from each "on" pixel to the nearest "off" pixel
function depth(on, w, h) {
  const d = new Float32Array(w * h), D = 1.4142;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!on[i]) continue;
    d[i] = !x || !y || x === w - 1 || y === h - 1 ? 1 : Math.min(d[i - 1] + 1, d[i - w] + 1, d[i - w - 1] + D, d[i - w + 1] + D);
  }
  for (let y = h - 2; y > 0; y--) for (let x = w - 2, i = y * w + x; x > 0; x--, i--) if (d[i]) d[i] = Math.min(d[i], d[i + 1] + 1, d[i + w] + 1, d[i + w + 1] + D, d[i + w - 1] + D);
  return d;
}

export async function readFiles(files, unzip) {
  const list = [], dec = new TextDecoder('latin1');
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) { for (const [n, b] of Object.entries(unzip(bytes))) if (b.length && !n.includes('__MACOSX')) list.push({ name: n, text: dec.decode(b) }); }
    else list.push({ name: f.name, text: dec.decode(bytes) });
  }
  return list;
}

export async function buildBoard(files, side = 'top') {
  const layers = [], drills = [], used = [];
  for (const f of files) {
    const c = classify(f.name, f.text);
    if (!c || c.kind === 'other') continue;
    try {
      if (c.kind === 'drill') drills.push(...(c.excellon ? parseExcellon(f.text) : drillFromGerber(parseGerber(f.text))).map(q => ({ ...q, plated: q.plated ?? c.plated })));
      else layers.push({ ...c, ops: parseGerber(f.text) });
    } catch (e) { throw Error(`${f.name.split(/[\\/]/).pop()} could not be read: ${e.message}`); }
    used.push({ ...c, name: f.name.split(/[\\/]/).pop() });
  }
  const copper = layers.filter(l => l.kind === 'copper').sort((a, b) => a.index - b.index);
  if (!copper.length) throw Error('No copper layer was found. Choose the Gerber zip you would send to a PCB maker.');
  const top = copper.find(l => l.side === side);
  if (!top) throw Error(`There is no ${side} copper layer in these files.`);
  const outline = layers.find(l => l.kind === 'outline' && l.ops.length), mask = layers.find(l => l.kind === 'mask' && l.side === side);
  const warnings = [];
  if (!outline) warnings.push('There is no board outline file, so the size is taken from the copper. Check it against the real board.');
  if (!mask) warnings.push('There is no solder mask file, so every copper pad is treated as bare.');
  if (!drills.length && copper.length > 1) warnings.push('There is no drill file, so connections between layers cannot be followed.');

  let b = [1e9, 1e9, -1e9, -1e9];
  const grow = (p, r) => { b = [Math.min(b[0], p[0] - r), Math.min(b[1], p[1] - r), Math.max(b[2], p[0] + r), Math.max(b[3], p[1] + r)]; };
  for (const l of outline ? [outline] : copper) for (const o of l.ops) { o.path?.forEach(p => grow(p, outline ? 0 : 0.2)); o.polys?.flat().forEach(p => grow(p, 0)); if (o.at) grow(o.at, outline ? 0 : 0.5); }
  const width = b[2] - b[0], height = b[3] - b[1];
  if (!(width > 1 && height > 1)) throw Error('The board size could not be read from these files.');
  if (width > 200 || height > 200) throw Error(`This board is ${width.toFixed(0)} × ${height.toFixed(0)} mm, which is far larger than the machine.`);

  const flip = side === 'bottom', uv = p => [flip ? b[2] - p[0] : p[0] - b[0], b[3] - p[1]];
  const w = Math.ceil(width * PX) + 3, h = Math.ceil(height * PX) + 3;
  const map = (x, y) => { const q = uv([x, y]); return [q[0] * PX + 1, q[1] * PX + 1]; }; map.scale = PX;
  const index = (u, v) => { const x = Math.round(u * PX + 0.5), y = Math.round(v * PX + 0.5); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  const raster = ops => {
    ctx.clearRect(0, 0, w, h); paint(ctx, ops, map);
    const d = ctx.getImageData(0, 0, w, h).data, on = new Uint8Array(w * h);
    for (let i = 0; i < on.length; i++) on[i] = d[i * 4 + 3] > 127 ? 1 : 0;
    return on;
  };

  let total = 0;
  for (const l of copper) { await breathe(); l.on = raster(l.ops); const c = connected(l.on, w, h); l.label = c.label; l.base = total; total += c.count; }

  // Plated holes join the layers
  const parent = Int32Array.from({ length: total + 1 }, (_, i) => i);
  const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  const holes = drills.map(d => { const a = uv(d.at), z = uv(d.to); return { u: a[0], v: a[1], u2: z[0], v2: z[1], d: d.d, plated: d.plated }; });
  for (const q of holes) {
    if (!q.plated) continue;
    let first = 0;
    for (const l of copper) {
      let id = 0;
      for (const r of [0, q.d / 2 + 0.06, q.d / 2 + 0.15]) for (let k = 0; k < (r ? 12 : 1) && !id; k++) { const i = index(q.u + r * Math.cos(k * Math.PI / 6), q.v + r * Math.sin(k * Math.PI / 6)); if (i >= 0) id = l.label[i]; }
      if (!id) continue;
      if (!first) first = id + l.base; else parent[find(id + l.base)] = find(first);
    }
  }
  const netOf = new Int32Array(total + 1); let netCount = 0;
  for (let i = 1; i <= total; i++) { const r = find(i); if (!netOf[r]) netOf[r] = ++netCount; netOf[i] = netOf[r]; }
  // near = copper area (mm2) facing the ground plate, far = all other copper area
  const nets = Array.from({ length: netCount + 1 }, (_, id) => ({ id, name: '', pads: [], near: 0, far: 0 }));
  for (const l of copper) {
    l.down = l.side === (flip ? 'top' : 'bottom');
    const n = new Float64Array(netCount + 1);
    for (let i = 0; i < l.label.length; i++) if (l.label[i]) { const q = netOf[l.base + l.label[i]]; l.label[i] = q; n[q]++; }
    for (let q = 1; q <= netCount; q++) nets[q][l.down ? 'near' : 'far'] += n[q] / PX / PX;
  }

  // Touchable pads: copper that is bare on the upper side
  await breathe();
  const bare = raster(mask ? mask.ops : top.ops.filter(o => o.type === 'flash'));
  for (let i = 0; i < bare.length; i++) bare[i] &= top.on[i];
  const pieces = connected(bare, w, h), solid = bare.slice();
  for (const q of holes) {
    const r = q.d / 2 * PX, n = Math.max(1, Math.ceil(Math.hypot(q.u2 - q.u, q.v2 - q.v) * PX / Math.max(1, r / 2)));
    for (let k = 0; k <= n; k++) {
      const cx = (q.u + (q.u2 - q.u) * k / n) * PX + 0.5, cy = (q.v + (q.v2 - q.v) * k / n) * PX + 0.5;
      for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(h - 1, cy + r); y++) for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(w - 1, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) solid[y * w + x] = 0;
    }
  }
  const room = depth(solid, w, h), whole = depth(bare, w, h);
  const info = Array.from({ length: pieces.count + 1 }, () => ({ best: -1e9, at: -1, n: 0, sx: 0, sy: 0, x0: 1e9, y0: 1e9, x1: 0, y1: 0 }));
  for (let i = 0; i < bare.length; i++) { const k = pieces.label[i]; if (!k) continue; const p = info[k], x = i % w, y = (i / w) | 0; p.n++; p.sx += x; p.sy += y; p.x0 = Math.min(p.x0, x); p.x1 = Math.max(p.x1, x); p.y0 = Math.min(p.y0, y); p.y1 = Math.max(p.y1, y); }
  for (let i = 0; i < bare.length; i++) {
    const k = pieces.label[i]; if (!k || !solid[i]) continue;
    const p = info[k], s = room[i] - 0.002 * Math.hypot(i % w - p.sx / p.n, ((i / w) | 0) - p.sy / p.n);  // deepest point, nearest the middle
    if (s > p.best) { p.best = s; p.at = i; }
  }
  // The steel tip is wider than most component holes, so it rests on the rim: aim at the middle of the hole
  const pads = [], byPiece = new Map();
  info.forEach((p, k) => {
    if (!k || p.at < 0 || p.n < 0.03 * PX * PX) return;
    const pad = { u: (p.at % w - 0.5) / PX, v: (((p.at / w) | 0) - 0.5) / PX, room: room[p.at] / PX, net: top.label[p.at], name: '', box: [(p.x0 - 1) / PX, (p.y0 - 1) / PX, (p.x1 - p.x0 + 1) / PX, (p.y1 - p.y0 + 1) / PX] };
    if (pad.net) { pads.push(pad); byPiece.set(k, pad); }
  });
  for (const q of holes) {
    if (!q.plated || q.d > 1.6 || q.u !== q.u2 || q.v !== q.v2) continue;
    const i = index(q.u, q.v), p = i >= 0 && byPiece.get(pieces.label[i]);
    if (p && whole[i] / PX > p.room) { p.u = q.u; p.v = q.v; p.room = whole[i] / PX; }
  }

  // Names, when the Gerber files carry them
  for (const l of copper) for (const o of l.ops) {
    if (!o.net && !o.pad) continue;
    const at = o.at || o.path?.[0] || o.polys?.[0][0], i = at ? index(...uv(at)) : -1;
    if (i < 0) continue;
    if (o.net && !/^(N\/C|unconnected)/i.test(o.net) && l.label[i]) nets[l.label[i]].name ||= o.net;
    if (l === top && o.pad && o.at) { const p = byPiece.get(pieces.label[i]); if (p) p.name ||= `${o.pad.ref} pin ${o.pad.pin}`; }
  }
  pads.sort((p, q) => p.v - q.v || p.u - q.u).forEach((p, i) => { p.id = i; p.name ||= `Pad ${i + 1}`; nets[p.net].pads.push(p); });
  if (!pads.length) throw Error('No bare pads were found on this side of the board.');
  const tiny = pads.filter(p => p.room < 0.3).length;         // less margin than the machine's likely aiming error
  if (tiny) warnings.push(`${tiny} ${tiny === 1 ? 'pad is' : 'pads are'} narrower than 0.6 mm. The probe may miss ${tiny === 1 ? 'it' : 'them'} or touch the pad next to ${tiny === 1 ? 'it' : 'them'}.`);
  let k = 0;
  for (const n of nets) if (n.pads.length) n.name ||= `Net ${++k}`;

  // Fingerprint of the design, used to find a saved good board again
  let hash = 2166136261;
  for (const p of pads) for (const c of `${p.u.toFixed(1)},${p.v.toFixed(1)},${p.net};`) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  const board = { width, height, side, w, h, copper, holes, nets, pads, warnings, used, index, key: `${side}-${hash.toString(16)}` };
  board.image = picture(board, layers, top, mask, outline, map);
  return board;
}

// A picture of the bare board, as it lies on the machine
function picture(board, layers, top, mask, outline, map) {
  const { w, h, side } = board, cv = new OffscreenCanvas(w, h), c = cv.getContext('2d');
  const layer = (ops, color) => { const t = new OffscreenCanvas(w, h); paint(t.getContext('2d'), ops, map, color); return t; };
  c.fillStyle = '#0f5a3c'; c.fillRect(0, 0, w, h);
  c.drawImage(layer(top.ops, '#237a54'), 0, 0);
  const bare = layer(top.ops, '#d8b862'), x = bare.getContext('2d');
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(layer(mask ? mask.ops : top.ops.filter(o => o.type === 'flash'), '#000'), 0, 0);
  c.drawImage(bare, 0, 0);
  const silk = layers.find(l => l.kind === 'silk' && l.side === side);
  if (silk) c.drawImage(layer(silk.ops, '#eef2ee'), 0, 0);
  c.globalCompositeOperation = 'destination-out'; c.lineCap = 'round';
  for (const q of board.holes) { c.lineWidth = q.d * PX; c.beginPath(); c.moveTo(q.u * PX + 1, q.v * PX + 1); c.lineTo(q.u2 * PX + 1.01, q.v2 * PX + 1); c.stroke(); }
  if (outline) {                                             // cut the picture to the board shape
    const shape = new OffscreenCanvas(w, h), s = shape.getContext('2d');
    s.lineWidth = 2;
    for (const o of outline.ops) if (o.path) { s.beginPath(); o.path.forEach((p, i) => { const q = map(...p); i ? s.lineTo(...q) : s.moveTo(...q); }); s.stroke(); }
    const img = s.getImageData(0, 0, w, h), a = img.data, out = new Uint8Array(w * h), st = [];
    const go = i => { if (!out[i] && a[i * 4 + 3] < 60) { out[i] = 1; st.push(i); } };
    for (let i = 0; i < w; i++) { go(i); go((h - 1) * w + i); }
    for (let i = 0; i < h; i++) { go(i * w); go(i * w + w - 1); }
    while (st.length) { const i = st.pop(), q = i % w; if (q) go(i - 1); if (q < w - 1) go(i + 1); if (i >= w) go(i - w); if (i < (h - 1) * w) go(i + w); }
    let n = 0;
    for (let i = 0; i < out.length; i++) { a[i * 4 + 3] = out[i] ? 0 : 255; n += !out[i]; }
    if (n > 0.2 * w * h) { s.putImageData(img, 0, 0); c.globalCompositeOperation = 'destination-in'; c.drawImage(shape, 0, 0); }
  }
  return cv;
}
