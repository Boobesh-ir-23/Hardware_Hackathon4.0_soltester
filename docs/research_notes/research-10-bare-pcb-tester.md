# Problem 10: Low-cost automated bare PCB electrical tester

Researched 16 December 2026. Items marked **[our inference]** are engineering judgement, not sourced.

## 1. How PCB Cupid tests bare boards today

**No public source shows PCB Cupid testing bare boards itself. The boards appear to be made and tested by partner fabs, mainly LionCircuits.**

- PCB Cupid advertises prototypes "through vetted fabs", plus "vendor QA" and "quality audits" ([pcbcupid.com](https://pcbcupid.com/)). Its "Test" step lists DRC, ERC and signal-integrity analysis. Those check the design, not the physical board.
- Its ordering guide sends users to [LionCircuits](https://learn.pcbcupid.com/pcb-design/orders/ordering-from-lioncircuits-website). LionCircuits also makes the boards for this hackathon.
- A [founder interview](https://octopart.com/pulse/p/inside-indias-hardware-community) reportedly names the same manufacturing partner. We saw this only in a search summary because the page blocked us.

### LionCircuits' process
From [its own 2020 article](https://lioncircuits.medium.com/flying-probe-tester-85843ce7dfdc), so it may have changed:

1. The netlist and solder mask data go into the flying probe software, which picks test points and plans the probe path.
2. The board is loaded and calibrated on three marked points.
3. Four probes (two top, two bottom) check every net for opens, then check for shorts.
4. The software reports pass, or the fault type and location.

LionCircuits says every board goes through this, plus AI optical inspection.

**What this means for us:** the host's partner already has a working flying probe tester. "We built a flying probe" is not a new idea to these judges. The gap in the problem statement is the small fab that cannot afford one.

### Ask a mentor today
- Who tests PCB Cupid's boards, and does PCB Cupid re-check them on arrival?
- What machine does LionCircuits use, and how long does one board take, including setup?
- Which faults escape, and how many reported faults are false?
- What price would a small fab actually pay?

## 2. Existing solutions and their drawbacks

| Solution | How it works | Cost found | Main drawbacks |
|---|---|---|---|
| Manual multimeter | Operator probes pad pairs | Very low | Slow, misses faults, no record |
| Bed-of-nails / grid fixture | Pins touch all points at once; seconds per board | $500-5,000+ ([PCBSync](https://pcbsync.com/ipc-9252/)) to $10,000-20,000 ([ALLPCB](https://www.allpcb.com/blog/pcb-manufacturing/flying-probe-vs-fixture-testing-cost.html)) per design | New or modified fixture per design, weeks of lead time, poor on small pads |
| Commercial flying probe | 2-8 moving probes follow the netlist | $23,000-25,000 ([basic listing](https://kexindg.en.made-in-china.com/product/JmnRYMSCaVWb/China-PCB-Bbt-Machine-Fly-Probe-Tester-Used-Bare-Board-Fly-Probe-Tester.html)), $78,000-85,000 ([4-probe](https://kexindg.en.made-in-china.com/product/kQMURLqGaIVS/China-High-Speed-PCB-Fly-Probe-Tester-Fpt-Fly-Probe-Testing-Equipment-Machine-Bare-Board-Testing-Machine.html)), $100,000-500,000 (high end, ALLPCB) | Capital cost, about 5-15 min per board, can mark pads; the 4-probe unit weighs 1,800 kg |
| Capacitance / signature test | One probe per net; compares capacitance with a reference | Usually a mode of a flying probe | Usually needs a known-good board; weak on high-resistance leakage ([IBM patent](https://patents.google.com/patent/US5202640A/en)); restricted for high-reliability boards |
| Optical inspection (AOI) | Camera compares copper with the design | Not researched | Does not measure electrical connection; cannot see inside vias or inner layers **[our inference]** |

Fixture prices vary widely between vendor blogs. Treat them as rough ranges.

## 3. Open-source and DIY attempts

| Project | State | Gap |
|---|---|---|
| [PROBoter](https://www.schutzwerk.com/en/blog/proboter-02/) | Real prototype, up to 4 probes, 0.1-0.2 mm measured accuracy | About EUR 5,000 in materials; built for security reverse engineering; no netlist pass/fail stated |
| [bbenchoff/FlyingProbe](https://github.com/bbenchoff/FlyingProbe) | Two Ender 3 printers; X/Y motion only | Probe axis not built; no wiring or software |
| [apertus pcb-prober](https://github.com/apertus-open-source-cinema/pcb-prober) | Camera-guided, 3D printer mechanics, CSV input | No netlist comparison described |
| [yazidta tester](https://github.com/yazidta/Flying-Probe-Tester) | Two probes, STM32 | Single-layer boards only; no accuracy or speed stated |
| [SUVITH63 FPTester](https://github.com/SUVITH63/Flying-probe-tester) | Software: reads KiCad/Gerber, plans the test | No physical machine described |

**Correction (added later on 16 December):** OpenFPT, below, already goes from KiCad file to probing to an AI fault report, as a prototype. What we have not found is a cheap tester that checks *every* net on a *bare* board for opens and shorts. The rules prohibit previously public projects, so we cannot rebuild one of these.

### OpenFPT: 1st prize, Hardware Hackathon 3.0 (9-12 April 2026)

Sources: [build page](https://events.pcbcupid.com/builds/openfpt/), [29-page report](https://files.pcbcupid.com/Events/hackathon/Hackathon_3.0/Documentation/Team-04).

Two five-bar arms driven by hobby servos, one pogo pin each, an ESP32-C6, a KiCad parser, and an LLM that writes the test plan and explains faults. Claimed cost under $200.

| Drawback | Evidence | What problem 10 asks for |
|---|---|---|
| About 1-2 mm accuracy | Team's own figure; open-loop servos | Reliable contact on dense boards |
| No full coverage | LLM picks "meaningful" pairs; results table shows five tests | Every net checked against the netlist |
| No systematic shorts test | Only one test type; one unconnected pair shown | Open, short and wrong-connection detection |
| Does not measure resistance properly | Drives 3.3 V and reads an ADC; no reference resistor described **[our inference]** | Trustworthy electrical limits |
| ADC setting conflicts with results | Report says linear range is about 750 mV, yet lists readings up to 3.25 V | Same |
| Fault diagnosis not proven on real faults | Open circuits were simulated by editing the results | Real faults at precise locations |
| Slow | 2.8 s per pair; 4,950 pairs (100 nets) would take about 3.9 hours **[our calculation]** | Faster than manual testing |
| No automatic board alignment | Fiducial vision is listed as future work | Minimal setup between designs |
| Aimed at assembled-board circuits | Tests pull-ups, LEDs and regulators | Unpopulated boards |

## 4. The hard technical problems

1. **Shorts testing explodes.** 100 nets means 4,950 net pairs. Commercial machines test only neighbouring nets (default spacing 1.27 mm) or use capacitance.
2. **Positioning.** A EUR 5,000 prototype reached 0.1-0.2 mm. We should expect worse and choose larger pads.
3. **False faults.** Solder mask, oxide and residue block probe contact and look like opens. An old HP study put these at about [15% of reported errors](https://iconnect007.com/article/137946/happys-tech-talk-22-computeraided-bare-board-testing-revisited/137943/pcb). Retrying at a shifted point is essential.
4. **Isolation needs voltage.** A multimeter-style beep test is not an industrial isolation test.

| IPC-9252 level | Max continuity | Min isolation | Automated test voltage |
|---|---|---|---|
| A (Class 1) | 50 ohm | 2 Mohm | 40 V |
| B (Class 2) | 20 ohm | 2 Mohm | 40 V |
| C (Class 3) | 10 ohm | 10 Mohm | 40 V |

These come from [PCBSync's summary](https://pcbsync.com/ipc-9252/), not the standard itself. Do not claim IPC compliance in the pitch.

## 5. Can we build it here?

Limits from the [event page](https://events.pcbcupid.com/events/hardware-hackathon-4/):

- **Budget:** Rs 5,000 components, Rs 3,000 printing and laser cutting, Rs 2,000 PCB. Saving up to Rs 2,000 on components earns up to 10 points.
- **PCB design due:** Thursday 17 December, 12:30 PM. Boards arrive Friday, 5:30-6:30 PM.
- **First review:** Friday 11:30 AM, before our PCB arrives. We need a module or breadboard version by then.
- **Scoring:** technical implementation 40, presentation 30, innovation 10.
- **AI:** the rules ask for an "AI hardware design".

### Suggested direction [our inference]
**One moving probe that screens by capacitance, with a resistance check only where something looks wrong.**

- The board sits on an insulated metal plate. The probe touches each pad once and measures that net's capacitance to the plate.
- Two pads on one net with different readings suggest an open. Two nets with the same, raised reading suggest a short.
- Touches grow with the number of pads, not net pairs, and one head needs fewer motors than two.
- Expected values come from the design file, aiming to avoid a known-good board.
- Suspect nets get a resistance check, using a second probe or a hand-placed clip.
- Output: a board picture with the fault marked, plus a saved report.

Capacitance screening already exists commercially. Our claim would be low cost and no golden board, not a new physical principle.

**Biggest risk:** small nets may be only around a picofarad, close to cable noise. Test this first, by hand with no motors. If an intact track and a cut track cannot be told apart, switch to two-probe resistance testing.

**Keep the demo small:** one-sided access, board up to about 100 x 100 mm, pads of 1.5 mm or larger, and one board each for good, open and short.

## 6. Verdict on problem 10

**Strong candidate, but only with a tight scope.**

- **For:** clear need, directly relevant to the host and LionCircuits, and an easy demo (cut a track, the machine finds it).
- **Against:** OpenFPT won with a similar idea in April 2026, so a second two-arm tester with an LLM will look like a repeat. We need a clear, measured improvement.
- **Against:** precise motion, sensitive measurement and software must all work in three days, and the judges know the professional machine.

## What we could not confirm
- PCB Cupid's internal incoming inspection, if any.
- LionCircuits' current machine, speed and false-fault rate.
- Exact IPC-9252 limits from the standard.
- Component prices and stock in the event shop.
