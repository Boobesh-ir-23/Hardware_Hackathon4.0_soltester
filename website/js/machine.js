// Talks to the ESP32-S3 over USB. One command at a time, one JSON reply each.

export class Machine extends EventTarget {
  #port = null; #writer = null; #reader = null; #id = 0; #wait = null; #closing = false;
  state = { x: 0, y: 0, z: 0, homed: false };
  settings = {};
  simulated = false;

  get connected() { return !!this.#writer; }
  static get supported() { return 'serial' in navigator; }

  async connect() {
    if (!Machine.supported) throw Error('This browser cannot use USB devices. Open this page in Chrome or Edge on a computer.');
    let port;
    try { port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] }); }
    catch (e) { if (e.name === 'NotFoundError') return false; throw e; }
    try { await port.open({ baudRate: 115200 }); }
    catch { throw Error('The USB port is busy. Close the Serial Monitor in VS Code, then connect again.'); }
    this.#port = port; this.#closing = false;
    this.#writer = port.writable.getWriter();
    this.#read();
    try {
      let hello; for (let i = 0; !hello; i++) { try { hello = await this.send('HELLO', 1500); } catch (e) { if (i === 2) throw e; } }
      if (hello.device !== 'pcb-tester') throw Error();
      this.settings = hello.settings; Object.assign(this.state, { x: hello.x, y: hello.y, homed: hello.homed });
    } catch { await this.disconnect(); throw Error('The board did not answer correctly. Press RESET on the Glyph and connect again. If it still fails, open localhost:8123/check.html to find out why.'); }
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
    const was = this.#writer; this.#writer = this.#reader = this.#port = null; this.state.homed = false;
    this.#wait?.fail(Error('The USB connection was lost.')); this.#wait = null;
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
            for (let i; (i = buf.indexOf('\n')) >= 0;) { this.receive(buf.slice(0, i)); buf = buf.slice(i + 1); }
          }
        } finally { this.#reader.releaseLock(); }
      }
    } catch { /* unplugged */ }
    if (!this.#closing) this.#lost();
  }

  receive(line) {
    const s = line.trim(); if (s[0] !== '{') return;         // boot messages
    let m; try { m = JSON.parse(s); } catch { return; }
    if (m.ev === 'pos') { Object.assign(this.state, { x: m.x, y: m.y, z: m.z, homed: m.homed }); this.#emit('move'); return; }
    if (this.#wait && m.id === this.#wait.id) { const w = this.#wait; this.#wait = null; m.ok ? w.done(m) : w.fail(Error(m.error)); }
  }

  async write(text) { await this.#writer.write(new TextEncoder().encode(text)); }

  async send(command, timeout = 60000) {
    if (!this.connected) throw Error('The machine is not connected.');
    if (this.#wait) throw Error('The machine is still busy.');
    const id = ++this.#id; let timer;
    const reply = new Promise((done, fail) => { this.#wait = { id, done, fail }; timer = setTimeout(() => { this.#wait = null; fail(Error('The machine did not answer in time.')); }, timeout); });
    reply.catch(() => { });
    try { await this.write(`${id} ${command}\n`); return await reply; } finally { clearTimeout(timer); }
  }

  stop() { if (this.connected) this.write('!').catch(() => { }); }
  home() { return this.send('HOME', 120000); }
  move(x, y) { return this.send(`MOVE ${x.toFixed(3)} ${y.toFixed(3)}`); }
  touch() { return this.send('TOUCH'); }
  async set(name, value) { await this.send(`SET ${name} ${value}`); await this.send('SAVE'); this.settings[name].value = +value; }

  #emit(t) { this.dispatchEvent(new Event(t)); }
  // used by the simulator, which replaces the USB port
  attach(writer, hello) { this.#writer = writer; this.settings = hello; this.simulated = true; this.#emit('change'); }
}
