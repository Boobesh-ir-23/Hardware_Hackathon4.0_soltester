// Live camera guidance for the capacitance tester.
//
// A phone (as a webcam) looks down at the bed. The page fits a perspective map (homography) from
// board mm to camera pixels using pads clicked once, then keeps it locked every frame by matching
// the bright pads near where they should be. The Y axis moves the bed, so the map is shifted by the
// machine's Y before each match. A coloured marker painted just above the probe tip is found by
// colour; with the probe DOWN its position, mapped back to the board and corrected by a calibrated
// offset (marker height / parallax), says where the tip really is. Before each reading the test
// lowers the probe, looks, lifts, corrects X/Y, and repeats until the tip is within 0.2 mm.
//
// Talks to captest.js through window.liveCamHost (set there) and window.liveCam (set here).
const $ = id => document.getElementById(id);
const LS = 'cam.v1.';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const W = 1280;                       // processing width (px)

// ---------- geometry ----------
function solve(A, b) {
  const n = b.length, E = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let k = i; for (let j = i + 1; j < n; j++) if (Math.abs(E[j][i]) > Math.abs(E[k][i])) k = j;
    [E[i], E[k]] = [E[k], E[i]];
    const d = E[i][i]; if (Math.abs(d) < 1e-12) return null;
    for (let c = i; c <= n; c++) E[i][c] /= d;
    for (let j = 0; j < n; j++) if (j !== i) { const f = E[j][i]; if (f) for (let c = i; c <= n; c++) E[j][c] -= f * E[i][c]; }
  }
  return E.map(r => r[n]);
}
// Least-squares homography board (u,v) mm -> image (x,y) px from >= 4 pairs, with normalisation.
export function fitHomography(pairs) {
  if (pairs.length < 4) return null;
  const norm = pts => { const n = pts.length, cx = pts.reduce((s, p) => s + p[0], 0) / n, cy = pts.reduce((s, p) => s + p[1], 0) / n;
    const s = Math.sqrt(2) / (pts.reduce((a, p) => a + Math.hypot(p[0] - cx, p[1] - cy), 0) / n || 1); return { cx, cy, s }; };
  const nb = norm(pairs.map(p => p[0])), ni = norm(pairs.map(p => p[1]));
  const N = Array.from({ length: 8 }, () => new Array(8).fill(0)), B = new Array(8).fill(0);
  for (const [[u0, v0], [x0, y0]] of pairs) {
    const u = (u0 - nb.cx) * nb.s, v = (v0 - nb.cy) * nb.s, x = (x0 - ni.cx) * ni.s, y = (y0 - ni.cy) * ni.s;
    for (const [r, t] of [[[u, v, 1, 0, 0, 0, -u * x, -v * x], x], [[0, 0, 0, u, v, 1, -u * y, -v * y], y]])
      for (let i = 0; i < 8; i++) { B[i] += r[i] * t; for (let j = 0; j < 8; j++) N[i][j] += r[i] * r[j]; }
  }
  const h = solve(N, B); if (!h) return null;
  const [a, b, c, d, e, f, g, k] = h;
  const img = ([u0, v0]) => { const u = (u0 - nb.cx) * nb.s, v = (v0 - nb.cy) * nb.s, w = g * u + k * v + 1;
    return [((a * u + b * v + c) / w) / ni.s + ni.cx, ((d * u + e * v + f) / w) / ni.s + ni.cy]; };
  const board = ([x0, y0]) => { const x = (x0 - ni.cx) * ni.s, y = (y0 - ni.cy) * ni.s;
    const r = solve([[a - x * g, b - x * k], [d - y * g, e - y * k]], [x - c, y - f]); return r ? [r[0] / nb.s + nb.cx, r[1] / nb.s + nb.cy] : [NaN, NaN]; };
  const res = pairs.map(([bp, ip]) => { const q = board(ip); return Math.hypot(q[0] - bp[0], q[1] - bp[1]); });
  const sorted = [...res].sort((p, q) => p - q);
  return { img, board, res, median: sorted[Math.floor((sorted.length - 1) / 2)], n: pairs.length };
}
const shifted = (H, s) => ({ ...H, img: ([u, v]) => H.img([u - s[0], v - s[1]]), board: q => { const b = H.board(q); return [b[0] + s[0], b[1] + s[1]]; } });
const pxPerMm = (H, b) => { const p = H.img(b), q = H.img([b[0] + 1, b[1]]), r = H.img([b[0], b[1] + 1]); return (Math.hypot(q[0] - p[0], q[1] - p[1]) + Math.hypot(r[0] - p[0], r[1] - p[1])) / 2; };

// ---------- state ----------
const C = {
  video: null, photo: null, stream: null, frame: null, t: 0,
  proc: document.createElement('canvas'), H: null, Hy: null, matched: [], marker: null, raw: null, tip: null,
  align: null, picking: false, color: null, tipCal: [], quality: '', lastMarker: null, lost: 0,
};
const pctx = C.proc.getContext('2d', { willReadFrequently: true });
const host = () => window.liveCamHost;
const save = () => { localStorage.setItem(LS + 'color', JSON.stringify(C.color)); localStorage.setItem(LS + 'tipcal', JSON.stringify(C.tipCal));
  localStorage.setItem(LS + 'align', JSON.stringify(C.saved || null)); };
try { C.color = JSON.parse(localStorage.getItem(LS + 'color')); C.tipCal = JSON.parse(localStorage.getItem(LS + 'tipcal') || '[]'); C.saved = JSON.parse(localStorage.getItem(LS + 'align')); } catch { }

// ---------- frame grabbing ----------
function grab() {
  const src = C.server ? C.bitmap : C.stream ? C.video : C.photo; if (!src) return false;
  const w0 = src.videoWidth || src.naturalWidth || src.width, h0 = src.videoHeight || src.naturalHeight || src.height; if (!w0) return false;
  const s = Math.min(1, W / w0); C.proc.width = Math.round(w0 * s); C.proc.height = Math.round(h0 * s);
  pctx.drawImage(src, 0, 0, C.proc.width, C.proc.height);
  C.frame = pctx.getImageData(0, 0, C.proc.width, C.proc.height); C.t = performance.now();
  return true;
}

// Bright compact blob nearest to (x,y) within reach px. Blobs touching the window edge are rejected
// so long silkscreen lines never count as a pad.
function blobNear([x, y], scale, reach) {
  const F = C.frame, cut = +$('camThr').value, r = Math.ceil(Math.max(10, scale * 2.8)), n = 2 * r + 1, l = Math.round(x) - r, t = Math.round(y) - r;
  if (l < 0 || t < 0 || l + n >= F.width || t + n >= F.height) return null;
  const seen = new Uint8Array(n * n), d = F.data, bright = i => { const a = i % n, b = (i / n) | 0; return d[4 * ((t + b) * F.width + l + a)] > cut; };
  let best = null, gap = reach;
  for (let i = 0; i < n * n; i++) {
    if (seen[i] || !bright(i)) continue;
    const q = [i]; seen[i] = 1; let sx = 0, sy = 0, edge = false;
    for (let k = 0; k < q.length; k++) {
      const s = q[k], a = s % n, b = (s / n) | 0; sx += a; sy += b;
      if (!a || !b || a === n - 1 || b === n - 1) edge = true;
      for (let v = Math.max(0, b - 1); v <= Math.min(n - 1, b + 1); v++) for (let u = Math.max(0, a - 1); u <= Math.min(n - 1, a + 1); u++) {
        const o = v * n + u; if (!seen[o] && bright(o)) { seen[o] = 1; q.push(o); }
      }
    }
    const c = q.length; if (edge || c < Math.max(4, scale * scale * 0.2) || c > scale * scale * 7) continue;
    const p = [l + sx / c, t + sy / c], e = Math.hypot(p[0] - x, p[1] - y);
    if (e < gap) { gap = e; best = p; }
  }
  return best;
}
// Lock the board map onto this frame: predict every pad, find its blob, refit; twice.
function refine(H0) {
  const b = host()?.board(); if (!b || !H0) return null;
  let H = H0, matched = [];
  for (let it = 0; it < 3; it++) {
    matched = [];
    const reach = it ? 0.8 : 1.2;                 // mm; first pass wide (but under half the 2.54 pitch)
    for (const p of b.pads) {
      const ip = H.img([p.x, p.y]), sc = pxPerMm(H, [p.x, p.y]);
      const hit = blobNear(ip, sc, sc * reach);
      if (hit && !matched.some(m => Math.hypot(m[1][0] - hit[0], m[1][1] - hit[1]) < sc * 0.8)) matched.push([[p.x, p.y], hit, p]);
    }
    if (matched.length < 8) return null;
    // drop the worst quarter of matches beyond 0.35 mm, then fit again
    let F = fitHomography(matched.map(m => [m[0], m[1]])); if (!F) return null;
    const keep = matched.filter((m, i) => F.res[i] < Math.max(0.35, F.median * 2.5));
    if (keep.length >= 8 && keep.length < matched.length) { matched = keep; F = fitHomography(keep.map(m => [m[0], m[1]])); }
    H = F;
  }
  return Object.assign(H, { matched });
}

// After the clicks: try small shifts of the clicked map (clicks are rarely within half a pin pitch
// everywhere), keep the one that lines up most pads, lock on, and save all the matched pads.
function lockOn(H0) {
  const b = host()?.board(); if (!b || !H0) return null;
  let best = null;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const H = shifted(H0, [i * 0.5, j * 0.5]); let n = 0;
    for (const p of b.pads) { const sc = pxPerMm(H, [p.x, p.y]); if (blobNear(H.img([p.x, p.y]), sc, sc * 0.6)) n++; }
    if (!best || n > best.n) best = { n, H };
  }
  const R = refine(best.H);
  return R && R.median < 0.3 ? R : null;
}

// ---------- marker ----------
const hsv = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0; if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx]; };
function sampleColor([x, y]) {
  const F = C.frame; let r = 0, g = 0, b = 0, n = 0;
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const o = 4 * ((Math.round(y) + j) * F.width + Math.round(x) + i); r += F.data[o]; g += F.data[o + 1]; b += F.data[o + 2]; n++; }
  return hsv(r / n, g / n, b / n);
}
function findMarker() {
  if (!C.color) return null;
  const F = C.frame, [h0, s0, v0] = C.color, near = C.lastMarker, R = near ? Math.round(F.width * 0.18) : Math.max(F.width, F.height);
  const x0 = near ? Math.max(0, Math.round(near[0]) - R) : 0, y0 = near ? Math.max(0, Math.round(near[1]) - R) : 0;
  const x1 = near ? Math.min(F.width, Math.round(near[0]) + R) : F.width, y1 = near ? Math.min(F.height, Math.round(near[1]) + R) : F.height;
  const w = x1 - x0, hgt = y1 - y0, mask = new Uint8Array(w * hgt), d = F.data;
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
    const o = 4 * ((y0 + y) * F.width + x0 + x), [h, s, v] = hsv(d[o], d[o + 1], d[o + 2]);
    const dh = Math.min(Math.abs(h - h0), 360 - Math.abs(h - h0));
    if (dh < 10 && s > Math.max(0.6, s0 * 0.75) && v > Math.max(0.14, v0 * 0.45)) mask[y * w + x] = 1;   // strict: the teal board is only ~15° away from blue
  }
  let best = null;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    const q = [i]; mask[i] = 2; let sx = 0, sy = 0;
    for (let k = 0; k < q.length; k++) {
      const s = q[k], a = s % w, b = (s / w) | 0; sx += a; sy += b;
      for (const o of [s - 1, s + 1, s - w, s + w]) if (o >= 0 && o < mask.length && mask[o] === 1 && Math.abs((o % w) - a) <= 1) { mask[o] = 2; q.push(o); }
    }
    if (q.length < 6) continue;
    const c = [x0 + sx / q.length, y0 + sy / q.length], score = q.length / (1 + (near ? Math.hypot(c[0] - near[0], c[1] - near[1]) / 40 : 0));
    if (!best || score > best.score) best = { c, score, size: q.length };
  }
  if (best) C.lastMarker = best.c;
  return best?.c || null;
}
// Offset (board mm) between where the marker projects onto the board and the real contact point.
// One calibration: constant. Two or more spread out along the board: linear in u (the X axis).
function tipOffset(u) {
  const c = C.tipCal; if (!c.length) return null;
  const n = c.length, mu = c.reduce((s, p) => s + p.u, 0) / n, spread = c.reduce((s, p) => s + (p.u - mu) ** 2, 0);
  const mean = k => c.reduce((s, p) => s + p.off[k], 0) / n;
  if (n < 2 || spread < n * 100) return [mean(0), mean(1)];
  return [0, 1].map(k => { const m = mean(k), b = c.reduce((s, p) => s + (p.u - mu) * (p.off[k] - m), 0) / spread; return m + b * (u - mu); });
}

// ---------- per-frame update ----------
function update() {
  if (!grab()) return;
  const h = host(), pos = h?.pos();
  C.H = null; C.matched = []; C.raw = null; C.tip = null;
  if (C.saved && h?.board()) {
    // Start from the last locked map (or the clicked one) and slide it by the bed travel since then:
    // the board point under a fixed camera pixel moves by boardOffset([0,1]) per mm of machine Y.
    const base = C.Hy || fitHomography(C.saved.pairs.map(p => [p.b, p.i])), baseY = C.Hy ? C.Hy.y : C.saved.y;
    let s = [0, 0];
    if (base && pos?.homed && h.fit() && baseY != null) { const k = h.boardOffset([0, 1]); s = [k[0] * (pos.y - baseY), k[1] * (pos.y - baseY)]; }
    let R = base && refine(shifted(base, s));
    if (!(R && R.median < 0.3) && base) R = lockOn(shifted(base, s));          // recover: search ±1.5 mm
    if (R && R.median < 0.3) { C.H = R; C.matched = R.matched; C.Hy = Object.assign(R, { y: pos?.homed ? pos.y : null }); C.lost = 0; }
    else if (++C.lost > 3) C.Hy = null;                                         // fall back to the saved alignment
  }
  const mk = findMarker(); C.marker = mk;
  if (mk && C.H) {
    C.raw = C.H.board(mk);
    const off = tipOffset(C.raw[0]); if (off) C.tip = [C.raw[0] - off[0], C.raw[1] - off[1]];
  }
  status();
  if (!$('camView').hidden) draw();
}
let timer = null;
function startLoop() { if (!timer) timer = setInterval(() => { try { update(); } catch (e) { $('camStatus').textContent = 'Camera error: ' + e.message; } }, 160); }

// ---------- drawing ----------
const cv = $('camView'), ctx = cv.getContext('2d');
let vt = null;
function draw() {
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; cv.width = r.width * dpr; cv.height = r.height * dpr;
  ctx.fillStyle = '#132924'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!C.frame) { ctx.fillStyle = '#cfe'; ctx.font = `${15 * dpr}px Segoe UI`; ctx.fillText('Start the camera (or open a photo) in the Camera section.', 20 * dpr, 30 * dpr); return; }
  const h = host(), b = h?.board();
  // Zoom to the board (plus a margin for the probe) once it is locked; full frame while aligning.
  let cx = 0, cy = 0, cw = C.proc.width, ch = C.proc.height;
  if (C.H && b && !C.align && !C.picking) {
    const q = [[0, 0], [b.bounds.x1, 0], [b.bounds.x1, b.bounds.y1], [0, b.bounds.y1]].map(C.H.img), xs = q.map(v => v[0]), ys = q.map(v => v[1]);
    const m = (Math.max(...xs) - Math.min(...xs)) * 0.15;
    cx = Math.max(0, Math.min(...xs) - m); cy = Math.max(0, Math.min(...ys) - m);
    cw = Math.min(C.proc.width, Math.max(...xs) + m) - cx; ch = Math.min(C.proc.height, Math.max(...ys) + m) - cy;
  }
  const s = Math.min(cv.width / cw, cv.height / ch), ox = (cv.width - cw * s) / 2 - cx * s, oy = (cv.height - ch * s) / 2 - cy * s;
  vt = { s, ox, oy, dpr };
  ctx.drawImage(C.proc, cx, cy, cw, ch, ox + cx * s, oy + cy * s, cw * s, ch * s);
  const P = ([x, y]) => [ox + x * s, oy + y * s], ring = (p, rad, col, lw = 2) => { const [x, y] = P(p); ctx.beginPath(); ctx.arc(x, y, rad * dpr, 0, 7); ctx.strokeStyle = col; ctx.lineWidth = lw * dpr; ctx.stroke(); };
  if (C.align) {
    C.align.clicks.forEach((p, i) => { ring(p, 8, '#ffc24a', 3); ctx.fillStyle = '#ffc24a'; ctx.font = `bold ${14 * dpr}px Segoe UI`; const [x, y] = P(p); ctx.fillText(String(i + 1), x + 10 * dpr, y - 10 * dpr); });
    inset(C.align.pads, C.align.clicks.length);
  }
  if (C.H && b) {
    ctx.strokeStyle = '#ffdc85'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath();
    for (const q of [[0, 0], [b.bounds.x1, 0], [b.bounds.x1, b.bounds.y1], [0, b.bounds.y1]]) ctx.lineTo(...P(C.H.img(q)));
    ctx.closePath(); ctx.stroke();
    const sc = pxPerMm(C.H, [b.bounds.x1 / 2, b.bounds.y1 / 2]) * s / dpr;
    for (const p of b.pads) ring(C.H.img([p.x, p.y]), Math.max(3, sc * 0.9), '#84bbff', 1.2);
    for (const m of C.matched) ring(m[1], Math.max(3, sc * 0.9), '#6cffb0', 2);
    const t = h.target();
    if (t) ring(C.H.img([t.x, t.y]), Math.max(6, sc * 2), '#ff3984', 3);
    if (C.tip) { const [x, y] = P(C.H.img(C.tip)); ctx.strokeStyle = 'white'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.moveTo(x - 9 * dpr, y); ctx.lineTo(x + 9 * dpr, y); ctx.moveTo(x, y - 9 * dpr); ctx.lineTo(x, y + 9 * dpr); ctx.stroke(); }
  }
  if (C.marker) { const [x, y] = P(C.marker); ctx.strokeStyle = '#ffe600'; ctx.lineWidth = 2 * dpr; ctx.strokeRect(x - 7 * dpr, y - 7 * dpr, 14 * dpr, 14 * dpr); }
  const msg = $('camLive').textContent; if (msg) { ctx.font = `bold ${15 * dpr}px Segoe UI`; const w = ctx.measureText(msg).width; ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(8 * dpr, 8 * dpr, w + 16 * dpr, 26 * dpr); ctx.fillStyle = '#fff'; ctx.fillText(msg, 16 * dpr, 27 * dpr); }
}
// Small board map in the corner showing which pad to click next.
function inset(pads, next) {
  const b = host()?.board(); if (!b) return;
  const dpr = vt.dpr, w = 220 * dpr, k = w / b.bounds.x1, hgt = b.bounds.y1 * k, x0 = cv.width - w - 10 * dpr, y0 = cv.height - hgt - 10 * dpr;
  ctx.fillStyle = 'rgba(22,87,72,.92)'; ctx.fillRect(x0, y0, w, hgt);
  ctx.fillStyle = '#95b6a9'; for (const p of b.pads) ctx.fillRect(x0 + p.x * k - 1.5 * dpr, y0 + p.y * k - 1.5 * dpr, 3 * dpr, 3 * dpr);
  pads.forEach((p, i) => { ctx.beginPath(); ctx.arc(x0 + p.x * k, y0 + p.y * k, (i === next ? 8 : 6) * dpr, 0, 7); ctx.fillStyle = i === next ? '#ff3984' : i < next ? '#6cffb0' : '#ffc24a'; ctx.fill();
    ctx.fillStyle = '#142a22'; ctx.font = `bold ${10 * dpr}px Segoe UI`; ctx.fillText(String(i + 1), x0 + p.x * k - 3 * dpr, y0 + p.y * k + 4 * dpr); });
}
function toFrame(e) { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) * vt.dpr - vt.ox) / vt.s, ((e.clientY - r.top) * vt.dpr - vt.oy) / vt.s]; }
cv.onclick = e => {
  if (!vt || !C.frame) return;
  const p = toFrame(e);
  if (C.picking) { C.color = sampleColor(p); C.lastMarker = p; C.picking = false; save(); status(); return; }
  if (!C.align) return;
  C.align.clicks.push(p);
  if (C.align.clicks.length === C.align.pads.length) {
    const pairs = C.align.pads.map((q, i) => ({ b: [q.x, q.y], i: C.align.clicks[i] }));
    const F = fitHomography(pairs.map(q => [q.b, q.i])), pos = host().pos();
    const L = F && F.median < 2 && lockOn(F);
    if (!L) { $('camStatus').textContent = 'Could not lock onto the pads. Click the pad centres again, in the order shown (zoom the page if needed), or adjust the brightness slider.'; C.align.clicks = []; draw(); return; }
    C.saved = { pairs: L.matched.map(m => ({ b: m[0], i: m[1] })), y: pos?.homed ? pos.y : null }; C.Hy = null; C.align = null; save();
  }
  draw(); status();
};

// ---------- status ----------
function status() {
  const st = [];
  if (!C.stream && !C.photo && !C.server) st.push('Camera off.');
  else if (!C.saved) st.push('Board not aligned: press "Align board" and click the pads shown.');
  else if (!C.H) st.push('Board alignment lost in this frame (needs 8 pads visible). Check focus and the brightness slider, or align again.');
  else st.push(`Board locked: ${C.matched.length} pads seen, fit ${C.H.median.toFixed(2)} mm.`);
  if (!C.color) st.push('Marker colour not picked.'); else if (!C.marker) st.push('Marker not seen.');
  if (!C.tipCal.length) st.push('Tip not calibrated.'); else st.push(`Tip calibrated at ${C.tipCal.length} pad(s).`);
  if (C.align) st.unshift(`Click pad ${C.align.clicks.length + 1} of ${C.align.pads.length}: ${C.align.pads[C.align.clicks.length].key} (pink on the small map).`);
  $('camStatus').textContent = st.join(' ');
  const t = host()?.target();
  $('camLive').textContent = C.tip && t ? `Tip ${dir(C.tip[0] - t.x, 'right', 'left')}, ${dir(C.tip[1] - t.y, 'down', 'up')} of ${t.key} (${Math.hypot(C.tip[0] - t.x, C.tip[1] - t.y).toFixed(2)} mm)` : C.raw && !C.tip ? 'Marker seen. Calibrate the tip to get its offset.' : '';
  $('camTipCal').disabled = !(C.raw && host()?.selPad());
  $('camAlign').disabled = !C.frame || !host()?.board();
  $('camMarker').disabled = !C.frame;
}
const dir = (d, pos, neg) => `${Math.abs(d).toFixed(2)} mm ${d >= 0 ? pos : neg}`;
const ready = () => !!($('camUse').checked && C.H && C.color && C.tipCal.length && (C.stream || C.photo || C.server));

// ---------- controls ----------
async function listCameras() {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'), sel = $('camSrc'), keep = sel.value;
  sel.replaceChildren(...[0, 1, 2, 3].map(i => new Option(`Camera ${i} through the local server (DroidCam etc.)`, 'srv:' + i)), ...all.map((d, i) => new Option(d.label || `Browser camera ${i + 1}`, d.deviceId)));
  if (keep) sel.value = keep;
}
$('camStart').onclick = async () => {
  try {
    if (C.stream || C.server) { C.stream?.getTracks().forEach(t => t.stop()); C.stream = null; if (C.server) { C.server = false; fetch('/camera/stop'); } $('camStart').textContent = 'Start camera'; status(); return; }
    const id = $('camSrc').value;
    if (id.startsWith('srv:')) {                 // the server reads the camera with OpenCV; no browser permission needed
      const url = $('camUrl').value.trim(), r = await fetch('/camera/start?' + (url ? 'url=' + encodeURIComponent(/^https?:/.test(url) ? url : `http://${url}:4747/video`) : 'i=' + id.slice(4))), j = await r.json(); if (!r.ok) throw Error(j.error || 'server camera failed');
      C.server = true; C.photo = null; $('camStart').textContent = 'Stop camera';
      (async () => { while (C.server) { try { const b = await (await fetch('/camera/frame.jpg?t=' + Date.now())).blob(); const bm = await createImageBitmap(b); C.bitmap?.close?.(); C.bitmap = bm; } catch { await sleep(200); } } })();
      $('camStatus').textContent = `Server camera ${j.index}: ${j.size[0]}×${j.size[1]}` + (j.blank ? ' — the picture is one flat colour: the camera is open but sends no video (start the stream in the DroidCam app).' : ''); startLoop(); if (!j.blank) return;
      return;
    }
    C.stream = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { exact: id }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    C.video = C.video || Object.assign(document.createElement('video'), { muted: true, playsInline: true });
    C.video.srcObject = C.stream; await C.video.play(); C.photo = null;
    await listCameras(); $('camStart').textContent = 'Stop camera'; startLoop();
  } catch (e) { $('camStatus').textContent = 'Camera not available: ' + e.message + '. Connect the phone (DroidCam / Phone Link) and allow camera access.'; }
};
$('camPhoto').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; const im = new Image(); im.src = URL.createObjectURL(f); await im.decode();
  C.photo = im; if (C.stream) { C.stream.getTracks().forEach(t => t.stop()); C.stream = null; } startLoop(); e.target.value = '';
};
$('camAlign').onclick = () => {
  const b = host()?.board(); if (!b) return;
  // pads nearest the four board corners plus the one nearest the centre: spread out, easy to name
  const W2 = b.bounds.x1, H2 = b.bounds.y1, pick = [];
  for (const [u, v] of [[0, 0], [W2, 0], [W2, H2], [0, H2], [W2 / 2, H2 / 2]]) {
    const p = b.pads.filter(q => !pick.includes(q)).sort((p1, p2) => Math.hypot(p1.x - u, p1.y - v) - Math.hypot(p2.x - u, p2.y - v))[0]; if (p) pick.push(p);
  }
  C.align = { pads: pick, clicks: [] }; C.saved = null; C.Hy = null; C.tipCal = []; save();
  document.querySelector('[data-view=camera]').click(); status(); draw();
};
$('camMarker').onclick = () => { C.picking = true; document.querySelector('[data-view=camera]').click(); $('camStatus').textContent = 'Click the coloured marker on the probe in the camera view.'; };
$('camTipCal').onclick = () => {
  const p = host().selPad(); if (!p || !C.raw) return;
  C.tipCal = C.tipCal.filter(c => c.key !== p.key);
  C.tipCal.push({ key: p.key, u: p.x, off: [C.raw[0] - p.x, C.raw[1] - p.y] }); save(); status();
};
$('camTipClear').onclick = () => { C.tipCal = []; save(); status(); };
$('camThr').oninput = () => { $('camThrOut').value = $('camThr').value; };
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { cv.hidden = b.dataset.view !== 'camera'; if (!cv.hidden) { $('placeText').hidden = true; draw(); } });
new ResizeObserver(() => { if (!cv.hidden) draw(); }).observe(cv);
listCameras().catch(() => { $("camSrc").replaceChildren(...[0, 1, 2, 3].map(i => new Option(`Camera ${i} through the local server (DroidCam etc.)`, "srv:" + i))); });

// ---------- guidance used by the test ----------
// Lower, look, lift, correct; up to 3 looks. Returns the machine-mm correction to add, or null when
// the camera cannot see well enough (the normal search then runs as before).
async function freshTip(after) {
  const got = [];
  for (let i = 0; i < 25 && got.length < 3; i++) { await sleep(120); if (C.t > after && C.tip) got.push([...C.tip]); }
  if (got.length < 2) return null;
  const med = k => got.map(g => g[k]).sort((a, b) => a - b)[Math.floor(got.length / 2)];
  const m = [med(0), med(1)];
  return got.every(g => Math.hypot(g[0] - m[0], g[1] - m[1]) < 0.3) ? m : null;   // frames must agree
}
async function guide(p, api) {
  if (!ready()) return null;
  const [[a, b], [d, e]] = api.fit.m;
  let [x, y] = api.start, total = [0, 0];
  for (let look = 0; look < 3; look++) {
    await api.move(x, y);
    await api.cmd('d'); const t0 = performance.now() + 500;
    let tip; try { tip = await freshTip(t0); } finally { await api.cmd('u'); }
    if (!tip) { api.note?.(`camera: tip not seen at ${p.key}`); return look ? total : null; }
    const eu = p.x - tip[0], ev = p.y - tip[1], err = Math.hypot(eu, ev);
    api.note?.(`camera look ${look + 1} at ${p.key}: tip ${err.toFixed(2)} mm off`);
    if (err > 3) return look ? total : null;            // not believable: leave it to the search
    if (err <= 0.2) return total;
    const dm = [a * eu + b * ev, d * eu + e * ev];
    total = [total[0] + dm[0], total[1] + dm[1]]; x += dm[0]; y += dm[1];
  }
  return total;
}
window.liveCam = { ready, guide, state: C, blobNear, lockOn, fitHomography };
status();
