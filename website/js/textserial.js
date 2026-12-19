// Talks to the calibration firmware (src/main.cpp in the "Pcb cupid" PlatformIO project).
// It sends one text line per command and the firmware ends every reply with "#DONE".

export class TextMachine extends EventTarget {
  #port = null; #writer = null; #reader = null; #closing = false;
  #pending = null; #lines = [];
  log = [];

  get connected() { return !!this.#writer; }
  get busy() { return !!this.#pending; }
  static get supported() { return 'serial' in navigator; }

  async connect() {
    if (!TextMachine.supported) throw Error('This browser cannot use USB devices. Use Chrome or Edge on a computer.');
    let port;
    try { port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] }); }
    catch (e) { if (e.name === 'NotFoundError') return false; throw e; }
    try { await port.open({ baudRate: 115200 }); }
    catch { throw Error('The USB port is busy. Close the Serial Monitor in VS Code, then connect again.'); }
    this.#port = port; this.#closing = false;
    this.#writer = port.writable.getWriter();
    this.#read();
    await new Promise(r => setTimeout(r, 300));
    const st = await this.state().catch(() => null);
    if (!st) { await this.disconnect(); throw Error('The board answered, but not with the capacitance firmware. Upload the new main.cpp, press RESET, then connect again.'); }
    this.#emit('change');
    return true;
  }

  async disconnect() {
    this.#closing = true;
    try { await this.#reader?.cancel(); } catch { }
    try { this.#writer?.releaseLock(); } catch { }
    try { await this.#port?.close(); } catch { }
    this.#lost();
  }

  #lost() {
    const was = this.#writer; this.#writer = this.#reader = this.#port = null;
    this.#pending?.fail(Error('The USB connection was lost.')); this.#pending = null;
    if (was) this.#emit('change');
  }

  async #read() {
    const dec = new TextDecoder(); let buf = '';
    try {
      while (this.#port?.readable && !this.#closing) {
        this.#reader = this.#port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.#reader.read(); if (done) break;
            buf += dec.decode(value, { stream: true });
            for (let i; (i = buf.search(/\r?\n/)) >= 0;) {
              const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(buf[i] === '\r' ? i + 2 : i + 1);
              this.#line(line);
            }
          }
        } finally { this.#reader.releaseLock(); }
      }
    } catch { /* unplugged */ }
    if (!this.#closing) this.#lost();
  }

  #line(line) {
    if (!line.trim()) return;
    this.#note('<', line);
    if (!this.#pending) return;               // stray output (e.g. boot text, late #DONE)
    if (line === '#DONE') { const p = this.#pending; this.#pending = null; p.done(this.#lines); this.#lines = []; this.#emit('change'); }
    else this.#lines.push(line);
  }

  #note(dir, text) { this.log.push(`${new Date().toLocaleTimeString()} ${dir} ${text}`); if (this.log.length > 2000) this.log.shift(); this.#emit('log'); }
  #emit(t) { this.dispatchEvent(new Event(t)); }

  // Sends one command and resolves with the lines it printed.
  async cmd(text, timeoutMs = 30000) {
    if (!this.#writer) throw Error('Connect the machine first.');
    if (this.#pending) throw Error('The machine is still busy.');
    this.#lines = [];
    const p = new Promise((done, fail) => {
      const t = setTimeout(() => { if (this.#pending) { this.#pending = null; fail(Error(`No answer to "${text}" within ${timeoutMs / 1000} s.`)); this.#emit('change'); } }, timeoutMs);
      this.#pending = { done: v => { clearTimeout(t); done(v); }, fail: e => { clearTimeout(t); fail(e); } };
    });
    this.#emit('change');
    this.#note('>', text);
    await this.#writer.write(new TextEncoder().encode(text + '\n'));
    return p;
  }

  // Any character stops a move in the firmware.
  async stop() {
    if (!this.#writer) return;
    this.#note('>', '! (stop)');
    await this.#writer.write(new TextEncoder().encode('!'));
  }

  // Only repeat read-only queries. Timeouts never cause a second stroke.
  async #query(text) {
    for(let attempt=0; ;attempt++){
      try { return await this.cmd(text,4000); }
      catch (e) {
        if (attempt>=3 || !/No answer/.test(e.message)) throw e;
        await new Promise(resolve=>setTimeout(resolve,400));
      }
    }
  }
  async state() {
    const lines = await this.#query('?');
    const s = lines.find(l => l.startsWith('STATE '));
    if (!s) throw Error('No STATE line');
    const v = Object.fromEntries(s.slice(6).split(' ').map(kv => kv.split('=')));
    return { homed: v.homed === '1', x: +v.x, y: +v.y, servo: +v.servo };
  }

  static errorIn(lines) {
    return lines.find(l => /^ERROR|Below switch|Stop or limit|STOPPED|out of range|Expected X,Y|Unknown command/i.test(l));
  }

  async home() {
    const lines = await this.cmd('h', 180000);
    const err = TextMachine.errorIn(lines); if (err) throw Error(err);
    return this.state();
  }

  async goTo(x, y) {
    let lines;
    try { lines=await this.cmd(`${x.toFixed(2)},${y.toFixed(2)}`,25000); }
    catch(e) {
      if(!/No answer/.test(e.message)) throw e;
      const p=await this.state();
      if(!p.homed || p.servo!==40 || !(Math.hypot(p.x-x,p.y-y)<0.06)) throw e;
      return p;
    }
    const err = TextMachine.errorIn(lines); if (err) throw Error(err);
    return this.state();
  }

  static #kv(line, tag) {
    const s = line.slice(tag.length + 1);
    return Object.fromEntries(s.split(' ').map(kv => { const [k, v] = kv.split('='); return [k, +v]; }));
  }

  async raw() {
    const lines = await this.cmd('r', 10000);
    const l = lines.find(x => x.startsWith('RAW ')); if (!l) throw Error('No RAW reading.');
    return TextMachine.#kv(l, 'RAW');
  }

  #sampleId = Math.floor(Math.random()*1e9);
  async capacitance(deep=false) {
    const id=++this.#sampleId;
    let lines;
    try { lines=await this.cmd(deep ? 'c90 '+id : 'c',deep?6500:60000); }
    catch (err) {
      if (!deep || !/No answer/.test(err.message)) throw err;
      lines=await this.#query('last90');
    }
    const err=TextMachine.errorIn(lines);
    if (err) throw Error(err);
    const l=lines.find(x=>x.startsWith('CAP '));
    if (!l) throw Error('No CAP reading.');
    const r=TextMachine.#kv(l,'CAP');
    if (deep && (r.id!==id || r.angle!==-90 || r.servo!==40 || ![0,1].includes(r.frozen)))
      throw Error('Unmatched sample or unconfirmed lift. Check the machine.');
    return r;
  }
}

// Same machine through the local server (serve.py /bridge/*). Used first, because some browsers
// (and the Claude app's browser pane) have no USB port picker. Falls back to Web Serial.
export class BridgeMachine extends TextMachine {
  #mode = null; #busy = false;
  get connected() { return this.#mode === 'bridge' || (this.#mode === 'serial' && super.connected); }
  get busy() { return this.#mode === 'bridge' ? this.#busy : super.busy; }

  async #post(path, body = {}) {
    const r = await fetch(`/bridge/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: `Server answered ${r.status}` }));
    if (!r.ok) throw Error(j.error || `Server answered ${r.status}`);
    return j;
  }
  #note(dir, text) { this.log.push(`${new Date().toLocaleTimeString()} ${dir} ${text}`); if (this.log.length > 2000) this.log.shift(); this.dispatchEvent(new Event('log')); }

  async connect() {
    let bridge = false;
    try { const r = await fetch('/bridge/open', { method: 'POST', body: '{}' }); bridge = r.status !== 404 && r.status !== 501; if (bridge && !r.ok) throw Error((await r.json()).error); if (bridge) this.#note('#', `USB bridge: ${(await r.json()).port}`); }
    catch (e) { if (bridge) throw e; }
    if (!bridge) { this.#mode = 'serial'; return super.connect(); }
    this.#mode = 'bridge';
    try { await this.state(); } catch (e) { await this.disconnect(); throw Error('The board answered, but not with the capacitance firmware. Upload main.cpp, then connect again.'); }
    this.dispatchEvent(new Event('change'));
    return true;
  }
  async disconnect() {
    if (this.#mode !== 'bridge') { this.#mode = null; return super.disconnect(); }
    this.#mode = null; await this.#post('close').catch(() => {}); this.dispatchEvent(new Event('change'));
  }
  async cmd(text, timeoutMs = 30000) {
    if (this.#mode !== 'bridge') return super.cmd(text, timeoutMs);
    if (this.#busy) throw Error('The machine is still busy.');
    this.#busy = true; this.dispatchEvent(new Event('change')); this.#note('>', text);
    try { const { lines } = await this.#post('cmd', { text, timeout: timeoutMs / 1000 }); lines.forEach(l => this.#note('<', l)); return lines; }
    catch (e) { this.#note('!', e.message); throw e; }
    finally { this.#busy = false; this.dispatchEvent(new Event('change')); }
  }
  async stop() {
    if (this.#mode !== 'bridge') return super.stop();
    this.#note('>', '! (stop)'); await this.#post('stop').catch(() => {});
  }
}
