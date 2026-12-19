import { unzipSync } from '../vendor/fflate.js';
import { readFiles, buildBoard } from './board.js';
import { Machine } from './machine.js';
import { BoardView, MachineView, NEST, strips } from './views.js';
import { cornerFit, twoPointFit, toMachine, toBoard, route, judge } from './analysis.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k !== null && k !== undefined && k !== false)); return e; };
const btn = (text, onclick, cls = '', disabled = false) => el('button', { type: 'button', textContent: text, onclick, className: cls, disabled });
const p = (text, cls = '') => el('p', { textContent: text, className: cls });
const mm = v => `${Math.round(v * 10) / 10}`;

const machine = new Machine(), view = new BoardView($('board')), scene = new MachineView($('machine'));
const S = { step: 0, files: null, name: '', side: 'top', board: null, reading: false, busy: '', error: '', fit: null, aligned: [], refs: [], jog: 0.5, order: [], readings: new Map(), noise: 0, result: null, done: 0, confirm: null, stopped: false };
const STEPS = ['Choose the board', 'Place it on the machine', 'Line up the probe', 'Test', 'Result'];

// ---------- saved good boards, kept in this browser ----------
const goodKey = () => `good-board:${S.board.key}${machine.simulated ? ':sim' : ''}`;
const loadGood = () => { try { return JSON.parse(localStorage.getItem(goodKey())); } catch { return null; } };

// ---------- running something on the machine ----------
async function run(label, job) {
  if (S.busy) return;
  S.busy = label; S.error = ''; S.stopped = false; render();
  try { await job(); } catch (e) { if (S.stopped) machine.state.homed = false; S.error = S.stopped ? 'Stopped. The machine will home itself before it moves again.' : e.message; }
  S.busy = ''; view.current = null; render();
}
const homeFirst = async () => { if (!machine.state.homed) { S.busy = 'Finding the home position'; render(); await machine.home(); } };
const goTo = async pad => { const m = toMachine(S.fit, pad); await machine.move(Math.max(0, m.x), Math.max(0, m.y)); };

// ---------- step 1 ----------
async function load(files, name) {
  if (!files?.length || S.busy) return;
  S.reading = true; S.error = ''; render();
  await new Promise(r => setTimeout(r, 30));
  try {
    S.files = Array.isArray(files) ? files : await readFiles(files, unzipSync);
    if (!S.files.length) throw Error('That zip file is empty.');
    S.name = name; await readBoard();
  } catch (e) { S.files = S.board = null; S.step = 0; S.error = e.message === 'invalid zip data' ? 'That zip file is damaged.' : e.message; view.set(null); scene.set(null); }
  S.reading = false; render();
}
async function readBoard() {
  S.board = await buildBoard(S.files, S.side);
  S.fit = cornerFit(S.board); S.aligned = []; S.result = null; S.readings.clear(); S.confirm = null; S.step = fits() ? 1 : 0;
  view.set(S.board); scene.set(S.board); sim?.load(S.board); view.onHover(null);
}
const fits = () => S.board && S.board.width <= NEST.width && S.board.height <= NEST.height;

// ---------- step 3: two pads, far apart, show where the board really is ----------
function pickRefs() {
  const reach = S.board.pads.filter(inside), even = reach.filter(q => Math.hypot(q.box[0] + q.box[2] / 2 - q.u, q.box[1] + q.box[3] / 2 - q.v) < 0.15);   // easy to aim at: the touch point is the middle of the pad
  const c = [...(even.length > 1 ? even : reach)].sort((a, b) => b.room - a.room).slice(0, 60);
  let best = null;
  for (const a of c) for (const b of c) { const s = Math.hypot(a.u - b.u, a.v - b.v) * Math.min(1, Math.min(a.room, b.room) / 0.6); if (!best || s > best.s) best = { s, a, b }; }
  return best && best.a !== best.b ? [best.a, best.b] : [];
}
const inside = q => { const m = toMachine(S.fit, q), X = machine.settings.xmax?.value ?? 100, Y = machine.settings.ymax?.value ?? 100; return m.x >= -0.01 && m.y >= -0.01 && m.x <= X && m.y <= Y; };
const startAlign = () => run('Moving to the first pad', async () => {
  S.fit = cornerFit(S.board); S.aligned = []; S.refs = pickRefs(); if (S.refs.length < 2) throw Error('This board needs two pads that are apart from each other to line it up.');
  S.step = 2; await homeFirst(); await goTo(S.refs[0]);
});
const jog = (dx, dy) => run('Moving', async () => {
  const s = machine.state, lim = k => machine.settings[k].value;
  if (!s.homed) { await homeFirst(); await goTo(S.refs[S.aligned.length]); return; }
  await machine.move(Math.min(lim('xmax'), Math.max(0, s.x + dx)), Math.min(lim('ymax'), Math.max(0, s.y + dy)));
});
const confirmPad = () => run('Checking the pad', async () => {
  const at = { x: machine.state.x, y: machine.state.y }, pad = S.refs[S.aligned.length];
  const r = await machine.touch(); if (!r.contact) throw Error('The probe did not feel the pad. Move the tip over the middle of the pad and try again.');
  S.aligned.push(at);
  if (S.aligned.length === 1) { S.fit = { ...S.fit, tx: S.fit.tx + at.x - toMachine(S.fit, pad).x, ty: S.fit.ty + at.y - toMachine(S.fit, pad).y }; await goTo(S.refs[1]); return; }
  const fit = twoPointFit(S.refs[0], S.refs[1], S.aligned[0], S.aligned[1]);
  if (fit.err > 1) { S.aligned = []; S.fit = cornerFit(S.board); await goTo(S.refs[0]); throw Error(`The two pads measured ${mm(fit.err)} mm too close or too far apart. Check that this is the right board, then line up both pads again.`); }
  S.fit = fit; S.step = 3;
});

// ---------- step 4 ----------
const measurePad = async pad => {
  // If the first touch misses, try around it, staying on the same pad
  const r = Math.min(0.5, pad.room * 0.6), spots = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]; let last = { contact: false };
  for (const [du, dv] of spots) {
    const m = toMachine(S.fit, { u: pad.u + du, v: pad.v + dv }); await machine.move(m.x, m.y);
    try { last = await machine.touch(); } catch (e) { if (S.stopped || !machine.connected || !/froze during/.test(e.message)) throw e; return { error: e.message, contact: false }; }
    if (last.contact) break;
  }
  return { contact: last.contact, value: last.touch - last.hover, sd: last.touchSd };
};
const scan = () => run('Testing', async () => {
  S.readings.clear(); S.result = null; S.done = 0; S.confirm = null; view.marks.clear(); view.faults = []; view.selected = -1; view.targets = [];
  await homeFirst(); S.busy = 'Testing';
  const pads = S.board.pads.filter(inside);
  for (const q of S.board.pads) if (!inside(q)) { S.readings.set(q.id, { error: 'outside the reach of the probe', contact: false }); view.marks.set(q.id, 'bad'); }
  S.order = route(pads.map(q => ({ ...toMachine(S.fit, q), pad: q })), machine.state).map(q => q.pad);
  // How much does one pad vary between touches? Every later decision is compared with this.
  S.phase = 'Measuring the noise'; const ref = [...S.order].sort((a, b) => b.room - a.room)[0], rep = [];
  for (let i = 0; i < 5; i++) { view.current = ref; render(); const r = await measurePad(ref); if (r.contact) rep.push(r.value); }
  if (rep.length < 3) throw Error('The probe cannot feel the board. Check the probe wire and the ground plate, then line up the probe again.');
  const avg = rep.reduce((a, b) => a + b) / rep.length; S.noise = Math.max(1, Math.sqrt(rep.reduce((a, b) => a + (b - avg) ** 2, 0) / (rep.length - 1)));
  S.phase = '';
  for (const pad of S.order) { view.current = pad; render(); const r = await measurePad(pad); S.readings.set(pad.id, r); view.marks.set(pad.id, r.contact ? 'ok' : 'bad'); S.done++; }
  // Touch every suspicious pad again before calling it a fault
  let res = judge(S.board, S.readings, S.noise, loadGood());
  const again = [...new Set([...res.faults.flatMap(f => f.type === 'open' ? [...f.groups[0].slice(0, 3), f.to] : f.nets ? f.nets.flatMap(n => n.pads.slice(0, 1)) : f.net.pads.slice(0, 2)), ...res.skipped.filter(inside)])].slice(0, 40);
  S.phase = 'Checking suspicious pads again';
  for (const pad of again) { view.current = pad; render(); const r = await measurePad(pad); if (r.contact) { S.readings.set(pad.id, r); view.marks.set(pad.id, 'ok'); } }
  S.phase = ''; if (again.length) res = judge(S.board, S.readings, S.noise, loadGood());
  S.result = res; S.time = new Date(); S.step = 4;
  view.faults = res.faults; view.selected = res.faults.length ? 0 : -1;
});

// ---------- step 5 ----------
const padName = q => { const n = S.board.nets[q.net].name; return n && !/^Net \d+$/.test(n) ? `${q.name} (${n})` : q.name; };
const where = at => at.layer === S.board.side ? '' : at.layer === 'inner' ? ', on an inner layer' : ', on the underside';
function explain(f) {
  if (f.type === 'open') return { head: 'Broken connection', text: `${f.from.name} is not connected to ${f.to.name}${/^Net \d+$/.test(f.net.name) ? '' : ` on net ${f.net.name}`}. ${f.at?.sure ? `The break is near the marked circle${where(f.at)}.` : 'The break is somewhere between these two pads.'}` };
  if (f.type === 'short') return { head: f.unsure ? 'Possible short' : 'Short', text: `${f.nets[0].name} and ${f.nets[1].name} ${f.unsure ? 'may be' : 'are'} joined. They are closest at the marked circle${where(f.at)}, ${f.at.gap < 0.1 ? 'less than 0.1' : mm(f.at.gap)} mm apart.` };
  const pc = Math.round(Math.abs(f.value / f.expected - 1) * 100);
  return { head: f.type === 'low' ? 'Reads too low' : 'Reads too high', text: `${f.net.name} reads ${pc}% ${f.type === 'low' ? 'less' : 'more'} than expected. ${f.type === 'low' ? 'Part of its copper may be missing.' : 'It may be joined to something else.'} Check it by hand.` };
}
const VERDICT = { good: 'Good', bad: 'Bad', unsure: 'Needs a check' };
function summary(r) {
  const sure = r.faults.filter(f => !f.unsure).length, n = r.faults.length;
  if (r.verdict === 'good') return `No faults found. All ${r.total} pads were tested.`;
  if (r.verdict === 'bad') return `${sure} ${sure === 1 ? 'fault' : 'faults'} found${n > sure ? `, and ${n - sure} more to check by hand` : ''}. ${r.tested} of ${r.total} pads were tested.`;
  return n ? `${n} ${n === 1 ? 'reading does' : 'readings do'} not look right, but the machine cannot be sure.` : r.tested < r.total ? 'No fault found, but some pads could not be tested.' : 'No broken connection found. Shorts could not be ruled out.';
}
// Resistance check with the hand probe on the second pad
const beginConfirm = f => run('Moving to the pad', async () => {
  const a = f.type === 'open' ? f.from : f.nets[0].pads[0], b = f.type === 'open' ? f.to : f.nets[1].pads[0];
  S.confirm = null; view.targets = [a, b]; await homeFirst(); await goTo(a); await machine.send('LOWER'); S.confirm = { f, a, b, text: '' };
});
const readConfirm = () => run('Measuring', async () => { const r = await machine.send('RESIST'); S.confirm.text = r.ohm < 0 || r.ohm > 10000 ? 'Not connected.' : `Connected, about ${r.ohm < 10 ? r.ohm.toFixed(1) : Math.round(r.ohm)} ohms.`; });
const endConfirm = () => run('Lifting the probe', async () => { await machine.send('RAISE'); S.confirm = null; view.targets = []; });

function saveReport() {
  const b = S.board, r = S.result, esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const cv = document.createElement('canvas'); cv.width = b.w; cv.height = b.h; const c = cv.getContext('2d'); c.drawImage(b.image, 0, 0);
  r.faults.forEach((f, i) => { if (!f.at) return; const x = f.at.u * 25, y = f.at.v * 25; for (const [k, w] of [['#fff', 14], ['#b92a1c', 8]]) { c.strokeStyle = k; c.lineWidth = w; c.beginPath(); c.arc(x, y, 45, 0, 7); c.stroke(); } c.font = '600 48px sans-serif'; c.fillStyle = '#b92a1c'; c.strokeStyle = '#fff'; c.lineWidth = 8; c.strokeText(i + 1, x + 52, y - 28); c.fillText(i + 1, x + 52, y - 28); });
  const html = `<!doctype html><meta charset="utf-8"><title>Test report: ${esc(S.name)}</title><style>body{font:16px/1.5 "Segoe UI",sans-serif;color:#16211c;max-width:820px;margin:32px auto;padding:0 20px}h1{font-size:2rem;color:${r.verdict === 'bad' ? '#b92a1c' : r.verdict === 'good' ? '#0f5a3c' : '#16211c'}}img{width:100%;margin:16px 0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #d9dfdb;padding:5px 8px;text-align:left}li{margin:8px 0}</style>
<h1>${VERDICT[r.verdict]}</h1>${machine.simulated ? '<p><b>Simulated machine. These are not real readings.</b></p>' : ''}<p>${esc(summary(r))}</p><p>${esc(S.name)}, ${mm(b.width)} × ${mm(b.height)} mm, ${b.side} side. Tested ${esc(S.time.toLocaleString())}.</p>
<img alt="Board with faults marked" src="${cv.toDataURL('image/png')}">${r.faults.length ? `<h2>Faults</h2><ol>${r.faults.map(f => { const e = explain(f); return `<li><b>${esc(e.head)}.</b> ${esc(e.text)}</li>`; }).join('')}</ol>` : ''}
${r.notes.length ? `<h2>Limits of this test</h2><ul>${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}<h2>Readings</h2><table><tr><th>Pad<th>Net<th>Reading</tr>${b.pads.map(q => { const v = S.readings.get(q.id); return `<tr><td>${esc(q.name)}<td>${esc(b.nets[q.net].name)}<td>${v?.contact ? Math.round(v.value) : esc(v?.error || 'no contact')}</tr>`; }).join('')}</table>`;
  const a = el('a', { href: URL.createObjectURL(new Blob([html], { type: 'text/html' })), download: `${S.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-')}-report.html` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- page ----------
const BODY = [
  () => {
    const input = el('input', { type: 'file', multiple: true, onchange: e => load(e.target.files, e.target.files.length === 1 ? e.target.files[0].name : `${e.target.files.length} files`) });
    const drop = el('div', { className: 'drop' }, p('Drop the Gerber zip here'), el('label', { className: 'file' }, 'Choose files', input));
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files; load(f, f.length === 1 ? f[0].name : `${f.length} files`); };
    const side = v => el('label', {}, el('input', { type: 'radio', name: 'side', checked: S.side === v, onchange: async () => { S.side = v; if (S.files) await load(S.files, S.name); } }), v === 'top' ? ' Top' : ' Bottom');
    return [S.reading ? p('Reading the board and tracing its copper…') : drop, el('fieldset', {}, el('legend', { textContent: 'Side facing up' }), side('top'), side('bottom')),
      S.board && !fits() && p(`This board is ${mm(S.board.width)} × ${mm(S.board.height)} mm. The machine holds boards up to 100 × 100 mm.`, 'error'),
      !S.board && !S.reading && p('Include the copper, solder mask, outline and drill files. The zip you send to a PCB maker has them all.', 'note')];
  },
  () => {
    const b = S.board, side = strips(NEST.width - b.width), front = strips(NEST.height - b.height), list = s => s.use.length ? s.use.map(n => `${n} mm`).join(' + ') : '';
    return [el('ol', {}, el('li', { textContent: `Put the board in the back right corner, ${b.side} side up, turned as in the picture.` }),
      list(side) && el('li', { textContent: `Fill the left gap with the long strips: ${list(side)}.` }), list(front) && el('li', { textContent: `Fill the front gap with the short strips: ${list(front)}.` }),
      el('li', { textContent: 'Tape two edges so the board lies flat. Keep the tape off the pads.' }), el('li', { textContent: 'Keep your hands clear. The machine moves next.' })),
    ...b.warnings.map(w => p(w, 'note')), connectNote(), el('div', { className: 'row' }, btn('Board is in place', startAlign, 'main', !ready()))];
  },
  () => {
    const i = S.aligned.length, pad = S.refs[i]; if (!pad) return [btn('Line up the probe', startAlign, 'main', !ready())];
    const go = (t, label, dx, dy) => { const x = btn(t, () => jog(dx * S.jog, dy * S.jog), '', !ready()); x.setAttribute('aria-label', label); return x; };
    const size = el('select', { onchange: e => { S.jog = +e.target.value; } }, ...[0.1, 0.5, 1, 5].map(v => el('option', { value: v, textContent: `${v} mm`, selected: v === S.jog })));
    return [p(`Pad ${i + 1} of 2: ${padName(pad)}`, 'now'), p('Move the probe until its tip is over the middle of the pad ringed in yellow.'),
      el('div', { className: 'jog' }, el('span'), go('↑', 'Move probe to the back', 0, -1), el('span'), go('←', 'Move probe left', 1, 0), el('span'), go('→', 'Move probe right', -1, 0), el('span'), go('↓', 'Move probe to the front', 0, 1), el('span')),
      el('label', {}, 'Distance per press ', size), connectNote(), el('div', { className: 'row' }, btn('Tip is over the pad', confirmPad, 'main', !ready()), btn('Start again', startAlign, '', !ready()))];
  },
  () => {
    const n = S.order.length, q = view.current;
    if (!S.busy) return [p(`The probe will touch ${S.board.pads.length} pads, one at a time.`), p(loadGood() ? 'Readings will be compared with your saved good board.' : 'Readings will be compared with each other and with the design.', 'note'), connectNote(), el('div', { className: 'row' }, btn('Start test', scan, 'main', !ready()), btn('Line up again', startAlign, '', !ready()))];
    return [q && p(S.phase || padName(q), 'now'), q && S.phase && p(padName(q)), el('progress', { max: n || 1, value: S.done }), n > 0 && p(`${S.done} of ${n} pads`)];
  },
  () => {
    const r = S.result, saved = loadGood();
    return [p(VERDICT[r.verdict], `verdict ${r.verdict}`), p(summary(r)),
      r.faults.length > 0 && el('ol', { className: 'faults' }, ...r.faults.map((f, i) => {
        const e = explain(f), li = el('li', {}, el('button', { type: 'button', className: 'text', onclick: () => { view.selected = i; render(); } }, el('b', { textContent: `${i + 1}. ${e.head}` })), p(e.text)); if (i === view.selected) li.setAttribute('aria-current', 'true');
        if (i === view.selected && (f.type === 'open' || f.nets) && !S.confirm) li.append(btn('Check with the hand probe', () => beginConfirm(f), '', !ready()));
        if (S.confirm?.f === f) li.append(p(`The probe is on ${padName(S.confirm.a)}. Touch ${padName(S.confirm.b)} with the hand probe, then measure.`), S.confirm.text ? p(S.confirm.text, 'now') : '', el('div', { className: 'row' }, btn('Measure', readConfirm, 'main', !ready()), btn('Done', endConfirm, '', !ready())));
        return li;
      })), ...r.notes.map(n => p(n, 'note')),
      el('div', { className: 'row' }, btn('Save report', saveReport, 'main'), btn('Test again', () => { S.step = 3; scan(); }, '', !ready()), btn('Next board', () => { S.step = 1; S.result = null; view.faults = []; view.marks.clear(); view.targets = []; S.confirm = null; render(); }, '', !!S.busy)),
      r.verdict !== 'bad' && r.tested === r.total && btn(saved ? 'Replace the saved good board' : 'Save as the good board', () => {
        if (r.verdict !== 'good' && !confirm('Only save a board you have already checked by hand. Every later board will be compared with it. Save this one?')) return; localStorage.setItem(goodKey(), JSON.stringify({ values: Object.fromEntries([...S.readings].map(([k, v]) => [k, v.value])), date: Date.now() })); S.said = 'Saved. Later boards of this design will be compared with it.'; render(); }), S.said && p(S.said, 'note')];
  },
];
const ready = () => machine.connected && !S.busy;
const connectNote = () => !machine.connected && p('Connect the machine to continue.', 'note');
const DONE = [() => `${S.name}, ${mm(S.board.width)} × ${mm(S.board.height)} mm, ${S.board.pads.length} pads`, () => 'In place', () => `Turned ${mm(Math.abs(S.fit.angle || 0))}°, corrected`, () => `${S.result?.tested} pads tested`];

function render() {
  const focus = document.activeElement?.textContent;
  $('link').textContent = machine.connected ? S.busy || (machine.simulated ? 'Simulated machine ready' : 'Machine ready') : 'Machine not connected';
  $('connect').textContent = machine.connected ? 'Disconnect' : 'Connect machine'; $('connect').disabled = !!S.busy; $('connect').hidden = machine.simulated;
  $('connect').className = machine.connected ? '' : 'main'; $('settings').hidden = !machine.connected; $('settings').disabled = !!S.busy; $('stop').disabled = !machine.connected || !S.busy;
  $('simbar').hidden = !machine.simulated; $('empty').hidden = !!S.board;
  if (S.result === null) S.said = '';
  $('steps').replaceChildren(...STEPS.map((t, i) => {
    const now = i === S.step, s = el('section', { className: `step${now ? '' : i < S.step ? ' before' : ' later'}` }, el('h2', {}, el('span', { textContent: i + 1 }), t));
    if (now) { s.setAttribute('aria-current', 'step'); s.append(el('div', { className: 'body' }, S.error && Object.assign(p(S.error, 'error'), { role: 'alert' }), ...BODY[i]().filter(Boolean))); }
    else if (i < S.step) { s.append(el('p', { className: 'done', textContent: DONE[i]() })); if (i === 0 && !S.busy) s.append(btn('Change board', () => { S.step = 0; S.error = ''; render(); }, 'text')); }
    return s;
  }));
  if (focus) [...$('steps').querySelectorAll('button')].find(b => b.textContent === focus && !b.disabled)?.focus({ preventScroll: true });
  view.mode = S.step === 1 ? 'place' : 'board';
  if (S.step === 2) view.targets = S.refs[S.aligned.length] ? [S.refs[S.aligned.length]] : []; else if (S.step === 3) view.targets = [];
  moved();
}
let frame = 0;
function moved() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0; const s = machine.state;
    view.probe = machine.connected && s.homed && S.board && S.step >= 2 ? { ...toBoard(S.fit, s), z: s.z } : null;
    view.draw(); scene.pose(machine.connected && s.homed ? s : { x: 50, y: 50, z: 0 });  // before homing the reported position means nothing
    $('where').textContent = !machine.connected ? 'Drag to look around the machine.' : s.homed ? `${mm(100 - s.x).padStart(5)} mm across, ${mm(s.y).padStart(5)} mm from the back. Probe ${s.z > 1 ? 'down' : 'up'}.` : 'Position not known yet. The machine homes itself before it moves.';
  });
}
view.onHover = q => { if (!S.board) return; const r = q && S.readings.get(q.id); $('caption').textContent = q ? `${padName(q)}${r ? r.contact ? `, reading ${Math.round(r.value)}` : `, ${r.error || 'no contact'}` : ''}` : `${mm(S.board.width)} × ${mm(S.board.height)} mm, ${S.board.side} side`; };

$('connect').onclick = async () => { S.error = ''; $('connect').disabled = true; try { machine.connected ? await machine.disconnect() : await machine.connect(); } catch (e) { S.error = e.message; } render(); };
$('stop').onclick = () => { S.stopped = true; machine.stop(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && S.busy && machine.connected) { S.stopped = true; machine.stop(); } });
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => e.preventDefault());
addEventListener('beforeunload', e => { if (S.busy === 'Testing') e.preventDefault(); });
machine.addEventListener('move', moved); machine.addEventListener('change', render);

// ---------- settings ----------
const NAMES = { xsteps: 'X motor steps per mm', ysteps: 'Y motor steps per mm', xdir: 'X motor direction (1 or -1)', ydir: 'Y motor direction (1 or -1)', xmax: 'X travel, mm', ymax: 'Y travel, mm', speed: 'Travel speed, mm per second', homespeed: 'Slow speed, mm per second', backlash: 'Gear slack take-up, mm', zup: 'Lifted angle, degrees', zdown: 'Lowest angle, degrees', zpress: 'Extra press after contact, degrees', zdir: 'Servo direction (1 or -1)', pullup: 'Hand probe resistor, ohms', probeohm: 'Robot probe resistor R4, ohms' };
$('settings').onclick = () => {
  $('settingError').textContent = '';
  $('settingRows').replaceChildren(...Object.entries(machine.settings).map(([k, v]) => el('label', {}, NAMES[k] || k, el('input', { type: 'number', step: 'any', min: v.min, max: v.max, value: +(+v.value).toFixed(3), onchange: async e => { $('settingError').textContent = ''; try { await machine.set(k, e.target.value); } catch (x) { $('settingError').textContent = `${NAMES[k] || k}: ${x.message}`; e.target.value = machine.settings[k].value; } } }))));
  $('dialog').showModal();
};
const attempt = f => async () => { $('settingError').textContent = ''; try { await f(); } catch (e) { $('settingError').textContent = e.message; } };
$('tryHome').onclick = attempt(() => machine.home()); $('tryLower').onclick = attempt(() => machine.send('LOWER')); $('tryRaise').onclick = attempt(() => machine.send('RAISE'));
$('dialog').addEventListener('close', render);

let sim = null;
if (new URLSearchParams(location.search).has('sim')) { const { Simulator } = await import('./sim.js'); sim = window.simulator = new Simulator(machine); window.app = { S, machine, view, load }; }
render();
