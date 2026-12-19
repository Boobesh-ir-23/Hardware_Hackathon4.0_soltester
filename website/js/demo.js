// Demo panel: three pin pairs with hand-centred machine positions.
// Each pair is judged from the Gerber netlist plus the two capacitance readings:
//   same net in the Gerber      -> readings must agree, else OPEN
//   different nets in the Gerber -> readings must differ, if they agree the nets are SHORTED
const H = () => window.demoHost;
const $ = id => document.getElementById(id);
const KEY = 'demo.v1';
const SAME_TOL = 0.30;      // same net: lower reading at least 70% of the higher one
const SHORT_TOL = 0.15;     // different nets: within 15% of each other = shorted
const CONTACT = 800;        // counts above the bare-board reading that prove copper contact
const JOG = 0.25;

let D = load();
function load() { try { return JSON.parse(localStorage.getItem(KEY)) || { slots: [] }; } catch { return { slots: [] }; } }
function save() { localStorage.setItem(KEY, JSON.stringify(D)); }
const pad = k => H()?.S.board?.pads.find(p => p.key === k);
const net = p => H()?.S.board?.nets.find(n => n.id === p?.net);
const fmt = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '—';
const el = (t, a = {}, ...c) => { const e = Object.assign(document.createElement(t), a); e.append(...c); return e; };

function note(t) { $('demoNow').textContent = t; }

async function goSlot(s) {
  const h = H(), [x, y] = s.machine;
  h.checkStop();
  const pos = h.S.pos || await h.m.state();
  if (!pos.homed) throw Error('Home the machine first.');
  // Same approach direction every time (from lower X and lower Y) so gear backlash is the same.
  const ax = Math.max(0, x - 0.6), ay = Math.max(0, y - 0.6);
  if (pos.x > ax + 0.01 || pos.y > ay + 0.01) await h.moveTo(Math.min(pos.x, ax), Math.min(pos.y, ay));
  await h.moveTo(x, y);
  h.S.target = pad(s.key); h.redraw();
}
async function readSlot(s) {
  const r = await H().capacitance();
  s.last = r.delta; s.lastHover = r.hover; s.lastTouch = r.touch;
  return r.delta;
}
const contactOk = s => Number.isFinite(s.last) && (s.last >= CONTACT || (Number.isFinite(s.cal) && Math.abs(s.last - s.cal) <= 0.35 * s.cal));

function judge(a, b) {
  const pa = pad(a.key), pb = pad(b.key);
  if (!pa || !pb) return { v: 'Pick 2 pins', cls: 'muted' };
  const same = pa.net === pb.net;
  const expect = same ? `Gerber: same net (${net(pa)?.name ?? '?'}), should be connected` : `Gerber: different nets (${net(pa)?.name ?? '?'} / ${net(pb)?.name ?? '?'}), should be separate`;
  if (!Number.isFinite(a.last) || !Number.isFinite(b.last)) return { v: 'Not measured', cls: 'muted', expect };
  if (!contactOk(a) || !contactOk(b)) return { v: 'No contact, re-check', cls: 'fail', expect };
  const ratio = Math.min(a.last, b.last) / Math.max(a.last, b.last);
  const why = `readings ${Math.round(a.last)} / ${Math.round(b.last)} counts, ratio ${fmt(ratio)}`;
  if (same) return ratio >= 1 - SAME_TOL
    ? { v: 'CONNECTED (good)', cls: 'pass', expect, why: why + ' — both pins see the same copper' }
    : { v: 'OPEN CIRCUIT', cls: 'fail', expect, why: why + ' — the pins see different copper, so the track is broken' };
  return ratio >= 1 - SHORT_TOL
    ? { v: 'SHORT CIRCUIT', cls: 'fail', expect, why: why + ' — two separate nets read the same copper, so they are joined' }
    : { v: 'ISOLATED (good)', cls: 'pass', expect, why: why + ' — the nets stay separate' };
}

const PAIRS = ['Pair A', 'Pair B', 'Pair C'];
const J = f => async () => { await H().job(f)(); render(); };
function render() {
  const box = $('demoSlots'); if (!box) return;
  box.replaceChildren();
  const h = H(), busy = !!h?.S.busy, homed = !!h?.S.pos?.homed;
  for (let i = 0; i < 6; i++) {
    const s = D.slots[i];
    if (i % 2 === 0) box.append(el('div', { className: 'demoPair', textContent: PAIRS[i / 2] }));
    const p = s && pad(s.key);
    const row = el('div', { className: 'demoRow' });
    row.append(el('b', { textContent: p ? `${s.key}` : `Pin ${i + 1}: —` }),
      el('span', { className: 'small', textContent: p ? `X ${fmt(s.machine[0])}  Y ${fmt(s.machine[1])}  ·  centred reading ${s.cal != null ? Math.round(s.cal) : '—'}${s.last != null ? `  ·  last ${Math.round(s.last)}` : ''}` : 'Click a pad on the board, then "Use selected"' }));
    const btn = (t, f, dis = false, title = '') => el('button', { type: 'button', className: 'text', textContent: t, title, disabled: busy || dis, onclick: f });
    const tools = el('div', { className: 'row' },
      btn('Use selected', () => { const sp = h?.S.selPad; if (!sp) return note('Click a pad on the board first.'); D.slots[i] = { key: sp.key, machine: h.toMachine(sp).map(v => +v.toFixed(2)) }; save(); render(); }),
      btn('Go', J(async () => { await goSlot(D.slots[i]); note(`At ${D.slots[i].key}. Check the tip sits over the pad.`); }), !p || !homed),
      btn('X−', J(async () => { D.slots[i].machine[0] = +(D.slots[i].machine[0] - JOG).toFixed(2); save(); await goSlot(D.slots[i]); }), !p || !homed, 'X 0.25 mm towards home'),
      btn('X+', J(async () => { D.slots[i].machine[0] = +(D.slots[i].machine[0] + JOG).toFixed(2); save(); await goSlot(D.slots[i]); }), !p || !homed, 'X 0.25 mm away from home'),
      btn('Y−', J(async () => { D.slots[i].machine[1] = +(D.slots[i].machine[1] - JOG).toFixed(2); save(); await goSlot(D.slots[i]); }), !p || !homed, 'Y 0.25 mm towards home'),
      btn('Y+', J(async () => { D.slots[i].machine[1] = +(D.slots[i].machine[1] + JOG).toFixed(2); save(); await goSlot(D.slots[i]); }), !p || !homed, 'Y 0.25 mm away from home'),
      btn('Read & store', J(async () => { await goSlot(D.slots[i]); const v = await readSlot(D.slots[i]); D.slots[i].cal = v; save(); note(`${D.slots[i].key}: ${Math.round(v)} counts stored as its centred reading.`); }), !p || !homed));
    row.append(tools);
    box.append(row);
    if (i % 2 === 1 && D.slots[i - 1] && D.slots[i]) {
      const j = judge(D.slots[i - 1], D.slots[i]);
      box.append(el('div', { className: 'demoVerdict' }, el('span', { className: j.cls, textContent: j.v }), el('div', { className: 'small', textContent: [j.expect, j.why].filter(Boolean).join('. ') })));
    }
  }
  $('demoRun').disabled = busy || !homed || D.slots.filter(s => s && pad(s.key)).length < 2;
}

function wire() {
  const h = H();
  if (!h || !$('demoRun')) return setTimeout(wire, 200);
  $('demoRun').onclick = J(async () => {
    for (const s of D.slots) if (s) { delete s.last; }
    render();
    const list = D.slots.map((s, i) => [s, i]).filter(([s]) => s && pad(s.key));
    for (const [n, [s, i]] of list.entries()) {
      note(`${PAIRS[Math.floor(i / 2)]}: measuring ${s.key} (${n + 1} of ${list.length})…`);
      await goSlot(s); await readSlot(s); render();
    }
    await h.m.cmd('u');
    const verdicts = [0, 2, 4].filter(i => D.slots[i] && D.slots[i + 1]).map(i => `${PAIRS[i / 2]}: ${judge(D.slots[i], D.slots[i + 1]).v}`);
    note('Done. ' + verdicts.join(' · '));
    h.S.target = null; save(); render();
  });
  $('demoClear').onclick = () => { if (!confirm('Forget the 6 demo pins and their centred positions?')) return; D = { slots: [] }; save(); render(); };
  h.m.addEventListener('change', render);
  render();
}
wire();
window.demo = { get state() { return D; }, save, render, judge };
