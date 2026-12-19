// Maths for the capacitance tester. Pure functions, tested in Node.

// Least-squares straight line y = a + b x. Returns slope, intercept, R^2, residual SD.
export function fitLine(pts) {
  const n = pts.length;
  if (n < 2) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); syy += (y - my) ** 2; }
  if (sxx === 0) return null;
  const b = sxy / sxx, a = my - b * mx;
  const sse = pts.reduce((s, [x, y]) => s + (y - a - b * x) ** 2, 0);
  return { a, b, r2: syy ? 1 - sse / syy : 1, resSd: n > 2 ? Math.sqrt(sse / (n - 2)) : 0, n };
}

// Solves a small dense linear system (Gaussian elimination with pivoting).
export function solve(A, y) {
  const n = y.length, M = A.map((r, i) => [...r, y[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

// Board (KiCad mm) -> machine (mm). Affine: needs 3+ reference points not in a line.
// Least squares when more than 3, and reports how far each point is from the fit.
export function fitAffine(pairs) {
  if (pairs.length < 3) return null;
  const ATA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (const { board: [u, v], machine: [x, y] } of pairs) {
    const r = [u, v, 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) ATA[i][j] += r[i] * r[j]; bx[i] += r[i] * x; by[i] += r[i] * y; }
  }
  const px = solve(ATA, bx), py = solve(ATA, by);
  if (!px || !py) return null;
  const T = { m: [[px[0], px[1], px[2]], [py[0], py[1], py[2]]] };
  const res = pairs.map(p => { const [x, y] = applyAffine(T, p.board); return Math.hypot(x - p.machine[0], y - p.machine[1]); });
  T.residuals = res;
  T.rms = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length);
  T.dof = pairs.length - 3;
  const [[a, b], [c, d]] = T.m;
  T.scaleU = Math.hypot(a, c); T.scaleV = Math.hypot(b, d);
  T.det = a * d - b * c; T.mirrored = T.det < 0;
  T.rotation = Math.atan2(c, a) * 180 / Math.PI;
  T.skew = Math.abs(90 - Math.abs(Math.acos(Math.max(-1, Math.min(1, (a * b + c * d) / (T.scaleU * T.scaleV)))) * 180 / Math.PI));
  return T;
}
export const applyAffine = (T, [u, v]) => [T.m[0][0] * u + T.m[0][1] * v + T.m[0][2], T.m[1][0] * u + T.m[1][1] * v + T.m[1][2]];

// Sensor: raw counts = a + b * C. Returns counts per pF and the fixed (cable+probe) capacitance.
export function sensorCal(points) {
  const f = fitLine(points.map(p => [p.pf, p.raw]));
  if (!f || f.b <= 0) return null;
  const sds = points.map(p => p.sd).sort((x, y) => x - y);
  const medSd = sds[Math.floor(sds.length / 2)];
  return { countsPerPf: f.b, offsetCounts: f.a, fixedPf: f.a / f.b, r2: f.r2, fitErrPf: f.resSd / f.b, noisePf: medSd / f.b, n: f.n };
}

// Fit measured pF = kF * areaTop + kB * areaBottom (no constant), least squares.
// Gives the real "pF per mm2" of this setup, learned from measurements.
export function fitAreaModel(rows) {
  const ok = rows.filter(r => isFinite(r.pf) && (r.aF > 0 || r.aB > 0));
  if (ok.length < 2) return null;
  let s11 = 0, s12 = 0, s22 = 0, t1 = 0, t2 = 0;
  for (const r of ok) { s11 += r.aF * r.aF; s12 += r.aF * r.aB; s22 += r.aB * r.aB; t1 += r.aF * r.pf; t2 += r.aB * r.pf; }
  let k = ok.length >= 4 ? solve([[s11, s12], [s12, s22]], [t1, t2]) : null;
  let twoParam = !!k && k[0] >= 0 && k[1] >= 0;
  if (!twoParam) { const tot = ok.map(r => ({ a: r.aF + r.aB, pf: r.pf })); const s = tot.reduce((q, r) => q + r.a * r.a, 0); const kk = tot.reduce((q, r) => q + r.a * r.pf, 0) / s; k = [kk, kk]; }
  const pred = ok.map(r => k[0] * r.aF + k[1] * r.aB);
  const my = ok.reduce((s, r) => s + r.pf, 0) / ok.length;
  const sse = ok.reduce((s, r, i) => s + (r.pf - pred[i]) ** 2, 0), sst = ok.reduce((s, r) => s + (r.pf - my) ** 2, 0);
  return { kF: k[0], kB: k[1], twoParam, r2: sst ? 1 - sse / sst : 1, n: ok.length };
}

// Pass/fail rule from US 5,256,975 (learn a known-good board, then flag
// |measured - learned| > pct * learned + abs).
export const outside = (value, ref, pct, abs) => Math.abs(value - ref) > pct / 100 * Math.abs(ref) + abs;

// Judges one net from its pad readings (pF).
//  - pads of one copper net must all read the same capacitance; a pad that reads
//    clearly less than the others is on a broken-off piece (open);
//  - against a learned good board: higher = joined to another net (short), lower = open.
export function judgeNet(readings, golden, tol) {
  const vals = readings.map(r => r.pf).filter(isFinite);
  if (!vals.length) return { verdict: 'untested', notes: [] };
  // One pad and no good board to compare with: the reading is kept, but there is nothing to judge it against.
  if (vals.length < 2 && !readings.some(r => golden?.[r.pad] !== undefined)) return { verdict: 'recorded', median: vals[0], notes: ['only one bare pad on this net: learn a good board to judge it'] };
  const sorted = [...vals].sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)];
  const notes = [], flags = new Set();
  const odd = readings.filter(r => isFinite(r.pf) && outside(r.pf, med, tol.pct, tol.abs));
  if (odd.length) { flags.add('open'); notes.push(`${odd.map(r => r.pad).join(', ')} read different from the rest of the net (${odd.map(r => r.pf.toFixed(2)).join(', ')} vs ${med.toFixed(2)} ${tol.unit || 'pF'})`); }
  for (const r of readings) {
    const g = golden?.[r.pad];
    if (g === undefined || !isFinite(r.pf)) continue;
    if (outside(r.pf, g, tol.pct, tol.abs)) { flags.add(r.pf > g ? 'short' : 'open'); notes.push(`${r.pad}: ${r.pf.toFixed(2)} ${tol.unit || 'pF'}, good board ${g.toFixed(2)}`); }
  }
  const verdict = flags.has('short') && flags.has('open') ? 'open+short' : flags.has('short') ? 'short' : flags.has('open') ? 'open' : 'pass';
  return { verdict, median: med, notes };
}

// Nearest-neighbour order, starting from the machine position.
export function route(points, start) {
  const left = [...points], out = []; let cur = start;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((p, i) => { const d = Math.hypot(p.mx - cur[0], p.my - cur[1]); if (d < bd) { bd = d; bi = i; } });
    cur = [left[bi].mx, left[bi].my]; out.push(left.splice(bi, 1)[0]);
  }
  return out;
}

// Inverse-distance interpolation of the line-up residuals. A 15 mm background
// weight fades to the affine fit between distant references. Reject outliers.
export function localPosition(fit, refs, point) {
  const base=applyAffine(fit,point);
  if (fit.fromHolder || refs.length<4) return base;
  let w=1/225, dx=0, dy=0;
  for (const {board,machine} of refs) {
    const [x,y]=applyAffine(fit,board);
    const ex=machine[0]-x, ey=machine[1]-y;
    if (Math.hypot(ex,ey)>1.2) continue;
    const d2=(point[0]-board[0])**2+(point[1]-board[1])**2;
    if (d2<1e-8) return [...machine];
    dx+=ex/d2; dy+=ey/d2; w+=1/d2;
  }
  return [base[0]+dx/w,base[1]+dy/w];
}
