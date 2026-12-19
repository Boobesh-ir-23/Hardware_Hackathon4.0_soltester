// SIMULATED machine, only loaded when the address ends in ?sim=1. It is never used with the real board,
// and the page shows a banner while it is active. It answers the same commands as the firmware.
import { PX, connected } from './board.js';

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

export class Simulator {
  speed = 12;                                                // times faster than the real machine
  noise = 25; drift = 0; offset = { x: 0.35, y: -0.25, deg: 0.6 };
  x = 40; y = 30; z = 0; homed = false; stop = false; board = null; cuts = []; bridges = [];
  settings = Object.fromEntries(Object.entries({ xsteps: [72.08, 20, 400], ysteps: [72.08, 20, 400], xdir: [1, -1, 1], ydir: [1, -1, 1], xmax: [100, 10, 110], ymax: [100, 10, 110], speed: [9, 1, 14], homespeed: [3, 0.5, 6], backlash: [1, 0, 3], zup: [0, 0, 60], zdown: [32, 5, 35], zpress: [4, 0, 10], zdir: [1, -1, 1], pullup: [2200, 100, 1e5], probeohm: [470, 0, 5000] }).map(([k, v]) => [k, { value: v[0], min: v[1], max: v[2] }]));

  constructor(machine) { this.m = machine; machine.attach({ write: async b => this.#input(new TextDecoder().decode(b)) }, this.settings); }

  // Places a board, rebuilt from its copper with any cuts and bridges applied
  load(board) { this.board = board; this.#build(); }
  cut(u, v, size = 0.8, layer = this.board.side) { this.cuts.push({ u, v, size, layer }); this.#build(); }
  bridge(u, v, size = 0.8, layer = this.board.side) { this.bridges.push({ u, v, size, layer }); this.#build(); }
  clear() { this.cuts = []; this.bridges = []; this.#build(); }

  #build() {
    const b = this.board; if (!b) return;
    let total = 0; const parent = [0], find = a => { while (parent[a] !== a) a = parent[a]; return a; };
    const edit = (on, q, v) => { const r = q.size / 2 * PX; for (let y = Math.floor(q.v * PX - r); y <= q.v * PX + r; y++) for (let x = Math.floor(q.u * PX - r); x <= q.u * PX + r; x++) if (x >= 0 && y >= 0 && x < b.w && y < b.h) on[y * b.w + x] = v; };
    this.layers = b.copper.map(l => { const on = l.on.slice(); this.cuts.forEach(q => { if (q.layer === l.side) edit(on, q, 0); }); this.bridges.forEach(q => { if (q.layer === l.side) edit(on, q, 1); }); const c = connected(on, b.w, b.h), base = total; total += c.count; for (let i = base + 1; i <= total; i++) parent[i] = i; return { l, base, label: c.label }; });
    for (const q of b.holes) if (q.plated) { let first = 0; for (const k of this.layers) { let id = 0; for (const r of [0, q.d / 2 + 0.1]) for (let a = 0; a < 12 && !id; a++) { const i = b.index(q.u + r * Math.cos(a), q.v + r * Math.sin(a)); if (i >= 0) id = k.label[i]; } if (!id) continue; if (!first) first = id + k.base; else parent[find(id + k.base)] = find(first); } }
    const area = new Float64Array(total + 1);
    for (const k of this.layers) for (const i of k.label) if (i) area[find(i + k.base)] += (k.l.down ? 1 : 0.42) / PX / PX;
    this.top = this.layers.find(k => k.l.side === b.side); this.find = find; this.area = area;
  }

  // Where the board really lies: shifted and turned a little
  #under(x, y) { const b = this.board, t = this.offset.deg * Math.PI / 180, X = x - this.offset.x, Y = y - this.offset.y, rx = X * Math.cos(t) + Y * Math.sin(t), ry = -X * Math.sin(t) + Y * Math.cos(t); return { u: b.width - rx, v: ry }; }
  // Machine position of a board point, for tests
  over(p) { const t = this.offset.deg * Math.PI / 180, rx = this.board.width - p.u, ry = p.v; return { x: rx * Math.cos(t) - ry * Math.sin(t) + this.offset.x, y: rx * Math.sin(t) + ry * Math.cos(t) + this.offset.y }; }
  #net() { const p = this.#under(this.x, this.y), b = this.board; if (!b) return 0; const bare = b.pads.find(q => p.u >= q.box[0] - 0.05 && p.v >= q.box[1] - 0.05 && p.u <= q.box[0] + q.box[2] + 0.05 && p.v <= q.box[1] + q.box[3] + 0.05 && Math.hypot(p.u - q.u, p.v - q.v) < Math.max(q.room, q.box[2] / 2, q.box[3] / 2) * 1.2); if (!bare) return 0; const i = b.index(bare.u, bare.v); let id = this.top.label[i]; for (let r = 1; !id && r < 30; r++) id = this.top.label[i + r] || this.top.label[i - r]; return id ? this.find(id + this.top.base) : 0; }

  #say(o) { setTimeout(() => this.m.receive(JSON.stringify(o))); }
  #pos() { this.#say({ ev: 'pos', x: this.x, y: this.y, z: this.z, homed: this.homed }); }
  async #wait(s) { await new Promise(r => setTimeout(r, s * 1000 / this.speed)); if (this.stop) throw Error('Stopped. Home again before moving.'); }
  async #go(x, y) { const d = Math.max(Math.abs(x - this.x), Math.abs(y - this.y)), n = Math.max(1, Math.ceil(d / 9 / 0.06 / this.speed)), x0 = this.x, y0 = this.y; for (let i = 1; i <= n; i++) { await this.#wait(d / 9 / n); this.x = x0 + (x - x0) * i / n; this.y = y0 + (y - y0) * i / n; this.#pos(); } }
  async #lift(z) { for (let i = 1, a = this.z; i <= 4; i++) { await this.#wait(0.1); this.z = a + (z - a) * i / 4; this.#pos(); } }

  async #input(text) {
    if (text.includes('!')) { this.stop = true; return; }
    const [id, cmd, a, b] = text.trim().split(/\s+/), done = (o = {}) => this.#say({ id: +id, ok: true, ...o });
    this.stop = false;
    try {
      if (cmd === 'HOME') { await this.#lift(0); await this.#go(0, 0); this.homed = true; this.#pos(); return done(); }
      if (cmd === 'SET' || cmd === 'SAVE' || cmd === 'RELEASE') return done();
      if (cmd === 'RAISE') { await this.#lift(0); return done(); }
      if (!this.homed) throw Error('Home the machine first.');
      if (cmd === 'MOVE') { if (+a < 0 || +b < 0 || +a > 100 || +b > 100) throw Error('That point is outside the machine.'); await this.#go(+a, +b); return done(); }
      if (cmd === 'LOWER') { await this.#lift(5); return done(); }
      if (cmd === 'TOUCH') {
        const net = this.#net(), base = 22000 + this.drift; await this.#lift(5); await this.#wait(0.5);
        const c = net ? 90 * this.area[net] ** 0.85 * (1 + 0.006 * gauss()) : 0; await this.#lift(0);
        return done({ contact: !!net, hover: base + this.noise * gauss() / 5, hoverSd: this.noise, touch: base + c + this.noise * gauss() / 5, touchSd: this.noise, z: 5 });
      }
      throw Error('Not available in the simulation.');
    } catch (e) { if (this.stop) this.homed = false; this.#pos(); this.#say({ id: +id, ok: false, error: e.message }); }
  }
}
