# Build plan: bare PCB tester (problem 10)

Written Wed 16 Dec 2026, 11 PM. Follows `PROJECT-CONTEXT.md`. Labels: [Measured], [Calculated], [Proposed].

## Goal
One moving probe touches each pad, compares the board with its KiCad netlist, and marks opens and shorts on screen.

**Minimum demo:** a judge cuts a track, the machine scans, and the report marks the fault.

## Where we are
- **Frame:** CAD fixed for small boards (`OnHand/Shop`, about Rs 1,401 of the Rs 3,000). Use only these new files. Not cut or printed yet.
- **Board:** Glyph S3 runs. It has 4 MB flash [Measured], which matches the Glyph-S3-PSRAM version.
- **Sensor:** responds strongly, but has not passed yet (next section).
- **Firmware** (`Firmware/`): runs on the Glyph. `TEST X`, `TEST Y` and `TEST Z` turned both motors and moved the servo off the machine (17 Dec, seen by the team). Homing not working yet: GPIO6 and GPIO7 both read as pressed.
- **Website** (`Website/`): written, tested with a simulated machine only.
- **Controller PCB** (`PCB/`): designed, KiCad checks clean. **Submitted 17 Dec (Tester-Controller-FINAL.zip).** Not yet checked against the real parts.
- **Build order:** `Output/Assembly guide/` (video and step-by-step page). Order tested in `OnHand/guide/check.py`: all 68 + 17 parts used, none blocked on the way in.
- **Files to hand in:** `Output/` (start with its `README.md`).

## First sensor log [Measured, GPIO1, contact conditions not recorded]
| Level | Mean | Spread between readings (SD) |
|---|---|---|
| Low | about 22,045 | 66 |
| Middle | about 25,700 | 600 |
| High | about 35,690 | 124 |

- **Good:** the levels are far apart, and all three came back on later contacts.
- **Not proven:** we do not know what was touched for each level. A finger or foil could cause the large jumps, so this does not show that a cut track can be found.
- **Problem:** the last 30+ blocks read exactly 26461 with zero variation. The sensor had stopped updating. Possible cause: the probe touched GND or foil. Not confirmed.
- **Done:** `ProbeCheck` now uses GPIO1, detects a frozen reading, restarts the sensor and rejects bad values. It compiles; it has not run on the board.

## Deadlines
| When | What |
|---|---|
| **Thu 10 AM** | Shop, laser and printer open. Submit files first thing |
| **Thu 12:30 PM** | **PCB design submitted. Late boards are not made** |
| Thu 12:30-1:30 and 3-4 PM, Fri 6-7 PM | Workshops. Send 1-2 people; 3 points lost for each one missed |
| Thu 5 PM | Shop and laser close. Laser pickup 8 PM |
| **Fri 11:30 AM** | First review, before our PCB arrives |
| Fri 5:30-6:30 PM | PCBs arrive. Shop has closed (5 PM) |
| **Sat before 1 PM** | Final submission. Demos 2-4 PM |

## Who does what
| Role | Owns |
|---|---|
| A. Electronics | Controller PCB, wiring, sensor test |
| B. Mechanics | Cutting, printing, assembly, motion test |
| C. Software | Firmware, KiCad reader, fault logic, report |
| D. Story (or shared) | Workshops, photos, documentation, slides, video |

## Controller PCB (designed, `PCB/`)
100 x 70 mm, 2 layers. Lies flat, parts up, in a closed case on the right side of the machine. M3 holes, from the top left corner: (5,5), (95,5), (5,65), (95,65). Probe, hand probe, foil and home switches plug in along the top edge. Max size is not announced: **ask before ordering.**

It works for both capacitance and resistance testing, so it does not have to wait for the sensor result.

### Pin map
Changed from `PARTS-LIST.md`: motor wires move off GPIO6 and 7, so the pins nearest the probe carry only the quiet limit switches.

| Function | GPIO | Glyph pin |
|---|---|---|
| **Robot probe** (touch + ADC) | 1 | 3 |
| Hand probe (ADC) | 2 | 4 |
| X limit, Y limit | 6, 7 | 5, 6 |
| Servo signal | 8 | 7 |
| Motor Y IN1-IN4 | 9, 10, 17, 18 | 8, 9, 21, 22 |
| Motor X IN1-IN4 | 13, 14, 15, 16 | 17, 18, 19, 20 |
| GND | - | 16, 28 |
| 3V3 | - | 14, 15 |

Leave unconnected: GPIO4, 5, 35, 36, 37, 43, 44, and BAT, EN, RST. VB (pin 10) is not connected: there is no diode.

### Circuit
| Block | Connection |
|---|---|
| Glyph sockets | 1x12 (pins 1-12) and 1x16 (pins 13-28). **Measure row spacing and pin alignment on the real board** |
| Motor power | DC jack 5 V -> both ULN2003 boards and the servo, with one 220 uF capacitor at the jack (C1) and one at the servo (C2), and 100 nF at each motor header and the servo (C3, C4, C5). The panel jack sits in the case wall and is wired to screw terminal J2: centre lug to +5V, sleeve lug to GND |
| Glyph power | Laptop USB only, so keep USB connected. The jack feeds only the motors and the servo. There is no diode. Never wire +5V to the Glyph's USB pin |
| Ground | Jack, drivers, servo, Glyph and bed foil all joined. Foil wire goes to J8 |
| Robot probe | 470 ohm (R4) in series, near the Glyph, against static. **No capacitor, no ground copper under it, away from motor tracks.** The MSR pads on the back of the Glyph must not be soldered together: they connect battery measurement to GPIO1 |
| Hand probe | GPIO2 with 2.2 k to 3V3. Optional, for checking a fault by hand |
| Home switches | **One per axis** (team decision, 17 Dec). X on GPIO6, Y on GPIO7, wired COM to GND and NO to the pin, 10 k pull-ups R2 and R3. Firmware limits the far end to 100 mm |

**Resistance check:** set GPIO1 to output LOW and read GPIO2. Connected reads near 0 V; open reads near 3.3 V. Then return GPIO1 to touch mode. The firmware takes R4 (470 ohm, setting `probeohm`) off the result. Set it to 0 while the probe is wired without R4.

### Before submitting
- [x] Lion Circuits template and Standard Service rules; ERC and DRC clean. The template's silkscreen line limit (0.752 mm) was set to Lion's published 0.152 mm
- [ ] Buy for the board: 2x 220 uF, 3x 100 nF ceramic (marked 104), 470 ohm, 2.2 k, 2x 10 k, 2-pin screw terminal (5 mm pitch), male and female headers. For the home switches: 4x M2 x 12 screws and nuts. For the servo arm: 1x M2 x 10 screw and 1 nut
- [ ] Paper print at 1:1; place the real Glyph, screw terminal, capacitors and headers on it
- [x] DC jack measured from a photo: 10.6 mm thread, 13 mm flange. Case hole is 11.2 mm
- [ ] Second person checks every pin against the table above
- [x] Gerbers read back: 73 pads, all match KiCad
- [x] Submitted `Output/PCB/Tester-Controller-FINAL.zip` (17 Dec, confirmed by the team)

**Ask too:** can we order a small test board within the Rs 2,000? Real tracks with good, open and short copies make the best demo.

## Schedule
### Tonight
1. **A:** labelled sensor test (below).
2. **A + C:** schematic, then PCB layout.
3. **B:** measure the Glyph, motor lugs, jack and real probe. Check that every fastener in `OnHand/START.md` is in hand.

### Thursday
1. **9:45 AM, B:** be at the shop. Submit the laser and print files from `Output/`. Ask for the small fit pieces first.
2. **By noon, A:** submit the PCB.
3. **Afternoon, B:** print gears, test the motor and rack. Collect acrylic at 8 PM, dry-fit, then bond.
4. **Afternoon, C:** firmware for homing, move and touch. Laptop program reads the KiCad file.
5. **Before 5 PM, A:** buy anything missing. Build a perfboard controller for Friday's review.

### Friday
1. **By 11 AM:** X, Y and probe move under control. Show the sensor telling a good track from a cut one.
2. **Afternoon:** 20-return accuracy test, first automatic scan. Buy last parts **before 5 PM**.
3. **Evening:** fit the PCB, run known good, open and short boards, record the results.

### Saturday
1. **Until 10 AM:** fixes only, no new features.
2. **10 AM-noon:** video, photos, documents. **Submit at noon**, not 12:59.

## Software, smallest version first
1. **Firmware:** home, move, touch (hover, contact, difference), park and measure resistance. Motors off while sensing. Reject frozen readings.
2. **Laptop:** the website reads the Gerber zip, orders the touches and talks over USB.
3. **Fault rules:** pads of one net disagree = open. Two nets both high and matching = short. Suspects get a resistance check.
4. **Report:** board drawing with the fault in red, plus a saved file.
5. **AI:** small model predicts each net's reading from its layout. Add only after 1-4 work.

### Run it
1. Firmware now comes from FirmGen: follow `FirmGen/PLAN.md`. (`Firmware/` is our older version.) Close the Serial Monitor.
2. Double-click `Website/start.bat`, then use Chrome or Edge at http://localhost:8123.
3. Connect machine, choose the Gerber zip, then follow the steps on screen.
4. No machine yet: open http://localhost:8123/?sim=1. It is marked as simulated on every screen and report. Never show its results as real.

### First run on the real machine, in this order
1. Motors off the racks: check both directions and both home switches. Change the direction in Machine settings if needed.
2. Move 50 mm and measure with a caliper. New steps per mm = old x 50 / measured.
3. Lower and lift the probe over an empty bed.
4. Scan a board you have checked by hand and save it as the good board. Without one, the site may say "Needs a check" instead of "Good".

### Results so far [Simulated]
- Gerber reader: 1,033 pads and 416 nets on 6 KiCad demo boards, all matching KiCad.
- 58 of 60 cuts found, marked within 1.6 mm. The other 2 were flagged for a check.
- 74 of 74 shorts found with the ideal simulator. With 10-25% random error per net and a saved good board, 72 of 72. Without a good board, 4 of 72 passed as good, so the site now withholds "Good" when readings do not follow the design closely.

## Go / no-go
| Test | When | Pass | If it fails |
|---|---|---|---|
| Good vs cut track | Tonight; latest Thu 1 PM | `ProbeCheck` prints PASS | Use resistance testing. Same robot and PCB, but a clip moves by hand |
| 20 returns to one mark | Fri 2 PM | Spread within 0.2 mm | Use 2 mm pads or larger |
| Automatic scan | Fri 10 PM | Finds the fault 8 times out of 10 | Demo a few chosen nets, and say so |
| AI model | Sat 9 AM | Better than the simple rules | Leave it out of fault decisions |

**Cut first if late:** AI model, then automatic alignment, then full 100 x 100 mm area. Never cut the sensor, the motion or the report.

## Sensor test tonight
Foil to GND, three even tape layers, bare board pressed flat. Short wire from GPIO1 to the probe. Nobody touches the metal, and the probe must not touch foil.

1. Hold just above the pad, send `b`. Touch the **good** track's pad, send `g`. Lift and repeat 20 times.
2. Cut the track near the probed pad. Check the cut with the multimeter.
3. Same pad: `b` above it, `f` touching it, 20 times.
4. After 20 of each, it prints PASS or HOLD. Save the whole log.

## Ask the organisers
1. Maximum PCB size?
2. Can we order a second small test board?
3. Can we use our own foil, probe and bare PCBs?
4. Must the product itself use AI?
