// Decides good or bad from the measured readings. No fixed sensor numbers are used:
// the noise is measured on this board, and the expected readings come from the design or a saved good board.
import { PX } from './board.js';

const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : 0; };

// ---------- scan route: nearest pad first, then untangle ----------
export function route(points, start) {
  const left = points.slice(), out = []; let at = start;
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));   // both motors run together
  while (left.length) {
    let k = 0; for (let i = 1; i < left.length; i++) if (dist(at, left[i]) < dist(at, left[k])) k = i;
    at = left.splice(k, 1)[0]; out.push(at);
  }
  for (let pass = 0, better = true; better && pass < 20; pass++) {
    better = false;
    for (let i = 0; i < out.length - 1; i++) for (let j = i + 1; j < out.length; j++) {
      const a = i ? out[i - 1] : start, d = out[j + 1], now = dist(a, out[i]) + (d ? dist(out[j], d) : 0), alt = dist(a, out[j]) + (d ? dist(out[i], d) : 0);
      if (alt < now - 1e-6) { out.splice(i, j - i + 1, ...out.slice(i, j + 1).reverse()); better = true; }
    }
  }
  return out;
}

// ---------- machine position of a board point ----------
// Default: board pushed into the back right corner of the nest. In the CAD that corner is 0.2 mm outside machine 0,0.
export const CORNER = -0.2;
export const cornerFit = board => ({ a: -1, b: 0, tx: board.width + CORNER, ty: CORNER, err: 0 });
// Two measured pads give position and rotation.  x = a*u + b*v + tx,  y = b*u - a*v + ty
export function twoPointFit(p, q, mp, mq) {
  const du = q.u - p.u, dv = q.v - p.v, dx = mq.x - mp.x, dy = mq.y - mp.y, n = Math.hypot(du, dv), m = Math.hypot(dx, dy);
  let a = (dx * du - dy * dv) / (n * m), b = (dx * dv + dy * du) / (n * m);
  const l = Math.hypot(a, b) || 1; a /= l; b /= l;
  const cu = (p.u + q.u) / 2, cv = (p.v + q.v) / 2, cx = (mp.x + mq.x) / 2, cy = (mp.y + mq.y) / 2;
  return { a, b, tx: cx - a * cu - b * cv, ty: cy - b * cu + a * cv, err: Math.abs(m - n), angle: Math.atan2(b, -a) * 180 / Math.PI };
}
export const toMachine = (f, p) => ({ x: f.a * p.u + f.b * p.v + f.tx, y: f.b * p.u - f.a * p.v + f.ty });
export const toBoard = (f, m) => ({ u: f.a * (m.x - f.tx) + f.b * (m.y - f.ty), v: f.b * (m.x - f.tx) - f.a * (m.y - f.ty) });

// ---------- which nets run close together, and where ----------
// Grows every net outwards at once. Where two nets meet is the closest point between them.
export function neighbours(board, reach = 1.5) {
  const found = new Map(), { w, h } = board, K = 2, cw = Math.ceil(w / K), ch = Math.ceil(h / K), limit = Math.ceil(reach * PX / K / 2) + 1;
  for (const l of board.copper) {
    const net = new Int32Array(cw * ch), dist = new Int16Array(cw * ch); let front = [];
    const meet = (a, b, i, d) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`, gap = d * K / PX, old = found.get(key);
      if (!old || gap < old.gap) found.set(key, { a: Math.min(a, b), b: Math.max(a, b), gap, layer: l.side, u: ((i % cw) * K + 0.5) / PX, v: (((i / cw) | 0) * K + 0.5) / PX });
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = l.label[y * w + x]; if (!n) continue;
      const i = ((y / K) | 0) * cw + ((x / K) | 0);
      if (net[i] && net[i] !== n) meet(net[i], n, i, 0); net[i] = n;
    }
    for (let i = 0; i < net.length; i++) if (net[i]) front.push(i);
    for (let d = 1; front.length && d <= limit; d++) {
      const next = [];
      for (const i of front) {
        const x = i % cw;
        for (const j of [x ? i - 1 : -1, x < cw - 1 ? i + 1 : -1, i - cw, i + cw]) {
          if (j < 0 || j >= net.length) continue;
          if (!net[j]) { net[j] = net[i]; dist[j] = d; next.push(j); } else if (net[j] !== net[i]) meet(net[i], net[j], i, dist[i] + dist[j]);
        }
      }
      front = next;
    }
  }
  return [...found.values()].filter(p => p.gap <= reach);
}

// ---------- expected reading of each net, learned from this scan ----------
// reading = k * (near + w * far)^p  fitted to all nets at once, with outliers ignored.
export function learn(nets) {
  if (nets.length < 8) return null;
  const y = nets.map(n => Math.log(n.value));
  let best = null;
  for (let w = 0.05; w <= 1.01; w += 0.05) {
    const x = nets.map(n => Math.log(n.near + w * n.far + 0.01));
    const slopes = [];
    for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) if (Math.abs(x[i] - x[j]) > 0.15) slopes.push((y[j] - y[i]) / (x[j] - x[i]));
    if (slopes.length < 6) continue;
    const p = median(slopes); if (!(p > 0.05 && p < 2)) continue;
    const c = median(y.map((v, i) => v - p * x[i])), spread = 1.4826 * median(y.map((v, i) => Math.abs(v - c - p * x[i])));
    if (!best || spread < best.spread) best = { w, p, c, spread };
  }
  if (!best || best.spread > 0.35) return null;              // readings do not follow the design closely enough to trust
  return { ...best, predict: n => Math.exp(best.c) * (n.near + best.w * n.far + 0.01) ** best.p };
}

// ---------- where along the copper is the break? ----------
// Finds the copper route between two pads, then the point that leaves the measured share of copper on pad A's side.
export function locateBreak(board, from, to, share, w) {
  const K = 3, cw = Math.ceil(board.w / K), ch = Math.ceil(board.h / K), L = board.copper.length, size = cw * ch, net = from.net;
  const area = new Float32Array(size * L), topIndex = board.copper.findIndex(l => l.side === board.side);
  board.copper.forEach((l, k) => { for (let y = 0; y < board.h; y++) for (let x = 0; x < board.w; x++) if (l.label[y * board.w + x] === net) area[k * size + ((y / K) | 0) * cw + ((x / K) | 0)] += l.down ? 1 : w; });
  const cell = (u, v) => (((v * PX + 0.5) / K) | 0) * cw + (((u * PX + 0.5) / K) | 0);
  const jumps = new Map();
  for (const q of board.holes) if (q.plated) {
    const r = Math.ceil((q.d / 2 + 0.12) * PX / K), c = cell(q.u, q.v), at = [];
    for (let k = 0; k < L; k++) { let hit = -1; for (let dy = -r; dy <= r && hit < 0; dy++) for (let dx = -r; dx <= r; dx++) { const i = c + dy * cw + dx; if (i >= 0 && i < size && area[k * size + i]) { hit = k * size + i; break; } } if (hit >= 0) at.push(hit); }
    if (at.length > 1) for (const i of at) jumps.set(i, at);
  }
  const start = p => { const c = cell(p.u, p.v); for (let r = 0; r < 14; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const i = c + dy * cw + dx; if (i >= 0 && i < size && area[topIndex * size + i]) return topIndex * size + i; } return -1; };
  const flood = (s, blocked, prev) => {
    const seen = new Uint8Array(size * L); let q = [s], sum = 0; seen[s] = 1;
    while (q.length) {
      const next = [];
      for (const i of q) {
        sum += area[i]; const x = (i % size) % cw, base = i - i % size;
        for (const j of [x ? i - 1 : -1, x < cw - 1 ? i + 1 : -1, i - cw, i + cw, ...(jumps.get(i) || [])]) {
          if (j < 0 || j >= seen.length || seen[j] || !area[j]) continue;
          if (Math.abs(j - i) <= cw && (j < base || j >= base + size)) continue;
          if (blocked?.(j)) continue;
          seen[j] = 1; if (prev) prev[j] = i; next.push(j);
        }
      }
      q = next;
    }
    return { sum, seen };
  };
  const s = start(from), e = start(to); if (s < 0 || e < 0) return null;
  const prev = new Int32Array(size * L).fill(-1), all = flood(s, null, prev);
  if (!all.seen[e]) return null;
  const path = []; for (let i = e; i >= 0; i = prev[i]) path.push(i); path.reverse();
  // A block just wide enough to cut the copper at one point of the route
  const wall = t => {
    const c = path[t], lay = (c / size) | 0, cx = (c % size) % cw, cy = ((c % size) / cw) | 0;
    const run = (dx, dy) => { let n = 0, x = cx + dx, y = cy + dy; while (n < 60 && x >= 0 && y >= 0 && x < cw && y < ch && area[lay * size + y * cw + x]) { n++; x += dx; y += dy; } return n; };
    const r = 1 + Math.min(...[[1, 0], [0, 1], [1, 1], [1, -1]].map(([x, y]) => Math.max(run(x, y), run(-x, -y))));
    return j => ((j / size) | 0) === lay && Math.max(Math.abs((j % size) % cw - cx), Math.abs((((j % size) / cw) | 0) - cy)) <= r;
  };
  let pick = null;
  const N = Math.min(60, path.length);
  for (let k = 1; k < N; k++) {                              // try points along the route
    const t = Math.round(k * (path.length - 1) / N), b = wall(t); if (b(s) || b(e)) continue;
    const r = flood(s, b); if (r.seen[e]) continue;          // the copper goes around this point
    const d = Math.abs(r.sum / all.sum - share); if (!pick || d < pick.d) pick = { d, i: path[t] };
  }
  const at = pick ? pick.i : path[path.length >> 1], i = at % size;
  return { layer: board.copper[(at / size) | 0].side, u: ((i % cw) * K + 1) / PX, v: (((i / cw) | 0) * K + 1) / PX, sure: !!pick };
}

// ---------- verdict ----------
// readings: Map pad.id -> {value, contact, error}. noise: repeatability of one reading (same pad, several touches).
export function judge(board, readings, noise, good = null) {
  const faults = [], notes = [], nets = [], skipped = [];
  const get = p => readings.get(p.id);
  for (const p of board.pads) { const r = get(p); if (!r || r.error || !r.contact || !(r.value > 0)) skipped.push(p); }
  const bad = new Set(skipped.map(p => p.id));
  const differs = (a, b) => Math.abs(a - b) > Math.max(6 * noise, 0.06 * Math.max(a, b));

  // 1. Pads of one net must read the same. A step between them means the copper is broken.
  for (const n of board.nets) {
    const ps = n.pads.filter(p => !bad.has(p.id)).sort((a, b) => get(a).value - get(b).value); if (!ps.length) continue;
    const groups = [[ps[0]]];
    for (let i = 1; i < ps.length; i++) differs(get(ps[i]).value, get(ps[i - 1]).value) ? groups.push([ps[i]]) : groups.at(-1).push(ps[i]);
    const value = median(groups.at(-1).map(p => get(p).value));
    nets.push({ net: n, near: n.near, far: n.far, value, whole: groups.length === 1 });
    if (groups.length > 1) faults.push({ type: 'open', net: n, groups });
  }

  // 2. What each net should read
  const whole = nets.filter(n => n.whole), model = learn(whole);
  const expected = n => good ? median(n.net.pads.map(p => good.values[p.id]).filter(v => v > 0)) * good.scale : model ? model.predict(n) : 0;
  if (good) {
    const ratios = board.pads.filter(p => !bad.has(p.id) && good.values[p.id] > 0).map(p => get(p).value / good.values[p.id]);
    good = { ...good, scale: median(ratios) || 1 };           // the whole board may sit slightly higher or lower
  }
  const limit = good ? Math.max(0.12, 6 * noise / (median(whole.map(n => n.value)) || 1)) : model ? Math.max(0.3, 4.5 * model.spread) : 0;
  const w = model?.w ?? 0.5;
  const odd = new Map();
  if (good || model) for (const n of whole) { const e = expected(n); if (e > 0) { n.expected = e; const r = Math.log(n.value / e); if (Math.abs(r) > limit) odd.set(n.net.id, { ...n, r }); } }
  const basis = good ? 'good board' : model ? 'design' : 'none';

  // 3. Two close nets reading the same, while one or both read too high, are joined
  const used = new Set(), pairs = neighbours(board), info = new Map(nets.map(n => [n.net.id, n]));
  const shorts = [];
  for (const p of pairs) {
    const a = info.get(p.a), b = info.get(p.b);
    if (!a?.whole || !b?.whole || differs(a.value, b.value)) continue;
    const ra = odd.get(p.a)?.r || 0, rb = odd.get(p.b)?.r || 0;
    if (basis !== 'none') { if (Math.max(ra, rb) > limit) shorts.push({ type: 'short', nets: [a.net, b.net], at: p, score: ra + rb - p.gap * 0.1 }); }
    else { const s = x => x.near + w * x.far, q = Math.max(s(a), s(b)) / Math.min(s(a), s(b)); if (q > 1.6) shorts.push({ type: 'short', nets: [a.net, b.net], at: p, score: Math.log(q), unsure: true }); }
  }
  for (const s of shorts.sort((x, y) => y.score - x.score)) {
    const [a, b] = s.nets;
    if (used.has(a.id) && used.has(b.id)) continue;
    used.add(a.id); used.add(b.id); faults.push(s);
  }
  // 4. Anything still unexplained
  for (const [id, o] of odd) if (!used.has(id)) faults.push({ type: o.r < 0 ? 'low' : 'high', net: o.net, value: o.value, expected: o.expected, unsure: true });

  for (const f of faults) if (f.type === 'open') {
    const small = f.groups[0], rest = f.groups.slice(1).flat();
    let from = small[0], to = rest[0], best = 1e9;
    for (const a of small) for (const b of rest) { const d = Math.hypot(a.u - b.u, a.v - b.v); if (d < best) { best = d; from = a; to = b; } }
    const lo = median(small.map(p => get(p).value)), hi = median(f.groups.at(-1).map(p => get(p).value)), p = model?.p || 1;
    f.from = from; f.to = to; f.at = locateBreak(board, from, to, lo ** (1 / p) / (lo ** (1 / p) + hi ** (1 / p)), w);
  }

  const total = board.pads.length, tested = total - skipped.length, single = nets.filter(n => n.net.pads.length < 2 && !n.expected).length;
  if (skipped.length) notes.push(`${skipped.length} of ${total} pads could not be tested.`);
  if (basis === 'none') notes.push('This board has too few nets to predict its readings. Breaks are checked fully, shorts only roughly. Save a good board as a reference for a full check.');
  if (single && basis === 'none') notes.push(`${single} nets have only one pad, so a break there cannot be seen.`);
  // "Good" needs proof against shorts too: a good board to compare with, or readings that follow the design closely
  const proven = good || (model && model.spread < 0.05);
  if (basis === 'design' && !proven) notes.push('The readings follow the design only roughly, so a short could be missed. Save a good board as a reference for a full check.');
  const sure = faults.filter(f => !f.unsure);
  const verdict = sure.length ? 'bad' : faults.length || tested < total || !proven ? 'unsure' : 'good';
  return { verdict, proven: !!proven, faults, notes, tested, total, skipped, basis, model, noise, nets };
}
