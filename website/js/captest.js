import {rackCorrection,candidates} from './scanplan.js';
import {design,spots} from './controller.js';
import {checkHeight} from './height.js';
import {confirmContact, audit} from './contact.js';
import { unzipSync } from '../vendor/fflate.js';
import { readFiles, buildBoard, PX } from './board.js';
import { BoardView, NEST, strips } from './views.js';
let placeView = null, machineView = null, current = 'board';
const EPS0_PF_PER_MM = 8.8541878128e-3; // vacuum permittivity, pF/mm
import { BridgeMachine } from './textserial.js';
import { fitAffine, localPosition, sensorCal, fitAreaModel, judgeNet, route } from './capmath.js';

const $ = id => document.getElementById(id);
const m = new BridgeMachine();
const S = {
  board: null, file: '', pos: null, busy: false, stopping: false,
  cal: JSON.parse(localStorage.getItem('cap.cal') || '[]'),
  refs: [], fit: null, sel: new Set(), selPad: null,
  results: new Map(), golden: {},
};
const fmt = (v, d = 2) => isFinite(v) ? v.toFixed(d) : '–';
const padKey = p => p.key;
const el = (tag, attrs = {}, ...kids) => { const e = Object.assign(document.createElement(tag), attrs); e.append(...kids); return e; };

// ---------- machine ----------
function show() {
  const c = m.connected;
  $('useSpots').hidden=S.board?.g.key!==design;
  $('retryMissed').disabled=!c || S.busy || !S.pos?.homed || !S.pending?.some(p=>!S.results.get(p.key)?.contact) || !S.results.size;
  $('link').textContent = !c ? 'Machine not connected' : S.busy ? 'Working…' : S.pos?.homed ? 'Connected, homed' : 'Connected, not homed';
  $('connect').textContent = c ? 'Disconnect' : 'Connect machine';
  $('connect').disabled = S.busy;
  for (const e of document.querySelectorAll('#file,input[name=side],#refTable button,#calTable button,#calClear,#tolAbs,#tolPct,#deep,#useSpots,#selAll,#selNone,#netList input,#twoOnly')) e.disabled=S.busy;
  $('stop').disabled = !c || !S.busy;
  const idle = c && !S.busy, homed = idle && S.pos?.homed;
  for (const b of document.querySelectorAll('[data-jog]')) b.disabled = !homed;
  $('home').disabled = !idle; $('probeDown').disabled = !idle; $('probeUp').disabled = !idle;
  $('calRead').disabled = !idle; $('contactCheck').disabled = !homed; $('heightCheck').disabled = !homed;
  $('refAdd').disabled = !homed || !S.selPad;
  $('goPad').disabled = !homed || !S.selPad || !S.fit;
  $('repeat').disabled = !homed || !S.selPad || !S.fit;
  $('run').disabled = !homed || !S.fit || S.fit.fromHolder || !plan().length;
  $('spot').disabled = $('run').disabled;
  $('saveGolden').disabled = S.busy || !canLearn();
  $('csv').disabled = !S.results.size;
  $('pos').textContent = S.pos ? (S.pos.homed ? `X ${fmt(S.pos.x)}  Y ${fmt(S.pos.y)} mm` : 'Not homed') : 'Position unknown';
}
m.addEventListener('change', show);
m.addEventListener('log', () => { const l = $('log'); l.textContent = m.log.slice(-300).join('\n'); l.scrollTop = l.scrollHeight; });

// The firmware only reports where it is when a move ends, so the picture animates the probe along the
// straight line at the cruise speed (700 half steps/s over 72-78 half steps/mm, about 9 mm/s).
const MM_PER_S = 9;
let anim = null;
function tick() {
  if (!anim) return;
  const k = Math.min(1, (performance.now() - anim.t0) / anim.dur), a = anim;
  S.shown = { x: a.from.x + (a.to.x - a.from.x) * k, y: a.from.y + (a.to.y - a.from.y) * k, homed: true };
  draw(); if (k < 1) requestAnimationFrame(tick);
}
async function moveTo(x, y) {
  if (S.pos?.homed) { anim = { from: { x: S.pos.x, y: S.pos.y }, to: { x, y }, t0: performance.now(), dur: 150 + 1000 * Math.max(Math.abs(x - S.pos.x), Math.abs(y - S.pos.y)) / MM_PER_S }; tick(); }
  try { S.pos = await m.goTo(x, y); } finally { anim = null; S.shown = null; draw(); }
  return S.pos;
}
// A manual inspection checkpoint, not a temperature measurement. There is
// no automatic timer resume and Stop cancels a waiting batch.
let allowance=0, releaseInspection=null;
async function inspectBeforeDrop() {
  if (!$('deep').checked || allowance>0) return;
  $('inspection').hidden=false;
  const ok=await new Promise(resolve=>{releaseInspection=resolve;});
  releaseInspection=null;
  $('inspection').hidden=true;
  if(!ok || S.stopping) throw Error('Inspection stop. No further drops requested.');
  const pos=await m.state();
  if(!pos.homed || pos.servo!==40 || !(Math.hypot(S.pos.x-pos.x,S.pos.y-pos.y)<.06))
    throw Error('Position changed during inspection. Verify the fixture and home again.');
  allowance=6;
}
$('continueBatch').onclick=()=>releaseInspection?.(true);
$('endBatch').onclick=()=>releaseInspection?.(false);
async function capHere() {
  await inspectBeforeDrop();
  checkStop();
  if($('deep').checked) allowance--;
  S.probeDown = true; draw();
  try { return await m.capacitance($('deep').checked); } finally { S.probeDown = false; draw(); }
}

const job = f => async () => {
  if (S.busy) return;
  $('checkOut').textContent='';
  allowance=0; S.busy = true; S.stopping = false; $('runNow').textContent = ''; show();
  try { await f(); } catch (e) { $('runNow').textContent = e.message; }
  S.busy = false; S.target = null; show(); draw();
};
$('connect').onclick = job(async () => { if (m.connected) await m.disconnect(); else if (await m.connect()) S.pos = await m.state(); });
$('stop').onclick = () => { S.stopping = true; if(releaseInspection)releaseInspection(false); else m.stop(); };
$('home').onclick = job(async () => { await m.cmd('u'); S.pos = await m.home(); S.learn=[]; S.pending=null; });
$('heightCheck').onclick=job(async()=>{
  const out=$('checkOut');
  const angle=await checkHeight(m,()=>S.stopping,({angle,delta})=>{
    out.textContent='Commanded '+angle+'° · '+Math.round(delta)+' counts from hover';
  });
  out.textContent+=(angle===null?' · No contact detected during slow travel.':' · Signal detected. Verify visually.')+' Lift commanded.';
});
$('contactCheck').onclick = job(async()=>{
  const out=$('checkOut'), vals=[];
  out.textContent='Checking at current XY…';
  const hit=await confirmContact(async()=>{
    checkStop();
    const r=await capHere();
    vals.push(Math.round(r.delta));
    checkStop();
    return r;
  },true);
  out.textContent='X '+fmt(S.pos.x)+' Y '+fmt(S.pos.y)+' mm · '+vals.join(' / ')+' counts · '+
    (hit?'Repeatable contact. Verify the pin visually.':'Unverified. Check centring, vertical reach and the probe lead.');
});
$('probeDown').onclick = job(() => m.cmd('d'));
$('probeUp').onclick = job(() => m.cmd('u'));
for (const b of document.querySelectorAll('[data-jog]')) b.onclick = job(async () => {
  const [dx, dy] = b.dataset.jog.split(',').map(Number), st = +$('step').value;
  await moveTo(S.pos.x + dx * st, S.pos.y + dy * st);
});

// ---------- 1. board (Gerber) ----------
// board.js traces the copper of every layer, joins layers through plated holes,
// and finds the bare pads on the side facing up. Per net it gives:
//   near = copper area (mm2) on the layer lying on the bed, far = all other copper.
let files = null;
async function loadBoard() {
  if (!files) return;
  const side = document.querySelector('input[name=side]:checked').value;
  $('boardInfo').textContent = 'Reading the Gerber files…';
  let g;
  try { g = await buildBoard(files, side); } catch (err) { $('boardInfo').textContent = err.message; S.board = null; renderAll(); return; }
  const seen = new Map();
  const pads = g.pads.map(p => {
    const n = (seen.get(p.name) || 0) + 1; seen.set(p.name, n);
    return { key: n > 1 ? `${p.name} #${n}` : p.name, x: p.u, y: p.v, net: p.net, box: p.box, room: p.room, topExposed: true };
  });
  const nets = g.nets.filter(n => n.pads.length).map(n => ({ id: n.id, name: n.name, near: n.near, far: n.far, pads: pads.filter(p => p.net === n.id) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  S.board = { g, pads, nets, bounds: { x0: 0, y0: 0, x1: g.width, y1: g.height } };
  S.file = `${S.fileName}:${g.key}`;
  $('model').hidden = false;
  const named = nets.filter(n => !/^Net \d+$/.test(n.name)).length;
  $('boardInfo').textContent = `${S.fileName}: board ${fmt(g.width, 1)} × ${fmt(g.height, 1)} mm, ${g.copper.length} copper layer(s), ${g.holes.length} holes, ${nets.length} nets with bare pads, ${pads.length} bare pads on the ${side}. ` +
    (named ? `${named} net names read from the files. ` : 'The files carry no net names, so nets are numbered. ') +
    `Files used: ${g.used.map(u => u.name).join(', ')}.` + (g.warnings.length ? ' Warning: ' + g.warnings.join(' ') : '');
  S.refs = JSON.parse(localStorage.getItem(`cap.refs.${S.file}`) || '[]');
  S.learn = [];
  S.finished=false; S.pending=null;
  loadReference();
  S.results = new Map(); S.selPad = null;
  S.sel = new Set(nets.filter(n => n.pads.length).map(n => n.id));
  refit(); netList(); renderAll(); showPlacement(); $('viewEmpty').hidden = true; $('placeText').hidden = current === 'board';
}
$('file').onchange = async e => {
  const list = [...e.target.files]; if (!list.length) return;
  S.fileName = list.length === 1 ? list[0].name : `${list.length} files`;
  files = await readFiles(list, unzipSync);
  await loadBoard();
};
for (const r of document.querySelectorAll('input[name=side]')) r.onchange = () => loadBoard();
for (const id of ['mH', 'mEr', 'mGap']) $(id).oninput = () => renderAll();
const params = () => ({ h: +$('mH').value, er: +$('mEr').value, gap: +$('mGap').value });
const validParams = p => p.h > 0 && p.er > 0 && p.gap >= 0 && (p.gap > 0 || true);
// Parallel plate to the GND bed: the layer on the bed sees only the gap; the other
// layers see the board (thickness h, permittivity er) plus the gap. Fringing and
// coupling to neighbouring copper are ignored, so this is only a first guess.
const kFar = p => EPS0_PF_PER_MM / (p.h / p.er + p.gap), kNear = p => EPS0_PF_PER_MM / p.gap;
const expected = n => { const p = params(); return validParams(p) && p.gap > 0 ? kFar(p) * n.far + kNear(p) * n.near : NaN; };

// ---------- 2. sensor calibration ----------
$('calRead').onclick = job(async () => {
  const pf = +$('calPf').value;
  if (!(pf >= 0)) throw Error('Type the capacitor value in pF first.');
  const r = await m.raw();
  if (r.frozen) throw Error('The reading did not change at all: the sensor is stuck. Check the probe is not touching GND directly, then press RESET.');
  S.cal.push({ pf, raw: r.mean, sd: r.sd }); localStorage.setItem('cap.cal', JSON.stringify(S.cal)); renderCal();
});
$('calClear').onclick = () => { S.cal = []; localStorage.setItem('cap.cal', '[]'); renderCal(); };
const cal = () => sensorCal(S.cal);
function referenceKey() {
  return ($('deep').checked?'cap.verified90.':'cap.verified2.')+S.file+'.'+(cal()?.countsPerPf ?? 'counts');
}
function loadReference() {
  S.golden=JSON.parse(localStorage.getItem(referenceKey()) || '{}');
}
$('deep').onchange=()=>{
  $('deepNote').hidden=!$('deep').checked;
  S.pending=null; S.learn=[]; S.finished=false; S.results.clear();
  if (S.file) loadReference();
  renderAll();
};
$('useSpots').onclick=()=>{
  if(S.busy || S.board?.g.key!==design) return;
  if(S.refs.length && !confirm('Replace the current line-up with six measured contact locations?'))return;
  S.refs=spots.map(({key,board,machine})=>({key,board,machine}));
  S.pending=null; S.finished=false; S.results.clear(); S.learn=[];
  refit(); renderAll();
};
function renderCal() {
  if (S.file) loadReference();
  S.results.clear(); S.finished=false; show(); draw();
  $('calTable').tBodies[0].replaceChildren(...S.cal.map((c, i) => el('tr', {}, el('td', { className: 'num', textContent: fmt(c.pf, 1) }), el('td', { className: 'num', textContent: fmt(c.raw, 1) }), el('td', { className: 'num', textContent: fmt(c.sd, 1) }),
    el('td', {}, el('button', { type: 'button', className: 'text', textContent: 'remove', onclick: () => { S.cal.splice(i, 1); localStorage.setItem('cap.cal', JSON.stringify(S.cal)); renderCal(); } })))));
  const c = cal(), out = $('calOut');
  if (!c) { out.replaceChildren(el('dt', { textContent: 'Result' }), el('dd', { textContent: S.cal.length < 2 ? 'Needs 2+ different values (4+ to trust it).' : 'Counts did not rise with capacitance. Check the wiring.' })); return renderResults(); }
  const rows = [['Counts per pF', fmt(c.countsPerPf, 1)], ['Probe + cable (fixed)', `${fmt(c.fixedPf, 1)} pF`], ['Straight-line fit R²', fmt(c.r2, 4)], ['Fit error', `${fmt(c.fitErrPf, 2)} pF`], ['Noise of one reading', `${fmt(c.noisePf, 3)} pF`], ['Smallest change you can trust (3× noise)', `${fmt(3 * c.noisePf, 2)} pF`]];
  if (c.n < 4) rows.push(['Warning', 'Fewer than 4 values: the fit cannot be checked.']);
  out.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
  renderResults();
}

// ---------- 3. alignment ----------
// Where each pad should be, from the 3D model of the machine (views.js MachineView.pose and set):
// the board sits in the back right corner of the holder (CAD x = NEST.width/2 - W + u, y = 41.2 - v),
// the probe tip is at CAD x = 50 - machine X and at CAD y = -9 on a bed moved by (machine Y - 50).
// So machine X = W - 0.2 - u and machine Y = v - 0.2. Only a first guess until 3 pads are lined up.
const TIP_Y = -9, NEST_BACK = 41.2;
function holderFit() {
  const g = S.board?.g; if (!g) return null;
  const at = (u, v) => ({ board: [u, v], machine: [50 - (NEST.width / 2 - g.width + u), 50 + TIP_Y - (NEST_BACK - v)] });
  return Object.assign(fitAffine([at(0, 0), at(g.width, 0), at(0, g.height)]), { fromHolder: true });
}
function refit() {
  S.fit = fitAffine(S.refs) || holderFit();
  S.rowProfile=S.board?.g.key===design && S.refs.length===spots.length &&
    spots.every(a=>S.refs.some(b=>a.key===b.key && a.machine.every((v,i)=>v===b.machine[i])));
  if (S.file) localStorage.setItem(`cap.refs.${S.file}`, JSON.stringify(S.refs));
  $('refTable').tBodies[0].replaceChildren(...S.refs.map((r, i) => el('tr', {}, el('td', { textContent: r.key }), el('td', { className: 'num', textContent: `${fmt(r.board[0])}, ${fmt(r.board[1])}` }), el('td', { className: 'num', textContent: `${fmt(r.machine[0])}, ${fmt(r.machine[1])}` }),
    el('td', { className: 'num', textContent: S.fit && S.fit.dof > 0 ? `${fmt(S.fit.residuals[i])} mm` : '' }),
    el('td', {}, el('button', { type: 'button', className: 'text', textContent: 'remove', onclick: () => { S.refs.splice(i, 1); S.learn = []; S.results.clear(); refit(); renderResults(); show(); draw(); } })))));
  const f = S.fit, out = $('fitOut');
  if (!f) { out.replaceChildren(el('dt', { textContent: 'Status' }), el('dd', { textContent: `${S.refs.length} of 3 pads saved. Pick 3 pads far apart (not in a line).` })); return; }
  if (f.fromHolder) { out.replaceChildren(el('dt', { textContent: 'Now using' }), el('dd', { textContent: `Where the holder should put each pad (from the 3D model, not checked on the real machine yet). ${S.refs.length} of 3 pads lined up. Select a pad, press "Go to this pad", then jog until the tip is exactly on it and save it.` })); return; }
  const warn = [];
  if (Math.abs(f.scaleU - 1) > 0.03 || Math.abs(f.scaleV - 1) > 0.03) warn.push('Scale is more than 3% from 1.00: check the steps/mm calibration or the pad you picked.');
  if (f.skew > 2) warn.push('The axes are not square (skew over 2°): check the pads you picked.');
  if (f.dof > 0 && f.rms > 0.3) warn.push(f.rms > 1 ? 'Pads miss by over 1 mm on average: re-check one of them.' : 'Pads miss by over 0.3 mm on average (the machine is not perfectly square). Verify contact before running.');
  const rows = [['Scale X / Y', `${fmt(f.scaleU, 3)} / ${fmt(f.scaleV, 3)}`], ['Rotation', `${fmt(f.rotation, 2)}°`], ['Mirrored', f.mirrored ? 'yes' : 'no'], ['Axes skew', `${fmt(f.skew, 2)}°`],
    ['Check', f.dof > 0 ? `${f.dof} extra pad(s), average miss ${fmt(f.rms)} mm` : 'Add a 4th pad to check the fit (Go to this pad, then save it).'], ...warn.map(w => ['Warning', w])];
  out.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}
$('refAdd').onclick = () => {
  const p = S.selPad; if (!p || !S.pos?.homed) return;
  S.refs = S.refs.filter(r => r.key !== p.key);
  S.refs.push({ key: p.key, board: [p.x, p.y], machine: [S.pos.x, S.pos.y] });
  S.pending=null; S.learn = []; S.results.clear(); refit(); renderResults(); show(); draw();
};
function toMachine(p) {
  const [x,y]=localPosition(S.fit,S.refs,[p.x,p.y]);
  return [x+(S.rowProfile && $('deep').checked ? rackCorrection(x,p.y) : 0),y];
}
const X_MAX = 93, Y_MAX = 100;               // travel of the user's firmware
const reachable = p => { const [x, y] = toMachine(p); return x >= 0 && x <= X_MAX && y >= 0 && y <= Y_MAX; };
$('goPad').onclick = job(async () => { const [x, y] = toMachine(S.selPad); S.target = S.selPad; await moveTo(x, y); });

// ---------- 4. choose nets ----------
function netList() {
  const b = S.board; if (!b) return;
  $('netList').replaceChildren(...b.nets.map(n => {
    const top = n.pads.length;
    const cb = el('input', { type: 'checkbox', checked: S.sel.has(n.id), disabled: !top, onchange: () => { cb.checked ? S.sel.add(n.id) : S.sel.delete(n.id); renderAll(); } });
    return el('label', {}, cb, n.name, el('small', { textContent: `${top} pad${top === 1 ? '' : 's'}` }));
  }));
}
$('selAll').onclick = () => { if (!S.board) return; S.sel = new Set(S.board.nets.filter(n => n.pads.length).map(n => n.id)); netList(); renderAll(); };
$('selNone').onclick = () => { S.sel = new Set(); netList(); renderAll(); };
$('twoOnly').onchange = () => renderAll();
function plan() {
  if (!S.board) return [];
  const out = [];
  for (const n of S.board.nets) {
    if (!S.sel.has(n.id)) continue;
    let ps = n.pads.filter(p => p.topExposed);
    if ($('twoOnly').checked && ps.length > 2) {
      let best = [ps[0], ps[1]], bd = -1;
      for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) { const d = Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y); if (d > bd) { bd = d; best = [ps[i], ps[j]]; } }
      ps = best;
    }
    out.push(...ps);
  }
  return out;
}

// ---------- 5. measure ----------
// Keep drift local to the current scan. Old offsets can be wrong after homing.
const STEP=0.4, R_FIRST=1.2, R_MAX=2.0, MARGIN=0.6;
const LEARN_RANGE=12, LEARN_AGE=15;
function learnedAt(p) {
  let wx = 0, wy = 0, w = 0; const now = S.learn.length;
  S.learn.forEach((l, i) => {
    const d = Math.hypot(l.b[0] - p.x, l.b[1] - p.y); if (d > LEARN_RANGE) return;
    const k = 1 / (d * d + 4) * Math.exp(-(now - 1 - i) / LEARN_AGE); wx += k * l.off[0]; wy += k * l.off[1]; w += k;
  });
  if (w) return [wx / w, wy / w];
  const last = S.learn[S.learn.length - 1]; return last ? last.off.map(v=>Math.max(-0.6,Math.min(0.6,v))) : [0, 0];   // nothing near: the latest correction anywhere
}
const SPIRAL = (() => {
  const n = Math.ceil(R_MAX / STEP), pts = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const d = Math.hypot(i, j) * STEP; if (d <= R_MAX + 1e-9) pts.push([i * STEP, j * STEP, d]); }
  return pts.sort((a, b) => a[2] - b[2] || Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
})();
S.learn = [];
// machine offset -> board offset (inverse of the fit's linear part)
function boardOffset([ox, oy]) { const [[a, b], [d, e]] = S.fit.m, det = a * e - b * d; return [(e * ox - b * oy) / det, (-d * ox + a * oy) / det]; }
const boxDist = (q, [x, y, w, h]) => Math.hypot(Math.max(x - q[0], 0, q[0] - x - w), Math.max(y - q[1], 0, q[1] - y - h));
// Is board point q closer to pad p than to every other pad?
function inOwnArea(p, q) {
  const mine = boxDist(q, p.box);
  return !S.board.pads.some(o => o !== p && Math.abs(o.x - p.x) < 8 && Math.abs(o.y - p.y) < 8 && boxDist(q, o.box) < mine + MARGIN);
}
function checkStop() {
  if (S.stopping) throw Error('Stopped.');
}
async function verifiedMove(x,y) {
  checkStop();
  const pos=await moveTo(x,y);
  checkStop();
  if (!pos.homed || pos.servo!==40 || !(Math.hypot(pos.x-x,pos.y-y)<0.06))
    throw Error('Unexpected controller position or probe height. Check the machine and home again.');
}
async function measurePad(p, radius = R_FIRST) {
  const [fx,fy]=toMachine(p);
  const anchor=S.refs.some(r=>r.key===p.key);
  let pre=anchor && radius===R_FIRST ? [0,0] : learnedAt(p);
  S.target=p;
  // Live camera (js/livecam.js): lower, look where the tip really is, lift, correct. Null = camera not usable.
  const approach=async(x,y)=>{
    const ax=x>1.5 && S.pos.x>x-0.6 ? x-0.6 : x, ay=y>1.5 && S.pos.y>y-0.6 ? y-0.6 : y;
    if (ax!==x || ay!==y) await verifiedMove(ax,ay);
    await verifiedMove(x,y);
  };
  const cam=radius===R_FIRST && window.liveCam?.ready() ? await window.liveCam.guide(p,{start:[fx+pre[0],fy+pre[1]],move:approach,cmd:t=>{checkStop();return m.cmd(t);},fit:S.fit,note:t=>{m.log.push(t);m.dispatchEvent(new Event('log'));}}) : null;
  if (cam) pre=[pre[0]+cam[0],pre[1]+cam[1]];
  let tried=0, last=null;
  const deep=$('deep').checked;
  const history=S.attempts?.get(p.key) || [];
  S.attempts?.set(p.key,history);
  const drop=async()=>{
    checkStop();
    last=await capHere();
    window.dispatchEvent(new CustomEvent('probe-sample',{detail:{key:p.key,x:S.pos.x,y:S.pos.y,...last}}));
    checkStop();
    tried++;
    return last;
  };
  for (const [dx,dy,d] of deep ? candidates(pre,history) : SPIRAL) {
    if(deep && tried>=(radius===R_FIRST?1:4)) break;
    if (d>radius || tried >= (radius===R_FIRST ? 11 : 24)) break;
    if (!deep && radius===R_MAX && d>0 && d<0.8 && !S.learn.length) continue;
    const off=[pre[0]+dx,pre[1]+dy], x=fx+off[0], y=fy+off[1];
    if (x<0 || y<0 || x>X_MAX || y>Y_MAX) continue;
    // Guard the accumulated correction as well as the local search displacement.
    // A camera correction is measured, not guessed, so only the local search step is guarded then.
    if (![...(cam?[]:[off]),[dx,dy]].every(v=>{
      const [u,w]=boardOffset(v);
      return inOwnArea(p,[p.x+u,p.y+w]);
    })) continue;
    await inspectBeforeDrop();
    try {
      // Take up rack play from the same direction on each axis after reversals.
      const ax=x>1.5 && S.pos.x>x-0.6 ? x-0.6 : x;
      const ay=y>1.5 && S.pos.y>y-0.6 ? y-0.6 : y;
      if (ax!==x || ay!==y) await verifiedMove(ax,ay);
      await verifiedMove(x,y);
    } catch(e) {
      if (/out of range|Below switch/i.test(e.message)) continue;
      throw e;
    }
    if(deep)history.push(off);
    const hit=await confirmContact(drop,!deep && tried===0 && radius===R_MAX);
    if (!hit) continue;
    const packed=pack(hit), ref=S.golden[p.key];
    // Never steer neighbouring pads with a large deviation from the reference.
    const known=S.board.g.key===design ? spots.find(r=>r.key===p.key)?.counts : null;
    if ((!known || Math.abs(hit.delta-known)<=0.3*known) && (ref===undefined || Math.abs(packed.pf-ref)<=0.3*ref)) {
      S.drift=off.map((v,i)=>pre[i]+Math.max(-0.6,Math.min(0.6,v-pre[i])));
      S.learn.push({b:[p.x,p.y],off:S.drift,key:p.key});
    }
    return {...packed,contact:true,offset:off,tries:tried,repeats:hit.repeats,xy:[x,y],camera:!!cam};
  }
  return {...(last?pack(last):{}),pf:NaN,unit:cal()?'pF':'counts',contact:false,tries:tried};
}
function pack(r) {
  const c = cal();
  return { delta: r.delta, hover: r.hover, touch: r.touch, sdCounts: Math.hypot(r.hoverSd, r.touchSd), pf: c ? r.delta / c.countsPerPf : r.delta, unit: c ? 'pF' : 'counts' };
}
S.drift = [0, 0];
const driftText = () => `${S.learn.length} learned spots, last correction ${fmt(S.drift[0], 1)}, ${fmt(S.drift[1], 1)} mm`;
$('repeat').onclick = job(async () => {
  S.attempts=null;
  const p = S.selPad, vals = [];
  for (let i = 0; i < 10 && !S.stopping; i++) { $('runNow').textContent = `Reading ${p.key}: ${i + 1} of 10`; vals.push(await measurePad(p)); }
  const use = vals.filter(v=>v.contact).map(v => v.pf), unit = vals[0]?.unit || 'counts';
  if (use.length<2) throw Error('Too few verified contacts to estimate repeatability.');
  const mean = use.reduce((s, v) => s + v, 0) / use.length, sd = Math.sqrt(use.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, use.length - 1));
  $('repeatOut').textContent = `${p.key}: mean ${fmt(mean, 3)} ${unit}, spread (SD) ${fmt(sd, 3)} ${unit} over ${use.length} verified contacts in ${vals.length} trials. Suggested ± ${unit}: ${fmt(3 * sd, 2)}.`;
  $('tolAbs').value = Math.max(unit === 'pF' ? 0.05 : 1, +(3 * sd).toFixed(2));
});
async function runPads(list, what, retry=false) {
  if($('deep').checked && !(await m.cmd('features',5000)).includes('CAP90 v1'))
    throw Error('Install Firmware-CapTest for supervised −90° measurements.');
  if (!retry) {
    S.results.clear(); S.order=0; S.learn=[]; S.drift=[0,0]; S.pending=list; S.attempts=new Map();
  }
  S.finished=false;
  renderResults();
  const pts = route(list.map(p => { const [mx, my] = toMachine(p); return Object.assign(p, { mx, my }); }), [S.pos.x, S.pos.y]);
  $('prog').hidden = false; $('prog').max = pts.length; $('prog').value = 0;
  const skipped = [], missed = [];
  const one = async (p, i, radius, pass) => {
    $('runNow').textContent = `${what} ${pass}${i + 1} of ${pts.length}: ${p.key} (${S.board.nets.find(n => n.id === p.net).name}) — ${driftText()}`;
    try {
      const r=await measurePad(p,radius), prior=S.results.get(p.key);
      const row={...r,tries:(prior?.tries||0)+r.tries,net:p.net,order:prior?.order?? ++S.order};
      S.results.set(p.key,row);
      window.dispatchEvent(new CustomEvent('probe-result',{detail:{key:p.key,...row}}));
      return r;
    }
    catch (e) { if (/out of range|Below switch/i.test(e.message)) { skipped.push(p.key); return null; } throw e; }
  };
  let misses=0;
  for (const [i, p] of pts.entries()) {
    if (S.stopping) throw Error('Stopped.');
    const r = await one(p, i, R_FIRST, 'pad ');
    if (r && !r.contact) missed.push(p);
    $('prog').value = i + 1; renderResults(); draw();
    misses=r?.contact ? 0 : misses+1;
    if (misses>=3) throw Error('Three consecutive unverified pads. Check tip height and line-up before retrying.');
  }
  // Second chance for misses, with the drift learned since and a wider search.
  const still = [];
  for (const [i, p] of missed.entries()) {
    if (S.stopping) throw Error('Stopped.');
    const r = await one(p, i, R_MAX, 'second look ');
    if (r && !r.contact) still.push(p.key);
    renderResults(); draw();
    misses=r?.contact ? 0 : misses+1;
    if (misses>=3) throw Error('Three consecutive unverified pads. Check tip height and line-up before retrying.');
  }
  checkStop(); S.finished=true; renderResults();
  $('runNow').textContent = `Done: ${pts.length - skipped.length} pads measured, ${pts.length - skipped.length - still.length} touched copper (${driftText()}).` +
    (skipped.length ? ` Out of reach, skipped: ${skipped.join(', ')}.` : '') +
    (still.length ? ` No repeatable contact on second look: ${still.join(', ')}. Check alignment and height.` : '');
}
S.order = 0;
$('retryMissed').onclick=job(()=>runPads(S.pending.filter(p=>!S.results.get(p.key)?.contact),'Retry',true));
$('run').onclick = job(() => runPads(plan(), 'Pad'));
$('spot').onclick = job(() => {
  const all = plan().filter(reachable), n = Math.min(all.length, Math.max(1, +$('spotN').value || 10));
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return runPads(all.slice(0, n), 'Spot check');
});

function canLearn() {
  if (S.verdicts && [...S.verdicts.values()].some(v=>/review|open|short/.test(v))) return false;
  if (!S.finished || !S.board || !S.board.pads.every(p=>{
    const r=S.results.get(p.key);
    return r?.contact && Number.isFinite(r.pf) && r.repeats?.length===2 &&
      r.repeats.every(v=>Number.isFinite(v) && v>=800) &&
      Math.min(...r.repeats)>=0.8*Math.max(...r.repeats);
  })) return false;
  if ($('deep').checked && S.board.g.key===design) {
    if (S.board.pads.length!==73 || S.results.size!==73 || S.board.nets.length!==28) return false;
    for(const r of spots) {
      const delta=S.results.get(r.key)?.delta;
      if(!(Math.abs(delta-r.counts)<=0.3*r.counts)) return false;
    }
  }
  return S.board.nets.every(n=>{
    const vals=n.pads.map(p=>S.results.get(p.key).delta);
    return Math.min(...vals)>=0.7*Math.max(...vals);
  });
}
$('saveGolden').onclick = () => {
  if (!canLearn() || !confirm('Replace the reference with this complete known-good board? Verify alignment and board identity first.')) return;
  S.golden=Object.fromEntries([...S.results].map(([k,r])=>[k,r.pf]));
  localStorage.setItem(referenceKey(),JSON.stringify(S.golden));
  draw();
  renderResults();
};
$('csv').onclick = () => {
  const rows = [['net', 'pad', 'drop_deg', 'board_u_mm', 'board_v_mm', 'delta_counts', 'hover_counts', 'touch_counts', 'noise_counts', 'measured', 'good_board', 'unit', 'expected_pF', 'copper_contact', 'search_dx_mm', 'search_dy_mm','drop1_counts','drop2_counts','machine_x','machine_y']];
  for (const [k, r] of S.results) { const p = S.board.pads.find(q => q.key === k), n = S.board.nets.find(q => q.id === r.net); rows.push([n.name, k, $('deep').checked?-90:-79, p.x, p.y, r.delta, r.hover, r.touch, r.sdCounts, r.contact?r.pf:'', S.golden[k] ?? '', r.unit, Number.isFinite(expected(n))?expected(n):'', r.contact === false ? 'no' : 'yes', r.offset?.[0] ?? 0, r.offset?.[1] ?? 0,...(r.repeats||['','']),...(r.xy||['',''])]); }
  const a = el('a', { href: URL.createObjectURL(new Blob([rows.map(r => r.map(v => typeof v === 'number' ? +v.toFixed(4) : `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' })), download: `captest-${S.fileName.replace(/\.zip$/i, '')}-${new Date().toISOString().slice(0, 16).replace(/:/g, '-')}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

function renderResults() {
  const b = S.board; if (!b) return;
  const unit = cal() ? 'pF' : 'counts';
  const tol = { pct: +$('tolPct').value, abs: +$('tolAbs').value, unit };
  if ($('unitTol').textContent !== unit) {            // unit changed: swap to a sensible default tolerance
    if (unit === 'counts' && +$('tolAbs').value === 0.5) { $('tolAbs').value = 10; tol.abs = 10; }
    if (unit === 'pF' && +$('tolAbs').value === 10) { $('tolAbs').value = 0.5; tol.abs = 0.5; }
  }
  for (const id of ['unitTol', 'unitMeas']) $(id).textContent = unit;
  const nets = b.nets.filter(n => S.sel.has(n.id) || n.pads.some(p => S.results.has(p.key)));
  const per = nets.map(n=>audit(n,S.results,S.golden,tol,judgeNet));
  const pairs=per.flatMap(a=>a.pairs);
  $('pairInfo').textContent=`${pairs.filter(row=>row[3]!=='Unknown').length} of ${pairs.length} same-net pairs compared`;
  $('pairTable').tBodies[0].replaceChildren(...pairs.map(row=>el('tr',{},...row.map(textContent=>el('td',{textContent})))));
  const high=per.filter(a=>a.j.verdict==='short');
  const complete=per.filter(a=>a.readings.length===a.n.pads.length);
  const widespread=complete.length>=5 && complete.filter(a=>/open|short/.test(a.j.verdict)).length>complete.length/2;
  if (widespread) {
    for (const a of complete) {
      a.j.verdict='review';
      a.j.notes.unshift('Widespread deviations. Verify bed, probe and reference before attributing faults.');
    }
  }
  S.verdicts=new Map(per.map(a=>[a.n.id,a.j.verdict]));
  for (const a of widespread ? [] : high) {
    const matches=high.filter(b=>a!==b && Math.abs(a.j.median-b.j.median)<=0.1*Math.max(a.j.median,b.j.median));
    if (matches.length) a.j.notes.push('Check for a bridge to '+matches.map(b=>b.n.name).join(', '));
  }
  const fit = unit !== 'pF' ? null : fitAreaModel(per.filter(x => isFinite(x.j.median)).map(x => ({ pf: x.j.median, aF: x.n.far, aB: x.n.near })));
  const p = params();
  const theory = validParams(p) && p.gap > 0 ? `${fmt(1000 * kFar(p), 2)} and ${fmt(1000 * kNear(p), 2)} fF/mm²` : '– (fill in the inputs in step 1)';
  $('modelFit').textContent = fit
    ? `Learned from ${fit.n} measured nets: ${fmt(fit.kF * 1000, 2)} fF/mm² for copper on the upper layer(s), ${fmt(fit.kB * 1000, 2)} fF/mm² for copper lying on the bed${fit.twoParam ? '' : ' (one shared value: needs 4+ nets to separate them)'}; R² = ${fmt(fit.r2, 3)}. Parallel-plate theory with your inputs: ${theory}.`
    : unit !== 'pF' ? 'No sensor calibration: results are in raw counts. Comparisons use counts (pads compared with each other and with a learned good board). Calibrate with known capacitors to get pF and the expected values.' : 'After 2+ nets are measured, the real pF per mm² of copper is learned here and compared with theory.';
  $('results').tBodies[0].replaceChildren(...per.map(({ n, readings, j }) => {
    const v = j.verdict, cls = v === 'pass' ? 'pass' : v === 'untested' || v === 'recorded' ? 'muted' : 'fail';
    const label = { review: 'Check setup', incomplete: 'Incomplete', pass: 'Consistent', untested: 'Not tested', recorded: 'Recorded', open: 'Open?', short: 'Short?', 'open+short': 'Open + short?' }[v];
    const fitted = fit ? fit.kF * n.far + fit.kB * n.near : NaN;
    return el('tr', {}, el('td', { textContent: n.name }), el('td', { className: cls, textContent: label }), el('td', { className: 'num', textContent: `${readings.length}/${n.pads.length}` }),
      el('td', { className: 'num', textContent: fmt(j.median) }), el('td', { className: 'num', textContent: unit === 'pF' ? fmt(expected(n)) : '–' }), el('td', { className: 'num', textContent: unit === 'pF' ? fmt(fitted) : '–' }),
      el('td', { className: 'small', textContent: j.notes.join('; ') }));
  }));
  const rows = [...S.results.entries()].sort((x, y) => (x[1].order ?? 1e9) - (y[1].order ?? 1e9));
  $('padReadings').tBodies[0].replaceChildren(...rows.map(([k, r]) => {
    const n = b.nets.find(q => q.id === r.net);
    return el('tr', {}, el('td', { className: 'num', textContent: r.order ?? '' }), el('td', { textContent: k }), el('td', { textContent: n?.name ?? '' }),
      el('td', { className: 'num', textContent: fmt(r.pf, unit === 'pF' ? 2 : 0) }), el('td', { className: 'num', textContent: fmt(r.hover, 0) }), el('td', { className: 'num', textContent: fmt(r.touch, 0) }),
      el('td', { className: r.contact === false ? 'fail' : '', textContent: (r.contact === false ? 'unverified — retry' : r.offset && (r.offset[0] || r.offset[1]) ? `found ${fmt(r.offset[0], 1)}, ${fmt(r.offset[1], 1)} mm away` : 'repeat verified') + (r.tries ? ` (${r.tries} tries)` : '') }));
  }));
  $('padReadingsInfo').textContent = rows.length ? `${rows.length} pads measured. Values are probe-down minus probe-up (${unit}).` : '';
  $('learnStatus').textContent=S.finished && !canLearn() ? 'Learning blocked. Check coverage, repeatability, six anchor readings and same-net differences (maximum 30% of the higher reading).' : '';
  const g = Object.keys(S.golden).length;
  $('saveGolden').disabled=S.busy || !canLearn();
  $('goldenInfo').textContent = g ? `Good board learned: ${g} pads. New boards are compared with it (± tolerance above).` : 'No good board learned yet. Each net is only checked against itself (all its pads must read the same).';
}

// ---------- picture ----------
const cv = $('board'), ctx = cv.getContext('2d');
let view = null;
function draw() {
  const P = S.shown || S.pos;
  if (machineView && P?.homed) machineView.pose({ x: P.x, y: P.y, z: S.probeDown ? 8 : 0 });
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  const b = S.board; if (!b) { ctx.fillStyle = '#55635c'; ctx.font = `${15 * dpr}px Segoe UI`; ctx.fillText('Choose the Gerber files to see the board.', 20 * dpr, 30 * dpr); return; }
  const bw = b.bounds.x1, bh = b.bounds.y1, pad = 20 * dpr;
  const s = Math.min((cv.width - 2 * pad) / bw, (cv.height - 2 * pad) / bh);
  view = { s, ox: pad + ((cv.width - 2 * pad) - bw * s) / 2, oy: pad + ((cv.height - 2 * pad) - bh * s) / 2, dpr };
  ctx.setTransform(s, 0, 0, s, view.ox, view.oy);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(b.g.image, -1 / PX, -1 / PX, b.g.w / PX, b.g.h / PX);
  const verdictOf=S.verdicts || new Map();
  for (const p of b.pads) {
    const res = S.results.get(p.key), v = verdictOf.get(p.net), sel = S.sel.has(p.net);
    const color = res ? (v === 'pass' ? '#2e9e5b' : /open|short/.test(v) ? '#d8432f' : '#d8b862') : sel ? '#f0cf6a' : null;
    if (color) { ctx.fillStyle = color; ctx.globalAlpha = res ? 0.9 : 0.55; ctx.fillRect(...p.box); ctx.globalAlpha = 1; }
    ctx.fillStyle = '#16211c'; ctx.beginPath(); ctx.arc(p.x, p.y, 0.25, 0, 7); ctx.fill();   // aim point
    if (S.fit && !reachable(p)) { ctx.strokeStyle = '#7a7a7a'; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.moveTo(p.box[0], p.box[1]); ctx.lineTo(p.box[0] + p.box[2], p.box[1] + p.box[3]); ctx.moveTo(p.box[0] + p.box[2], p.box[1]); ctx.lineTo(p.box[0], p.box[1] + p.box[3]); ctx.stroke(); }
  }
  ctx.lineWidth = 2 / s * dpr;
  S.refs.forEach((r, i) => { ctx.strokeStyle = '#2f74c0'; ctx.beginPath(); ctx.arc(r.board[0], r.board[1], 2.2, 0, 7); ctx.stroke(); ctx.fillStyle = '#2f74c0'; ctx.font = `${12 * dpr / s}px Segoe UI`; ctx.fillText(String(i + 1), r.board[0] + 2.4, r.board[1] - 2.4); });
  if (S.selPad) { const [x, y, w, h] = S.selPad.box; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 / s * dpr; ctx.strokeRect(x - .3, y - .3, w + .6, h + .6); }
  if (S.target) {                                       // pad being tested now
    const t = S.target, [x, y, w, h] = t.box, net = b.nets.find(n => n.id === t.net);
    ctx.strokeStyle = '#ff8a00'; ctx.lineWidth = 4 / s * dpr; ctx.strokeRect(x - .6, y - .6, w + 1.2, h + 1.2);
    ctx.beginPath(); ctx.arc(t.x, t.y, Math.max(w, h) / 2 + 1.6, 0, 7); ctx.stroke();
    const label = `${t.key} · ${net?.name ?? ''}`;
    ctx.font = `bold ${13 * dpr / s}px Segoe UI`; const tw = ctx.measureText(label).width, lx = Math.min(Math.max(t.x - tw / 2, 0.5), bw - tw - 0.5), ly = t.y - Math.max(w, h) / 2 - 2.6;
    ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(lx - 0.6, ly - 13 * dpr / s, tw + 1.2, 16 * dpr / s);
    ctx.fillStyle = '#ffb04d'; ctx.fillText(label, lx, ly);
  }
  if (S.fit && P?.homed) {                              // probe tip, from the machine position
    const [[a, bb, c], [d, e, f]] = S.fit.m, det = a * e - bb * d;
    if (Math.abs(det) > 1e-9) {
      let [u,v]=boardOffset([P.x-c,P.y-f]);
      for (let i=0;i<3;i++) {
        const [mx,my]=toMachine({x:u,y:v});
        const [du,dv]=boardOffset([P.x-mx,P.y-my]);
        u+=du; v+=dv;
      }
      ctx.strokeStyle = '#ff3b8d'; ctx.lineWidth = 2 / s * dpr; ctx.beginPath(); ctx.moveTo(u - 3, v); ctx.lineTo(u + 3, v); ctx.moveTo(u, v - 3); ctx.lineTo(u, v + 3); ctx.stroke();
      ctx.beginPath(); ctx.arc(u, v, 1.2, 0, 7);
      if (S.probeDown) { ctx.fillStyle = '#ff3b8d'; ctx.fill(); } else ctx.stroke();
    }
  }
}
cv.onclick = e => {
  const b = S.board; if (!b || !view) return;
  const r = cv.getBoundingClientRect(), x = ((e.clientX - r.left) * view.dpr - view.ox) / view.s, y = ((e.clientY - r.top) * view.dpr - view.oy) / view.s;
  const inBox = p => x >= p.box[0] && x <= p.box[0] + p.box[2] && y >= p.box[1] && y <= p.box[1] + p.box[3];
  let best = b.pads.find(inBox), bd = 0;
  if (!best) { bd = Infinity; for (const p of b.pads) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } } }
  if (!best || bd > 3) return;
  S.selPad = best;
  const n = b.nets.find(q => q.id === best.net), res = S.results.get(best.key);
  $('selPad').textContent = `Selected ${best.key} — net ${n?.name ?? 'none'} (${n?.pads.length ?? 0} pads) — board ${fmt(best.x)}, ${fmt(best.y)} mm from the top-left corner${S.fit ? ` — machine ${toMachine(best).map(v => fmt(v)).join(', ')} mm` : ''}${res ? ` — measured ${fmt(res.pf)} ${res.unit} (${fmt(res.delta, 1)} counts)` : ''}`;
  show(); draw();
};
function renderAll() { renderResults(); show(); draw(); $('planInfo').textContent = S.board ? `${plan().length} pads to measure.` : ''; }
new ResizeObserver(draw).observe(cv);
for (const id of ['tolPct', 'tolAbs']) $(id).oninput = () => { renderResults(); draw(); };
renderCal(); renderAll();

// ---------- placement views (same holder and strips as the main tester) ----------

async function showPlacement() {
  const g = S.board?.g;
  const t = $('placeText');
  if (!g) { t.replaceChildren(); return; }
  if (!placeView) { placeView = new BoardView($('place')); placeView.mode = 'place'; }
  placeView.set(g);
  if (machineView) machineView.set(g);
  const fits = g.width <= NEST.width && g.height <= NEST.height;
  const side = strips(NEST.width - g.width), front = strips(NEST.height - g.height), list = s => s.use.map(n => `${n} mm`).join(' + ');
  const li = text => el('li', { textContent: text });
  t.replaceChildren(...(fits ? [
    li(`Stand at the front of the machine. Put the board ${g.side} side up in the back right corner of the holder, turned so it looks exactly like the picture (same text the same way round).`),
    li(`Push it firmly into the corner: the back edge against the back wall, the right edge against the right wall. The pad positions are worked out from this corner.`),
    side.use.length && li(`Fill the left gap with the long strips: ${list(side)}.`),
    front.use.length && li(`Fill the front gap with the short strips: ${list(front)}.`),
    li('Tape two edges so the board lies flat. Keep tape off the pads.'),
  ].filter(Boolean) : [li(`This board is ${fmt(g.width, 1)} × ${fmt(g.height, 1)} mm. The holder takes up to ${NEST.width} × ${NEST.height} mm.`)]));
}
async function setView(v) {
  current = v;
  $('viewEmpty').hidden = !!S.board || v === 'board';
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  $('board').hidden = v !== 'board'; $('place').hidden = v !== 'place'; $('machine3d').hidden = v !== 'machine';
  $('placeText').hidden = v === 'board' || !S.board;
  if (v === 'machine' && !machineView) {
    const { MachineView } = await import('./views.js');
    machineView = new MachineView($('machine3d'));
    await machineView.ready;
    if (S.board) machineView.set(S.board.g);
  }
  if (v === 'machine' && S.pos?.homed) machineView.pose({ x: S.pos.x, y: S.pos.y, z: 0 });
  if (v === 'place') placeView?.draw();
  if (v === 'board') draw();
}
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view);

// ---------- live camera link (js/livecam.js) ----------
window.demoHost={m,S,job,moveTo:(x,y)=>moveTo(x,y),toMachine:p=>toMachine(p),capacitance:()=>capHere(),checkStop:()=>checkStop(),redraw:()=>{show();draw();}};
window.liveCamHost={pos:()=>S.shown||S.pos,fit:()=>S.fit,board:()=>S.board,target:()=>S.target||S.selPad,selPad:()=>S.selPad,boardOffset:v=>boardOffset(v)};
