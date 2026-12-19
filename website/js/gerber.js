// Reads Gerber (RS-274X / X2) and Excellon drill files. Everything is returned in mm.

export function classify(name, text) {
  const n = name.toLowerCase().split(/[\\/]/).pop();
  const isGerber = /%FS[LTD]?[AI]/.test(text) || /%ADD\d+/.test(text);
  const isDrill = !isGerber && (/^\s*M48/m.test(text) || /^T\d+.*C[\d.]+/m.test(text));
  if (!isDrill && !isGerber) return null;
  const f = /TF\.FileFunction,([^*%\r\n]+)/.exec(text);
  if (f) {
    const p = f[1].split(',').map(s => s.trim());
    if (p[0] === 'Copper') return { kind: 'copper', index: +p[1].slice(1), side: p[2] === 'Top' ? 'top' : p[2] === 'Bot' ? 'bottom' : 'inner' };
    if (p[0] === 'Soldermask') return { kind: 'mask', side: p[1] === 'Top' ? 'top' : 'bottom' };
    if (p[0] === 'Profile') return { kind: 'outline' };
    if (p[0] === 'Plated' || p[0] === 'NonPlated' || p[0] === 'MixedPlating') return { kind: 'drill', plated: p[0] !== 'NonPlated', excellon: isDrill };
    if (p[0] === 'Legend') return { kind: 'silk', side: p[1] === 'Top' ? 'top' : 'bottom' };
    return { kind: 'other' };
  }
  if (isDrill) return { kind: 'drill', plated: !/npth|non.?plated/.test(n), excellon: true };
  const has = (...r) => r.some(x => x.test(n));
  if (has(/\.gko$/, /\.gm1$/, /\.gml$/, /edge.?cuts/, /outline/, /profile/, /border/, /board_?shape/)) return { kind: 'outline' };
  if (has(/\.gts$/, /f[._-]mask/, /(top|front).*mask/, /mask.*(top|front)/)) return { kind: 'mask', side: 'top' };
  if (has(/\.gbs$/, /b[._-]mask/, /(bot|back).*mask/, /mask.*(bot|back)/)) return { kind: 'mask', side: 'bottom' };
  if (has(/\.gto$/, /f[._-]silk/, /(top|front).*(silk|legend|overlay)/, /silk.*(top|front)/)) return { kind: 'silk', side: 'top' };
  if (has(/\.gbo$/, /b[._-]silk/, /(bot|back).*(silk|legend|overlay)/, /silk.*(bot|back)/)) return { kind: 'silk', side: 'bottom' };
  if (has(/\.g[tb]p$/, /paste/, /courtyard/, /fab/, /user/)) return { kind: 'other' };
  if (has(/\.gtl$/, /f[._-]cu/, /(top|front)/)) return { kind: 'copper', side: 'top', index: 1 };
  if (has(/\.gbl$/, /b[._-]cu/, /(bot|back)/)) return { kind: 'copper', side: 'bottom', index: 99 };
  const inner = /(?:\.g|in|inner)_?(\d+)/.exec(n);
  if (inner) return { kind: 'copper', side: 'inner', index: 1 + +inner[1] };
  return { kind: 'other' };
}

// ---- aperture macro arithmetic: + - x / ( ) $n ----
function calc(src, vars) {
  const t = src.replace(/\s/g, '').match(/\$\d+|\d*\.\d+|\d+\.?|[-+xX/()]/g) || [];
  let i = 0;
  const atom = () => {
    const k = t[i++];
    if (k === undefined) return 0;
    if (k === '(') { const v = sum(); i++; return v; }
    if (k === '-') return -atom();
    if (k === '+') return atom();
    return k[0] === '$' ? vars[+k.slice(1)] || 0 : parseFloat(k);
  };
  const mul = () => { let v = atom(); while (t[i] === 'x' || t[i] === 'X' || t[i] === '/') v = t[i++] === '/' ? v / atom() : v * atom(); return v; };
  const sum = () => { let v = mul(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + mul() : v - mul(); return v; };
  return t.length ? sum() : 0;
}

const rot = (x, y, d) => { const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
const regular = (n, r, d) => Array.from({ length: n }, (_, i) => rot(r, 0, d + i * 360 / n));

// An aperture becomes a list of shapes: {poly | circle, on}
function macroShapes(body, params, mm) {
  const vars = [0, ...params], out = [], L = v => v * mm;
  for (const raw of body) {
    if (/^0(\s|$)/.test(raw)) continue;                      // comment
    const def = /^\$(\d+)=(.+)$/.exec(raw);
    if (def) { vars[+def[1]] = calc(def[2], vars); continue; }
    const p = raw.split(',').map(s => calc(s, vars)), code = p[0], on = p[1] !== 0;
    if (code === 1) { const [x, y] = rot(L(p[3]), L(p[4]), p[5] || 0); out.push({ circle: [x, y, L(p[2]) / 2], on }); }
    else if (code === 20 || code === 2) {
      const [, , w, x1, y1, x2, y2, r = 0] = p, d = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / d * w / 2, ny = (x2 - x1) / d * w / 2;
      out.push({ poly: [[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]].map(q => rot(L(q[0]), L(q[1]), r)), on });
    } else if (code === 21 || code === 22) {
      const [, , w, h, x, y, r = 0] = p, cx = code === 22 ? x + w / 2 : x, cy = code === 22 ? y + h / 2 : y;
      out.push({ poly: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(q => rot(L(cx + q[0] * w / 2), L(cy + q[1] * h / 2), r)), on });
    } else if (code === 4) {
      const n = p[2], r = p[3 + 2 * (n + 1)] || 0, pts = [];
      for (let i = 0; i <= n; i++) pts.push(rot(L(p[3 + 2 * i]), L(p[4 + 2 * i]), r));
      out.push({ poly: pts, on });
    } else if (code === 5) {
      const [, , n, x, y, d, r = 0] = p;
      out.push({ poly: regular(n, d / 2, 0).map(q => rot(L(q[0] + x), L(q[1] + y), r)), on });
    } else if (code === 7) {
      const [, x, y, od, id, gap, r = 0] = p, at = (a, b) => rot(L(x + a), L(y + b), r);
      out.push({ circle: [...at(0, 0), L(od) / 2], on: true }, { circle: [...at(0, 0), L(id) / 2], on: false },
        { poly: [at(-od, -gap / 2), at(od, -gap / 2), at(od, gap / 2), at(-od, gap / 2)], on: false },
        { poly: [at(-gap / 2, -od), at(gap / 2, -od), at(gap / 2, od), at(-gap / 2, od)], on: false });
    }
  }
  return out;
}

function standardShapes(type, p) {
  const out = [], hole = i => { if (p[i] > 0) out.push({ circle: [0, 0, p[i] / 2], on: false }); };
  if (type === 'C') { out.push({ circle: [0, 0, p[0] / 2], on: true }); hole(1); }
  else if (type === 'R') { const w = p[0] / 2, h = p[1] / 2; out.push({ poly: [[-w, -h], [w, -h], [w, h], [-w, h]], on: true }); hole(2); }
  else if (type === 'O') {
    const [w, h] = p, r = Math.min(w, h) / 2, a = w / 2 - r, b = h / 2 - r;
    out.push({ circle: [a, b, r], on: true }, { circle: [-a, -b, r], on: true });
    if (a > 0) out.push({ poly: [[-a, -r], [a, -r], [a, r], [-a, r]], on: true });
    if (b > 0) out.push({ poly: [[-r, -b], [r, -b], [r, b], [-r, b]], on: true });
    hole(2);
  } else { out.push({ poly: regular(p[1], p[0] / 2, p[2] || 0), on: true }); hole(3); }
  return out;
}

function arcPoints(x0, y0, x1, y1, cx, cy, cw) {
  const r0 = Math.hypot(x0 - cx, y0 - cy), r1 = Math.hypot(x1 - cx, y1 - cy), a0 = Math.atan2(y0 - cy, x0 - cx);
  let sweep = Math.atan2(y1 - cy, x1 - cx) - a0;
  if (cw) while (sweep >= -1e-9) sweep -= 2 * Math.PI; else while (sweep <= 1e-9) sweep += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(sweep) / 0.12)), out = [];
  for (let i = 1; i <= n; i++) { const a = a0 + sweep * i / n, r = r0 + (r1 - r0) * i / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return out;
}

export function parseGerber(text) {
  const src = text.replace(/[\r\n]/g, ''), ops = [], aps = {}, macros = {};
  let mm = 1, fmt = [3, 6, 4, 6], lead = true, incremental = false;
  let x = 0, y = 0, ap = null, mode = 1, multi = true, region = false, contour = null, polygons = [], dark = true, last = 2;
  let lm = 'N', lr = 0, ls = 1, net = null, pad = null, repeat = null;
  const num = (s, i) => {
    if (s.includes('.')) return parseFloat(s) * mm;
    const d = s.replace(/^[+-]/, ''), dec = fmt[i + 1], v = parseInt(lead ? d : d.padEnd(fmt[i] + dec, '0'), 10);
    return (s[0] === '-' ? -v : v) / 10 ** dec * mm;
  };
  const push = o => ops.push({ ...o, dark, net, pad });
  const endContour = () => { if (contour && contour.length > 2) polygons.push(contour); contour = null; };
  const shifted = (o, dx, dy) => {
    const t = p => [p[0] + dx, p[1] + dy], c = { ...o };
    if (o.at) c.at = t(o.at); if (o.path) c.path = o.path.map(t); if (o.polys) c.polys = o.polys.map(q => q.map(t));
    return c;
  };
  const attribute = c => {
    const v = c.split(',');
    if (v[0] === 'TO.N') net = v.slice(1).join(',') || null;
    else if (v[0] === 'TO.P') pad = { ref: v[1], pin: v[2] };
    else if (v[0] === 'TD') net = pad = null;
    else if (v[0] === 'TD.N') net = null;
    else if (v[0] === 'TD.P') pad = null;
  };
  const command = body => {                                  // the %...% commands
    const parts = body.split('*').filter(Boolean);
    if (!parts.length) return;
    const c = parts[0], k = c.slice(0, 2);
    if (k === 'FS') {
      const m = /FS([LTD]?)([AI])X(\d)(\d)Y(\d)(\d)/.exec(c);
      if (!m) throw Error('the number format line could not be read.');
      lead = m[1] !== 'T'; incremental = m[2] === 'I'; fmt = [+m[3], +m[4], +m[5], +m[6]];
    } else if (k === 'MO') mm = c.slice(2, 4) === 'IN' ? 25.4 : 1;
    else if (k === 'AM') macros[c.slice(2)] = parts.slice(1).map(s => s.trim());
    else if (k === 'AD') {
      const m = /^ADD(\d+)([^,]+),?(.*)$/.exec(c), p = m[3] ? m[3].split('X').map(Number) : [];
      if (macros[m[2]]) aps[m[1]] = { shapes: macroShapes(macros[m[2]], p, mm), dia: 0, round: false };
      else {
        if (!/^[CROP]$/.test(m[2])) throw Error(`aperture ${m[2]} is not defined.`);
        const q = p.map((v, i) => m[2] === 'P' && (i === 1 || i === 2) ? v : v * mm);
        aps[m[1]] = { shapes: standardShapes(m[2], q), dia: m[2] === 'C' ? q[0] : 0, round: m[2] === 'C' };
      }
    } else if (k === 'LP') dark = c[2] !== 'C';
    else if (k === 'LM') lm = c.slice(2);
    else if (k === 'LR') lr = +c.slice(2);
    else if (k === 'LS') ls = +c.slice(2);
    else if (k === 'SR') {
      if (repeat) { const add = ops.slice(repeat.from); for (let i = 0; i < repeat.nx; i++) for (let j = 0; j < repeat.ny; j++) if (i || j) for (const o of add) ops.push(shifted(o, i * repeat.dx, j * repeat.dy)); repeat = null; }
      const m = /SRX(\d+)Y(\d+)I([\d.]+)J([\d.]+)/.exec(c);
      if (m && (+m[1] > 1 || +m[2] > 1)) repeat = { nx: +m[1], ny: +m[2], dx: m[3] * mm, dy: m[4] * mm, from: ops.length };
    } else if (k === 'AB') throw Error('it uses aperture blocks, which are not supported.');
    else attribute(c);
  };

  let i = 0;
  while (i < src.length) {
    if (src[i] === '%') { const e = src.indexOf('%', i + 1); if (e < 0) break; command(src.slice(i + 1, e)); i = e + 1; continue; }
    const e = src.indexOf('*', i); if (e < 0) break;
    let w = src.slice(i, e).trim(); i = e + 1;
    if (!w) continue;
    if (/^G0?4/.test(w)) { const m = /#@!\s*(T[A-Z].*)/.exec(w); if (m) attribute(m[1]); continue; }
    if (/^M0?[0-2]$/.test(w)) break;
    for (let g; (g = /^G(\d+)/.exec(w));) {
      const c = +g[1]; w = w.slice(g[0].length);
      if (c >= 1 && c <= 3) mode = c;
      else if (c === 36) { region = true; polygons = []; contour = null; }
      else if (c === 37) { endContour(); region = false; if (polygons.length) push({ type: 'region', polys: polygons }); polygons = []; }
      else if (c === 74) multi = false; else if (c === 75) multi = true;
      else if (c === 70) mm = 25.4; else if (c === 71) mm = 1;
      else if (c === 90) incremental = false; else if (c === 91) incremental = true;
    }
    if (!w) continue;
    const m = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?(?:I([+-]?[\d.]+))?(?:J([+-]?[\d.]+))?(?:D0*(\d+))?$/.exec(w);
    if (!m) continue;
    const d = m[5] ? +m[5] : last;
    if (d >= 10) { ap = aps[d]; if (!ap) throw Error(`aperture D${d} is used but not defined.`); continue; }
    const nx = m[1] === undefined ? x : num(m[1], 0) + (incremental ? x : 0), ny = m[2] === undefined ? y : num(m[2], 2) + (incremental ? y : 0);
    last = d;
    if (d === 2) { if (region) endContour(); }
    else if (d === 3) { if (ap) push({ type: 'flash', ap, at: [nx, ny], lm, lr, ls }); }
    else if (d === 1) {
      let path = [[nx, ny]];
      if (mode !== 1) {
        const I = m[3] ? num(m[3], 0) : 0, J = m[4] ? num(m[4], 2) : 0;
        let c = [x + I, y + J];
        if (!multi) {                                        // old single-quadrant arcs have unsigned centres
          const r = Math.hypot(I, J); let best = 1e9;
          for (const sx of [1, -1]) for (const sy of [1, -1]) {
            const k = [x + sx * Math.abs(I), y + sy * Math.abs(J)], er = Math.abs(Math.hypot(nx - k[0], ny - k[1]) - r);
            let sw = Math.atan2(ny - k[1], nx - k[0]) - Math.atan2(y - k[1], x - k[0]);
            if (mode === 2) sw = -sw; while (sw < -1e-9) sw += 2 * Math.PI;
            if (sw <= Math.PI / 2 + 1e-3 && er < best) { best = er; c = k; }
          }
        }
        path = arcPoints(x, y, nx, ny, c[0], c[1], mode === 2);
      }
      if (region) { contour ||= [[x, y]]; contour.push(...path); }
      else if (ap) push({ type: 'draw', ap, path: [[x, y], ...path] });
    }
    x = nx; y = ny;
  }
  if (repeat) command('SRX1Y1I0J0');
  return ops;
}

export function parseExcellon(text) {
  const tools = {}, holes = [];
  let mm = 1, zeros = null, tool = null, x = 0, y = 0, header = true, route = false, down = false, digits = null, plated = null;
  const num = s => {
    if (s.includes('.')) return parseFloat(s) * mm;
    const d = s.replace(/^[+-]/, ''), [a, b] = digits || (mm === 1 ? [3, 3] : [2, 4]);
    // "LZ" means leading zeros are kept, so missing digits are on the right
    const v = parseInt(zeros === 'LZ' ? d.padEnd(a + b, '0') : d, 10) / 10 ** b;
    return (s[0] === '-' ? -v : v) * mm;
  };
  const add = (a, b) => holes.push({ at: a, to: b, d: tool.d, plated: tool.plated });
  for (const raw of text.split(/\r?\n/)) {
    let l = raw.trim();
    if (!l) continue;
    if (l[0] === ';') {
      if (/TYPE=PLATED/i.test(l)) plated = true;
      if (/TYPE=NON_PLATED/i.test(l)) plated = false;
      const a = /TA\.AperFunction,(Non)?Plated/i.exec(l); if (a) plated = !a[1];
      const f = /FORMAT=\{?(\d+):(\d+)/i.exec(l); if (f) digits = [+f[1], +f[2]];
      continue;
    }
    if (/^(METRIC|INCH)/.test(l)) { mm = l[0] === 'M' ? 1 : 25.4; zeros = /[LT]Z/.exec(l)?.[0] || zeros; const f = /(0+)\.(0+)/.exec(l); if (f) digits = [f[1].length, f[2].length]; continue; }
    if (l === 'M71') { mm = 1; continue; }
    if (l === 'M72') { mm = 25.4; continue; }
    if (l === '%' || l === 'M95') { header = false; continue; }
    if (/^M(30|00)/.test(l)) break;
    const t = /^T0*(\d+)(?:.*?C([\d.]+))?/.exec(l);
    if (t) { if (t[2]) tools[t[1]] = { d: t[2] * mm, plated }; if (!header || !t[2]) tool = tools[t[1]] || tool; continue; }
    if (/^G0?5/.test(l)) { route = false; continue; }
    if (/^M15/.test(l)) { down = true; continue; }
    if (/^M1[67]/.test(l)) { down = false; continue; }
    const go = /^G0?([0-3])(?!\d)/.exec(l); if (go) { route = true; l = l.slice(go[0].length); }
    const slot = /^X([+-]?[\d.]+)Y([+-]?[\d.]+)G85X([+-]?[\d.]+)Y([+-]?[\d.]+)/.exec(l);
    if (slot && tool) { const p = slot.slice(1).map(num); add([p[0], p[1]], [p[2], p[3]]); x = p[2]; y = p[3]; continue; }
    const m = /^(?:X([+-]?[\d.]+))?(?:Y([+-]?[\d.]+))?/.exec(l);
    if (!m[1] && !m[2]) continue;
    const nx = m[1] ? num(m[1]) : x, ny = m[2] ? num(m[2]) : y;
    if (tool) { if (route) { if (down) add([x, y], [nx, ny]); } else add([nx, ny], [nx, ny]); }
    x = nx; y = ny;
  }
  return holes;
}

// Drill files can also be written as Gerber X2
export const drillFromGerber = ops => ops.filter(o => o.type !== 'region' && o.ap.dia).map(o => ({ at: o.at || o.path[0], to: o.at || o.path[o.path.length - 1], d: o.ap.dia }));

function trace(ctx, pts, map) {
  ctx.beginPath();
  pts.forEach((p, i) => { const q = map(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); });
}
function fillShape(ctx, s, f) {
  if (s.circle) { const [x, y, r] = s.circle, q = f(x, y); ctx.beginPath(); ctx.arc(q[0], q[1], r * f.scale, 0, 2 * Math.PI); }
  else { trace(ctx, s.poly, f); ctx.closePath(); }
  ctx.fill();
}
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = l => { const h = []; for (const p of l) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half(pts.reverse())];
}

// Draws parsed operations. map(x, y) turns mm into pixels and map.scale is pixels per mm.
export function paint(ctx, ops, map, color = '#000') {
  for (const o of ops) {
    ctx.globalCompositeOperation = o.dark ? 'source-over' : 'destination-out';
    ctx.fillStyle = ctx.strokeStyle = color;
    if (o.type === 'region') { for (const p of o.polys) { trace(ctx, p, map); ctx.closePath(); ctx.fill('evenodd'); } continue; }
    if (o.type === 'draw') {
      if (o.ap.round) {
        if (!o.ap.dia) continue;
        ctx.lineWidth = o.ap.dia * map.scale; ctx.lineCap = ctx.lineJoin = 'round';
        const [a, b] = o.path;
        if (o.path.length === 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) fillShape(ctx, { circle: [...a, o.ap.dia / 2] }, map);
        else { trace(ctx, o.path, map); ctx.stroke(); }
      } else {
        const corners = o.ap.shapes.filter(s => s.on).flatMap(s => s.poly || regular(16, s.circle[2], 0).map(q => [q[0] + s.circle[0], q[1] + s.circle[1]]));
        for (let i = 1; i < o.path.length; i++) { trace(ctx, hull([o.path[i - 1], o.path[i]].flatMap(p => corners.map(c => [c[0] + p[0], c[1] + p[1]]))), map); ctx.closePath(); ctx.fill(); }
      }
      continue;
    }
    const f = (x, y) => {
      if (o.lm.includes('X')) x = -x;
      if (o.lm.includes('Y')) y = -y;
      const q = rot(x * o.ls, y * o.ls, o.lr); return map(q[0] + o.at[0], q[1] + o.at[1]);
    };
    f.scale = map.scale * o.ls;
    if (o.ap.shapes.every(s => s.on)) { for (const s of o.ap.shapes) fillShape(ctx, s, f); continue; }
    // A hole inside an aperture must not erase what lies beneath it, so draw it separately first
    let r = 0;
    for (const s of o.ap.shapes) if (s.on) for (const p of s.poly || [[Math.abs(s.circle[0]) + s.circle[2], Math.abs(s.circle[1]) + s.circle[2]]]) r = Math.max(r, Math.hypot(p[0], p[1]));
    const c = map(...o.at), R = Math.ceil(r * f.scale) + 2, ox = Math.floor(c[0]) - R, oy = Math.floor(c[1]) - R;
    const tmp = new OffscreenCanvas(2 * R + 1, 2 * R + 1), t = tmp.getContext('2d'), g = (a, b) => { const q = f(a, b); return [q[0] - ox, q[1] - oy]; };
    g.scale = f.scale; t.fillStyle = color;
    for (const s of o.ap.shapes) { t.globalCompositeOperation = s.on ? 'source-over' : 'destination-out'; fillShape(t, s, g); }
    ctx.drawImage(tmp, ox, oy);
  }
  ctx.globalCompositeOperation = 'source-over';
}
