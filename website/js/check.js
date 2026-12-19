// Checks that firmware from any tool speaks the same language as this website.
// None of these checks may move a motor: they only ask for things the machine must refuse while it is not homed.
export const SETTINGS = ['xsteps', 'ysteps', 'xdir', 'ydir', 'xmax', 'ymax', 'speed', 'homespeed', 'backlash', 'zup', 'zdown', 'zpress', 'zdir', 'pullup', 'probeohm'];
const num = v => typeof v === 'number' && Number.isFinite(v);

export async function runChecks(m, report = () => { }) {
  const results = [], add = (name, ok, detail = '') => { const r = { name, ok, detail }; results.push(r); report(r); return ok; };
  const ask = async (cmd, wait = 4000) => { try { return { ok: true, ...await m.send(cmd, wait) }; } catch (e) { return { ok: false, error: e.message }; } };
  const refuse = async (name, cmd, text) => { const r = await ask(cmd); add(name, !r.ok && r.error === text, r.ok ? 'It accepted the command. It must refuse.' : r.error === text ? '' : `It said "${r.error}". Expected "${text}"`); };

  const h = await ask('HELLO');
  if (!add('Answers HELLO', h.ok && h.device === 'pcb-tester', h.ok ? `device is "${h.device}"` : h.error)) return results;
  const bad = SETTINGS.filter(k => !h.settings?.[k] || !['value', 'min', 'max'].every(q => num(h.settings[k][q])));
  add('Sends all 15 settings', !bad.length, bad.length ? `Missing or wrong: ${bad.join(', ')}` : '');
  add('Sends both home switches', Array.isArray(h.limits) && h.limits.length === 2 && h.limits.every(v => v === 0 || v === 1), JSON.stringify(h.limits));
  add('Sends its position', num(h.x) && num(h.y) && typeof h.homed === 'boolean');
  if (h.homed !== false) { add('Starts not homed', false, 'Press RESET on the Glyph, then check again. The other checks are skipped for safety.'); return results; }

  await refuse('Refuses MOVE before homing', 'MOVE 10 10', 'Home the machine first.');
  if (!results.at(-1).ok) return results;                    // do not send anything else that could move it
  await refuse('Refuses TOUCH before homing', 'TOUCH', 'Home the machine first.');
  await refuse('Refuses LOWER before homing', 'LOWER', 'Home the machine first.');
  await refuse('Refuses a speed that is too high', 'SET speed 99', 'Value out of range.');
  await refuse('Refuses a wrong motor direction', 'SET xdir 0', 'Use 1 or -1.');
  await refuse('Refuses an unknown setting', 'SET abc 1', 'Unknown setting.');
  await refuse('Refuses an unknown command', 'BANANA', 'Unknown command.');
  const s = await ask(`SET backlash ${h.settings.backlash?.value ?? 1}`); add('Accepts a correct setting', s.ok, s.error);

  await m.write('77 HEL!'); const after = await ask('HELLO'); add('Stop clears a half-sent command', after.ok && after.device === 'pcb-tester', after.error);
  const r = await ask('RESIST'); add('Measures resistance', r.ok && num(r.ohm) && num(r.mv), r.ok ? r.ohm < 0 ? 'probes apart: not connected' : `${r.ohm} ohms` : r.error);

  const heard = await new Promise(done => { const on = () => { clearTimeout(t); done(true); }, t = setTimeout(() => { m.removeEventListener('move', on); done(false); }, 2500); m.addEventListener('move', on, { once: true }); });
  add('Reports its position by itself', heard && num(m.state.x) && num(m.state.y) && num(m.state.z), heard ? '' : 'No position message came in 2.5 seconds.');
  return results;
}
