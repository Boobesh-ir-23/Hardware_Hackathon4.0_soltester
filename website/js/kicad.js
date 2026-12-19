// Reads a KiCad 6-9 board file (.kicad_pcb, S-expression) and works out, per net:
// the pads (absolute position), and the copper area on each layer.
// Format reference: https://dev-docs.kicad.org/en/file-formats/sexpr-pcb and
// https://dev-docs.kicad.org/en/file-formats/sexpr-intro (units mm, coordinates
// relative to the containing object, angles in degrees).
// No DOM use, so it also runs in Node for testing.

export const EPS0_PF_PER_MM = 8.8541878128e-3; // vacuum permittivity, pF/mm

// ---------- S-expression ----------
export function parseSexpr(text) {
  let i = 0;
  const n = text.length;
  const stack = [[]];
  while (i < n) {
    const c = text[i];
    if (c === '(') { stack.push([]); i++; }
    else if (c === ')') { const l = stack.pop(); stack[stack.length - 1].push(l); i++; }
    else if (c === '"') {
      let s = ''; i++;
      while (i < n && text[i] !== '"') { if (text[i] === '\\' && i + 1 < n) { s += text[i + 1]; i += 2; } else s += text[i++]; }
      i++; stack[stack.length - 1].push({ s });
    } else if (c <= ' ') i++;
    else {
      let j = i; while (j < n && text[j] > ' ' && text[j] !== '(' && text[j] !== ')') j++;
      stack[stack.length - 1].push(text.slice(i, j)); i = j;
    }
  }
  if (stack.length !== 1) throw Error('The file is not complete (brackets do not match).');
  return stack[0][0];
}

const head = l => Array.isArray(l) ? l[0] : undefined;
const str = v => (v && typeof v === 'object' && 's' in v) ? v.s : v;
const kids = (l, h) => l.filter(x => head(x) === h);
const kid = (l, h) => l.find(x => head(x) === h);
const num = v => parseFloat(str(v));
const xy = l => [num(l[1]), num(l[2])];

// KiCad Y axis points down; a positive angle turns counter-clockwise on screen.
export function rotate([x, y], deg) {
  if (!deg) return [x, y];
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c + y * s, -x * s + y * c];
}

function cuLayers(list) {
  const out = new Set();
  for (const v of list) {
    const L = str(v);
    if (L === '*.Cu' || L === 'F&B.Cu') { out.add('F.Cu'); out.add('B.Cu'); }
    else if (/\.Cu$/.test(L)) out.add(L);
  }
  return out;
}

// ---------- areas ----------
function padArea(p) {
  const [w, h] = p.size;
  let a;
  switch (p.shape) {
    case 'circle': a = Math.PI * w * w / 4; break;
    case 'oval': { const d = Math.min(w, h); a = d * Math.abs(w - h) + Math.PI * d * d / 4; break; }
    case 'roundrect': { const r = (p.rratio ?? 0.25) * Math.min(w, h); a = w * h - (4 - Math.PI) * r * r; break; }
    default: a = w * h; // rect, trapezoid (approx.), custom (anchor only)
  }
  if (p.drill) a -= Math.PI * p.drill * p.drill / 4;
  return Math.max(a, 0);
}

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(s) / 2;
}

function arcLength(a, m, b) {
  // circle through 3 points
  const ax = a[0], ay = a[1], bx = m[0], by = m[1], cx = b[0], cy = b[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return Math.hypot(cx - ax, cy - ay);
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const t = p => Math.atan2(p[1] - uy, p[0] - ux);
  const norm = x => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const sweepAB = norm(t(b) - t(a)), sweepAM = norm(t(m) - t(a));
  const sweep = sweepAM <= sweepAB ? sweepAB : 2 * Math.PI - sweepAB;
  return r * sweep;
}

// ---------- board ----------
export function readKicadPcb(text) {
  const root = parseSexpr(text);
  if (head(root) !== 'kicad_pcb') throw Error('This is not a KiCad board file (.kicad_pcb).');
  const version = num(kid(root, 'version')?.[1]);

  const netNames = new Map();
  for (const n of kids(root, 'net')) netNames.set(num(n[1]), str(n[2]));
  const netOf = l => { const n = kid(l, 'net'); if (!n) return 0; const id = num(n[1]); if (n[2] !== undefined && !netNames.has(id)) netNames.set(id, str(n[2])); return id; };

  // stackup (optional)
  const stack = { dielectric: [], maskF: null };
  const general = kid(root, 'general');
  const thickness = general && kid(general, 'thickness') ? num(kid(general, 'thickness')[1]) : null;
  const setup = kid(root, 'setup');
  const su = setup && kid(setup, 'stackup');
  if (su) for (const L of kids(su, 'layer')) {
    const type = str(kid(L, 'type')?.[1]) || '';
    const t = kid(L, 'thickness') ? num(kid(L, 'thickness')[1]) : null;
    const er = kid(L, 'epsilon_r') ? num(kid(L, 'epsilon_r')[1]) : null;
    if (/core|prepreg/i.test(type)) stack.dielectric.push({ name: str(L[1]), thickness: t, epsilonR: er, material: str(kid(L, 'material')?.[1]) });
    if (str(L[1]) === 'B.Mask') stack.maskB = { thickness: t, epsilonR: er };
    if (str(L[1]) === 'F.Mask') stack.maskF = { thickness: t, epsilonR: er };
  }

  const nets = new Map(); // id -> {id,name,pads:[],area:{'F.Cu':..,'B.Cu':..},parts:{pads,tracks,vias,zones}}
  const net = id => {
    if (!nets.has(id)) nets.set(id, { id, name: netNames.get(id) ?? `net ${id}`, pads: [], area: {}, parts: { pads: 0, tracks: 0, vias: 0, zones: 0 } });
    return nets.get(id);
  };
  const addArea = (id, layer, a, part) => {
    if (!id) return;
    const N = net(id); N.area[layer] = (N.area[layer] || 0) + a; N.parts[part] += a;
  };

  const pads = [], tracks = [], vias = [], zones = [], edges = [];

  for (const fp of kids(root, 'footprint').concat(kids(root, 'module'))) {
    const at = kid(fp, 'at');
    const fx = num(at[1]), fy = num(at[2]), fa = at[3] !== undefined ? num(at[3]) : 0;
    const fpLayer = str(fp.find(x => head(x) === 'layer')?.[1]);
    let ref = '';
    for (const p of kids(fp, 'property')) if (str(p[1]) === 'Reference') ref = str(p[2]);
    for (const t of kids(fp, 'fp_text')) if (str(t[1]) === 'reference') ref = str(t[2]);
    for (const p of kids(fp, 'pad')) {
      const pat = kid(p, 'at');
      const local = [num(pat[1]), num(pat[2])];
      const [rx, ry] = rotate(local, fa);
      const sizeL = kid(p, 'size');
      const drillL = kid(p, 'drill');
      let drill = 0;
      if (drillL) { const vals = drillL.slice(1).filter(v => !Array.isArray(v) && str(v) !== 'oval').map(num); drill = vals.length ? Math.min(...vals) : 0; }
      const layers = cuLayers((kid(p, 'layers') || []).slice(1));
      const maskList = (kid(p, 'layers') || []).slice(1).map(str);
      const pad = {
        ref, number: str(p[1]), type: str(p[2]), shape: str(p[3]),
        x: fx + rx, y: fy + ry, angle: pat[3] !== undefined ? num(pat[3]) : fa,
        size: [num(sizeL[1]), num(sizeL[2] ?? sizeL[1])], drill,
        rratio: kid(p, 'roundrect_rratio') ? num(kid(p, 'roundrect_rratio')[1]) : undefined,
        layers: [...layers], fpLayer, net: netOf(p),
        topExposed: layers.has('F.Cu') && maskList.some(m => m === '*.Mask' || m === 'F.Mask' || m === 'F&B.Mask'),
      };
      if (pad.type === 'np_thru_hole') continue;
      pad.area = padArea(pad);
      pads.push(pad);
      for (const L of layers) addArea(pad.net, L, pad.area, 'pads');
      if (pad.net) net(pad.net).pads.push(pad);
    }
  }

  for (const s of kids(root, 'segment')) {
    const a = xy(kid(s, 'start')), b = xy(kid(s, 'end')), w = num(kid(s, 'width')[1]), L = str(kid(s, 'layer')[1]), id = netOf(s);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    tracks.push({ a, b, w, layer: L, net: id });
    addArea(id, L, len * w + Math.PI * w * w / 4, 'tracks');
  }
  for (const s of kids(root, 'arc')) {
    const a = xy(kid(s, 'start')), m = xy(kid(s, 'mid')), b = xy(kid(s, 'end')), w = num(kid(s, 'width')[1]), L = str(kid(s, 'layer')[1]), id = netOf(s);
    tracks.push({ a, m, b, w, layer: L, net: id });
    addArea(id, L, arcLength(a, m, b) * w + Math.PI * w * w / 4, 'tracks');
  }
  for (const v of kids(root, 'via')) {
    const p = xy(kid(v, 'at')), size = num(kid(v, 'size')[1]), drill = num(kid(v, 'drill')[1]), id = netOf(v);
    const L = (kid(v, 'layers') || []).slice(1).map(str);
    const span = L.length === 2 && ((L[0] === 'F.Cu' && L[1] === 'B.Cu') || (L[0] === 'B.Cu' && L[1] === 'F.Cu')) ? ['F.Cu', 'B.Cu'] : L;
    vias.push({ x: p[0], y: p[1], size, drill, net: id, layers: span });
    for (const l of span) addArea(id, l, Math.PI * (size * size - drill * drill) / 4, 'vias');
  }
  for (const z of kids(root, 'zone')) {
    const id = netOf(z);
    for (const f of kids(z, 'filled_polygon')) {
      const L = str(kid(f, 'layer')?.[1]);
      const pts = (kid(f, 'pts') || []).filter(q => head(q) === 'xy').map(xy);
      const a = polygonArea(pts);
      zones.push({ net: id, layer: L, pts });
      addArea(id, L, a, 'zones');
    }
  }
  for (const g of root.filter(x => ['gr_line', 'gr_rect', 'gr_arc', 'gr_circle', 'gr_poly'].includes(head(x)))) {
    if (str(kid(g, 'layer')?.[1]) !== 'Edge.Cuts') continue;
    for (const k of ['start', 'end', 'mid', 'center']) { const q = kid(g, k); if (q) edges.push(xy(q)); }
    const pts = kid(g, 'pts'); if (pts) for (const q of pts) if (head(q) === 'xy') edges.push(xy(q));
  }

  const ptsAll = edges.length ? edges : pads.map(p => [p.x, p.y]);
  const bounds = ptsAll.reduce((b, [x, y]) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

  return { version, thickness, stack, nets: [...nets.values()].sort((a, b) => a.name.localeCompare(b.name)), pads, tracks, vias, zones, bounds, fromEdge: edges.length > 0 };
}

// ---------- first-order capacitance estimate ----------
// Model: the board lies face up on a flat metal plate tied to the tester's GND.
// Each copper area is a parallel-plate capacitor to that plate:
//   top copper:    C = eps0 * A / (h/er + g)          (through the board, then the air gap)
//   bottom copper: C = eps0 * A / (tMask/erMask + g)  (through the bottom mask, then the air gap)
// It ignores fringing fields and coupling to neighbouring nets, so it is only a
// starting point: the tester learns real values from a known-good board.
export function estimateNetPf(netObj, p) {
  const aF = netObj.area['F.Cu'] || 0, aB = netObj.area['B.Cu'] || 0;
  const top = EPS0_PF_PER_MM * aF / (p.h / p.er + p.gap);
  const bot = EPS0_PF_PER_MM * aB / (p.maskT / p.maskEr + p.gap);
  return { top, bot, total: top + bot };
}

export function stackDefaults(board) {
  const d = board.stack.dielectric;
  const h = d.length ? d.reduce((s, x) => s + (x.thickness || 0), 0) : (board.thickness || 1.6);
  const er = d.length && d[0].epsilonR ? d[0].epsilonR : null;
  const mask = board.stack.maskB || board.stack.maskF;
  return { h, er, maskT: mask?.thickness ?? null, maskEr: mask?.epsilonR ?? null };
}
