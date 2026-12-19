# Problem 10 design: one-touch bare PCB tester

Status: concept checked by calculation and simulation. **Nothing has been built or measured yet.**

## Idea
One moving probe touches every pad once. The board lies on a grounded copper plate with a thin insulator between them.
Each net then has its own capacitance to the plate:
- **Open:** pads of the same net disagree, or a net reads lower than its layout predicts.
- **Short:** two nets both read too high, and match each other.
- **Suspects only:** the robot parks on one pad, the screen shows the second pad, and the operator touches it with a wired hand probe for a resistance check.

## Machine
| Part | Design |
|---|---|
| X axis | Probe carriage on a fixed bridge; 28BYJ-48, printed rack, 12-tooth module-1 pinion |
| Y axis | Bed slides; same drive |
| Z axis | MG90S servo lowers a filed header pin on a compression spring (no pogo pins in the shop) |
| Bed | Our custom PCB: solid ground copper, covered with **even layers of insulating tape** (solder mask alone is too thin), plus known calibration pads and a clamp to press the board flat |
| Controller | Glyph ESP32-S3; one pin does both capacitance sensing and ADC |
| Test area | 60 x 60 mm, single-sided access, pads 1.5 mm or larger |

Pins: motors 8, servo 1, robot probe 1, hand probe 1, limit switches 2 = 13 of the 20 available.

## Measurement steps
1. Home, then find three known pads electrically by scanning for the reading to jump. Fit offset, rotation and scale. No camera.
2. At each pad, read just above it, touch, read again. The difference cancels cable capacitance. Motor coils are off while reading.
3. No jump on contact: retry at shifted points before calling a fault.
4. Compare with the KiCad netlist, flag suspects, confirm by resistance, save a report with the fault drawn on the board.

## AI
A small regression model predicts each net's capacitance from trace length, width, layer and pad count, then flags outliers. It improves with each good board. An LLM may word the report but never decides pass or fail.

## Evidence
| Claim | Source or result |
|---|---|
| Plate + insulator + single probe finds opens and shorts | Honeywell patent https://patents.google.com/patent/US4229693A/en |
| One pin can sense capacitance and read voltage | ESP32-S3 datasheet lists GPIO1-10 as both TOUCH and ADC1: https://documentation.espressif.com/esp32-s3_datasheet_en.pdf |
| Glyph S3 exposes 20 GPIOs, 9 of them ADC1 | https://learn.pcbcupid.com/documentation/modules/glyph/glyph-esp32s3/glyph-esp32-s3-pinouts |
| 28BYJ-48: about 2038 steps/rev, 15 rpm, 1-2 degrees backlash | Tutorials, not datasheets: https://electricalflux.com/mcu-peripherals/28byj-48-stepper-motor-sizing-wiring |
| Gives 0.018 mm/step, 9.4 mm/s, 0.1-0.2 mm backlash | Our calculation, 6 mm pinion radius |

### Simulation (problem10-simulation.py; 1,500 boards per case, 35 nets, 5% layout-model error)
| Sensor noise | Opens found | Shorts found | False suspects per good board |
|---|---|---|---|
| 0.05 pF | 100% | 100% | 0.01 |
| 0.1 pF | 99.7% | 100% | 0.02 |
| 0.2 pF | 95.8% | 100% | 0.02 |
| 0.5 pF | 77.5% | 91.5% | 0.09 |

With 10% model error, false suspects rise to about 0.5 per board.

| Position error (1 sigma per axis) | First touch lands on a 1.5 mm pad |
|---|---|
| 0.2 mm | 99.9% |
| 0.3 mm | 95.6% |
| 1.0 mm | 24.5% |

Time: estimated 3.9 min for 122 pads. Two-probe testing of the same 35-net board needs 682 tests (87 continuity + 595 net pairs), or 32 min at OpenFPT's 2.8 s. OpenFPT did not run this; it is our calculation. Checking neighbouring nets only would shorten it.

Limits of the simulation: capacitance per mm is estimated, coupling between nets is ignored, and boards are random. It shows what we must achieve, not what we have.

## Parts (Rs)
| Item | Cost |
|---|---|
| Glyph ESP32-S3 | 899 |
| 28BYJ-48 kit x2 | 598 |
| 5 V 2 A adapter | 399 |
| MG90S servo | 299 |
| M3 screws + nuts x16; M2 screws + nuts x4 | 200 |
| Jumper packs x2 | 118 |
| Perfboard x4 (1 circuit, 3 test boards) | 116 |
| Limit switches x2 | 58 |
| Through-hole resistors, 3 packs | 60 |
| Panel DC jack | 49 |
| Insulation tape | 49 |
| Headers, male + female | 48 |
| Compression springs x3 | 30 |
| 100 uF capacitor | 29 |
| Order fee | 99 |
| **Total** | **3,051** |

Saved: 1,949 = 10 budget points.

## Go / no-go tests
1. **Sensor (first):** perfboard, short wires as nets, grounded foil under tape. Go if noise is 0.1 pF or less and a cut wire is obvious. If not, try a TL072 amplifier.
2. **Motion:** one printed axis, 20 returns to one mark, always from the same side. Go if spread is 0.2 mm or less. If not, use larger pads.

## Known limits (say these openly)
- A high-resistance joint can look normal to a capacitance scan.
- 3.3 V isolation is not an IPC-9252 test.
- Resistance confirmation needs the operator.
- Capacitance testing itself is not our invention.

## Corrections after outside review (16 December)
- **Insulator:** by a flat-plate estimate, a 0.05 mm air gap cuts the reading by 81% with solder mask alone (two 0.02 mm layers), 52% with one tape layer, 29% with three layers and 12% through 1.6 mm FR4. Thicker is steadier but gives a smaller signal. Press the board flat.
- **Main fault rule:** compare pads of the same net first, because an air gap affects them equally. Use layout prediction second, after scaling to the whole board.
- **GND:** a large GND area may exceed the sensor's range. Check GND by resistance.
- **Budget:** Rs 3,051 includes the Rs 99 order fee but no tools. Only Rs 148 more can be spent before losing the tenth budget point.
- **Accuracy:** 0.018 mm is the step size of the printed rack drive, not its accuracy. 0.2 mm remains a target until measured.

### Prior art we checked
- Seica 2007: capacitance per track, one touch per pad, resistance only to locate faults, no golden board: https://www.pcdandf.com/pcdesign/index.php/2007-archive-articles/2531-fully-automated-pcb-test
- IBM US6005394A: higher than the learned value = short, lower = open; allows +/-20% below 3 pF: https://patents.google.com/patent/US6005394A/en
- Boeing US4583042A: conductive elastomer plane to remove air gaps on warped boards: https://patents.google.com/patent/US4583042A/en
- None of the pages we read predicts the expected value from design data. That is not proof that nobody has done it.

Pitch line: "An established industrial method, rebuilt with an ESP32 for small fabs, with expected readings predicted from the KiCad layout."
