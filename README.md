# SolTester

Low-cost, single-probe capacitive bare PCB tester built for Problem Statement 10 at PCB Cupid Hardware Hackathon 4.0 (KCT Coimbatore, 16-19 Dec 2026).

Repo: `https://github.com/Boobesh-ir-23/Hardware_Hackathon4.0_soltester`

![SolTester full 3D assembly](cad/renders/OnHand.png)

## Status on 19 Dec 2026

This repository contains the mechanical CAD, controller PCB KiCad files and Gerbers, PlatformIO test firmware, FirmGen ESP-IDF v5.5 project, Gerber-to-capacitance browser app, and raw scan logs collected during the hackathon.

Physical motion is currently paused. On 19 Dec, the MG90S servo heated up during an experimental `-90` degree stroke trial (~305 us pulse vs 500-2,500 us on one MG90S datasheet). No golden-board reference has been saved yet, and the full 73-pad scan has not completed. All numbers below come from measured logs or cited sources.

Missing submission items still to add before final judging:
- Demo video (1-2 min, FirmGen + board running): `[PENDING]`
- FirmGen active Task List plan screenshot (iteration prompts are uploaded in `firmgen/screenshots/`; add a screenshot of the open Task List panel if available): `[OPTIONAL / PENDING]`
- Team group photo and final selection of 4-6 photos: `[PENDING: candidate build photos are in photos/candidates/]`
- Final Gerber confirmation (`pcb/gerbers/` holds `Output/PCB/gerbers/` plus `Tester-Controller-FINAL.zip`)

## Demo video

`[PENDING: add 1-2 min demo video link here]`

## Problem and target users

Bare-board defect rates are reported at 5% for single-sided boards and 5-10% for plated-through-hole boards (Renbi and Delsing, IMAPS 2011). Catching a defect later in assembly costs roughly 10 times as much (NXP). A single Vcc-GND fab short can blow a fuse or destroy parts on first power-up (KiCad forum thread below).

Commercial flying-probe testers are priced well outside student labs and small prototype shops: Rs 11,50,000 excluding tax on IndiaMART, and roughly $50k-$500k in published ranges (OpenFPT report, Accio).

PS 10 asks for an affordable, automated system that checks bare PCBs for opens, shorts, and wrong connections against expected net data, reports fault locations, and handles different board designs with minimal fixture changes.

Target users: student hardware labs, independent prototype builders, and small-batch assembly shops that want bare-board screening before soldering components.

## How it works

The bare PCB lies flat on a grounded aluminium plate with a thin insulating sheet underneath. Each copper net forms a capacitor to ground proportional to its copper area and coupling to nearby ground.

Instead of two probes checking pairs (`O(M^2)`), one probe touches each exposed pad once (`O(N)`).

### Sensing

The primary sensor is the ESP32-S3 capacitive touch peripheral on GPIO 1 of the Glyph ESP32-S3. Per the ESP-IDF v4.4 touch documentation, the peripheral fixes the number of charge/discharge cycles and counts 8 MHz clock cycles, so higher capacitance gives a higher raw count. Each `c` command measures:

1. Hover reading with the probe up.
2. Touch reading with the probe down on the pad.
3. `delta = touch - hover` after lifting the probe.

Subtracting the hover baseline cancels slow cable and sensor drift.

A note on TL072 op-amp fallback: early design notes considered a TL072 charge-timing fallback, but the TL072 datasheet requires at least 10 V on older revisions (4.5 V on newer revisions, with limited input range). That makes it a poor fit for a 5 V rail, so it was not bought or fitted (`docs/PARTS-LIST.md`).

### Fault detection logic

Comparing two pads with `|C_A - C_B| == 0` alone is not enough. Two separate nets of equal copper area also give zero difference, and a track snapped dead center splits into two equal halves (`C_A ≈ C_B < C_exp`), producing a false pass.

Following IBM US 6,005,394 and Digital Equipment Corp. US 5,256,975, each pad reading is compared against an expected net capacitance `C_exp` learned from a known-good board (golden-board baseline) or cross-checked against parallel-plate estimates from the Gerber copper area:

- Measured below `C_exp`: possible open circuit (including center splits).
- Measured above `C_exp`: possible short circuit (merged nets add capacitance).
- Measured near the bare stray baseline (~0 pF delta): missed contact or oxidized pad, trigger retest instead of false fail.
- Frozen sensor reading (no noise, stuck value): flagged as probe touching metal or shorted to the bed (confirmed with a 100 uF capacitor test).

Any flagged net should be confirmed resistively with a meter or hand probe, similar to Seica's single-probe workflow.

### Gerber-only net extraction

The browser app (`website/captest.html`) reads the fabrication Gerber zip directly without requiring EDA project files. It traces copper layers, connects layers through plated drill holes, identifies exposed pads from solder mask openings, and reads net names when Gerber X2 attributes are present.

Checked against our own controller board KiCad file as the answer key (`docs/CAPACITANCE-TEST.md`):
- 73 of 73 bare top pads matched KiCad within 1 mm.
- 28 of 28 nets matched one-to-one (no split or merged nets).
- 17 net names read from Gerber X2 attributes; 11 single-pad unconnected nets numbered automatically.
- Copper area estimates agreed within roughly 5-12% on signal nets (used as reference only, never as the pass/fail rule).

![Optical alignment overlay on the manufactured bare controller PCB showing 28 of 28 U1 pads matched with 0.12 mm median error and 0.24 mm largest error](calibration_data/phone-check-preview.png)

*Optical alignment page projecting the Gerber pad map onto a real photo of the bare controller PCB taped on the bed (28/28 independent U1 pads matched, 0.12 mm median error, 0.24 mm largest error; tip landing not marked in this screenshot).*

### Comparison with OpenFPT (Hackathon 3.0 winner)

Facts below come from OpenFPT's published report (`Team-04`) and GitHub repository (`jishnu1711/Open-FPT`):

| Metric | OpenFPT (Hackathon 3.0) | SolTester (this project) |
|---|---|---|
| Probe architecture | 2 planar 2-DOF arms, sequential motion | 1 XY Cartesian carriage + 1 servo Z arm |
| Actuators | 4x MG996R + 2x SG90 servos | 2x 28BYJ-48 + ULN2003, 1x MG90S servo |
| Shared-workspace limit | "Relatively small" overlapping workspace (§15) | Single probe covers 93 x 100 mm travel |
| Reported accuracy | "Approximately 1-2 mm" (§14.1, unmeasured) | 0.7 mm typical alignment residual; 1-1.6 mm tip wander observed |
| Speed basis | ~2.8 s per test point pair (§14.3) | ~1 ms touch sample (Espressif #9067); actual full scan time not yet measured |
| 50 pads / 15 nets | 140 pairs = 6.5 min (continuity + net-pair isolation) | 50 pad touches |
| 120 pads / 30 nets | 525 pairs = 24.5 min (7,140 all-pair upper bound = 333 min) | 120 pad touches |
| Host plan limits | 5 to 8 tests max; Table 14.1 lists 5 PASS, 0 failed boards | Parses all 73 pads / 28 nets / 176 pairs from Gerber zip |

OpenFPT's §16 Future Work explicitly lists "capacitance via charge timing" and automatic PCB alignment.

Prior art note: single-probe capacitive testing is established in industry and patents, including Honeywell US 4,229,693 (1980, insulator film pierced from above rather than placed underneath), DEC US 5,256,975 (1993), IBM US 6,005,394 (1999), Seica's capacitive tester (PCD&F 2007), and IPC-9252 indirect testing. This project adapts the method within a sub-Rs 5,000 hackathon parts list and shop constraints (no pogo pins, muxes, belts, rails, or copper foil in the event shop).

## Hardware and wiring

### Controller pinout (installed build, from `docs/RUN-GUIDE.md`)

| Function | Glyph ESP32-S3 GPIO | Notes |
|---|---|---|
| Probe tip (touch sensor) | GPIO 1 | ESP32-S3 touch channel 1 |
| X home limit switch | GPIO 6 | Switch to GND |
| Y home limit switch | GPIO 7 | Switch to GND |
| Probe lift servo | GPIO 8 | Up `+40°`, manual down `-79°` |
| Y stepper (ULN2003 IN1-IN4) | GPIO 9, 10, 17, 18 | 28BYJ-48 |
| X stepper (ULN2003 IN1-IN4) | GPIO 13, 14, 15, 16 | 28BYJ-48 |
| Bed reference plate | GND | Aluminium sheet under thin insulating sheet |
| Host connection | USB (COM3, 115200 baud) | Local Python USB bridge (`website/serve.py`) |

Note: `docs/PARTS-LIST.md` contains an earlier 16 Dec planned pin map before PCB routing; the table above is the actual installed wiring.

Power warning: feed `J2` from a 5 V 2 A centre-positive supply only. Do not connect 12 V; the controller board has no onboard regulator ahead of the motors and servo.

Reference images:

<table>
  <tr>
    <td><img src="pcb/docs/Board-top.png" alt="Controller PCB top render" width="420"></td>
    <td><img src="pcb/docs/Board-bottom.png" alt="Controller PCB bottom render" width="420"></td>
  </tr>
  <tr>
    <td>Controller PCB top (Glyph S3 socket, 5 V terminal, motor/servo/probe/switch headers)</td>
    <td>Controller PCB bottom (routing and silkscreen)</td>
  </tr>
</table>

<p align="center"><img src="cad/renders/Glyph_S3_Pinouts.png" alt="Glyph ESP32-S3 pinout reference" width="640"></p>

Schematic PDF: [`pcb/docs/Schematic.pdf`](pcb/docs/Schematic.pdf)

## CAD, fabrication, and PCB files

| Asset | File |
|---|---|
| Full assembly CAD (`.STEP`, final built design) | [`cad/OnHand.step`](cad/OnHand.step) |
| Earlier CAD revisions (`.STEP`) | [`cad/previous_revisions/Compact.step`](cad/previous_revisions/Compact.step), [`cad/previous_revisions/Traverse.step`](cad/previous_revisions/Traverse.step) |
| Assembly renders | [`cad/renders/OnHand.png`](cad/renders/OnHand.png), [`How-the-servo-fits.png`](cad/renders/How-the-servo-fits.png), [`Where-the-home-switches-are.png`](cad/renders/Where-the-home-switches-are.png), [`Where-the-PCB-goes.png`](cad/renders/Where-the-PCB-goes.png) |
| Laser cut (3 mm acrylic, 68 parts) | [`cad/laser_cut_acrylic_3mm/Sheet600x450.dxf`](cad/laser_cut_acrylic_3mm/Sheet600x450.dxf), [`01_ACRYLIC_ONLY_3mm.stl`](cad/laser_cut_acrylic_3mm/01_ACRYLIC_ONLY_3mm.stl), [`Sheet-key.svg`](cad/laser_cut_acrylic_3mm/Sheet-key.svg) |
| 3D print (PLA, 17 parts) | [`cad/3d_print_pla/02_PLA_ONLY.stl`](cad/3d_print_pla/02_PLA_ONLY.stl) and [`cad/3d_print_pla/single parts/`](cad/3d_print_pla/single%20parts/) |
| KiCad project source | [`pcb/kicad_source/`](pcb/kicad_source/) (`Tester-Controller.kicad_pro`, `.kicad_sch`, `.kicad_pcb`) |
| Gerber files and fab zip | [`pcb/gerbers/`](pcb/gerbers/) (`Tester-Controller-FINAL.zip` + individual layers) |
| PCB BOM CSV | [`pcb/docs/Parts-on-board.csv`](pcb/docs/Parts-on-board.csv) |
| 1:1 print check PDF | [`pcb/docs/Print-at-100-percent.pdf`](pcb/docs/Print-at-100-percent.pdf) |

Controller PCB specs (submitted to Lion Circuits on 17 Dec): 100 x 70 mm, 2 layers, 1.6 mm thickness, 1 oz copper, green solder mask.

<table>
  <tr>
    <td><img src="cad/renders/How-the-servo-fits.png" alt="MG90S servo arm mount detail" width="280"></td>
    <td><img src="cad/renders/Where-the-home-switches-are.png" alt="X and Y home switch mounting locations" width="280"></td>
    <td><img src="cad/renders/Where-the-PCB-goes.png" alt="Electronics enclosure layout" width="280"></td>
  </tr>
  <tr>
    <td>Servo arm mount</td>
    <td>X and Y home switches</td>
    <td>Controller PCB and driver bay</td>
  </tr>
</table>

## Bill of materials (planned Variant A, shop prices)

From [`docs/PARTS-LIST.md`](docs/PARTS-LIST.md) (16 Dec shop list; separate fab budgets covered acrylic, PLA, and the controller PCB):

| Part | Shop code | Qty | Cost (Rs) |
|---|---|---:|---:|
| Glyph ESP32-S3 | HH4-GD004 | 1 | 899 |
| 28BYJ-48 + ULN2003 kit | GEA011 | 2 | 598 |
| 5 V 2 A adapter | GEP008 | 1 | 399 |
| MG90S servo | GEA003 | 1 | 299 |
| M3 x 6 screw | GEH018 | 16 | 96 |
| M3 heat insert 5 mm | GEH005 | 16 | 96 |
| M4 bolt 10 mm + M4 nut | GEH009, GEH022 | 4 + 4 | 64 |
| M2 x 6 screw + M2 insert | GEH015, GEH002 | 2 + 2 | 24 |
| Limit switch | GEIN006 | 2 | 58 |
| Compression spring 5 x 10 mm | GEH034 | 4 | 40 |
| Perfboard 4.5 x 5 cm | HH4-GZ021 | 4 | 116 |
| Male header | GEC025 | 2 | 48 |
| Female header | GEC024 | 1 | 24 |
| Female-to-female jumpers (20) | GEC023 | 1 | 59 |
| Red + black hookup wire (1 m each) | GEC040, GEC043 | 2 | 40 |
| 10 k and 2.2 k resistors | GEE045, GEE042 | 2 packs | 40 |
| 220 uF 50 V capacitor | GEE022 | 1 | 29 |
| Panel DC jack | shop item | 1 | 49 |
| 1-inch insulation tape | GEH049 | 1 | 49 |
| Cable ties | GEH033 | 4 | 20 |
| Order fee | event rule | 1 | 99 |
| **Total (Variant A)** | | | **3,146** |

Controller board components are listed in [`pcb/docs/Parts-on-board.csv`](pcb/docs/Parts-on-board.csv) (`U1` Glyph S3, `C1-C2` 220 uF, `C3-C5` 100 nF, `R1` 2.2k, `R2-R3` 10k, `R4` 470, `J2-J10`).

## Build and run instructions

Full step-by-step instructions, alignment guidance, and troubleshooting are in [`docs/RUN-GUIDE.md`](docs/RUN-GUIDE.md).

1. Flash [`firmware/platformio_captest/`](firmware/platformio_captest/) to the Glyph ESP32-S3 via VS Code + PlatformIO. Close the Serial Monitor before connecting the web app.
2. Connect the Glyph over USB. Verify mechanical travel and servo pulse limits before powering the motor/servo supply.
3. Run `website/start.bat` (starts `website/serve.py` on `http://localhost:8123` with the USB bridge; requires `pyserial`).
4. Open `http://localhost:8123/captest.html`, load the Gerber zip (e.g. `pcb/gerbers/Tester-Controller-FINAL.zip` or your own board's Gerber archive), place the PCB on the insulated grounded aluminium plate, connect, and press **Home**.
5. Align the board with 3-5 far-apart pads (click pad, jog until centered, save position).
6. Run **Spot-check** or **Test the chosen nets**; export raw data with **Save results (CSV)**.

### Serial commands (`platformio_captest`)

Every reply ends with `#DONE`:

| Command | Action |
|---|---|
| `h` | Home X then Y |
| `x,y` | Move to X, Y in mm (after homing) |
| `d` / `u` | Probe down (`-79°`) / up (`+40°`) |
| `c` | Measure capacitance here (`CAP hover= ... touch= ... delta= ...`) |
| `r` | Raw sensor reading without moving |
| `features` | Report supported supervised-mode capabilities |
| `c90 <id>` | Experimental numbered short stroke with automatic lift |
| `last90` | Return the last numbered `c90` result without moving |
| `?` | Report state (`homed`, `x`, `y`, `servo`) |
| `s` | Switch states |
| `!` | Stop active move |

## Firmware and FirmGen (CraftifAI)

### Repository layout

- [`firmware/platformio_captest/`](firmware/platformio_captest/): Installed PlatformIO firmware used for the 19 Dec physical capacitance trials.
- [`firmware/platformio_motion/`](firmware/platformio_motion/): Earlier PlatformIO motion bring-up firmware.
- [`firmware/firmgen_esp_idf/`](firmware/firmgen_esp_idf/): Full ESP-IDF v5.5 C port of `Firmware-CapTest` structured in FirmGen's layered architecture (`app/`, `bsp/`, `configs/`, `modules/`, `platforms/esp32/`). Active modules include `cap_protocol`, `xy_motion`, `servo_scale`, and `cap_stats` (pure C, zero heap); platform drivers include `cap_link`, `motion_hw`, `servo_hw`, `cap_sensor` (`TOUCH_PAD_NUM1`, `r`, `c`, `c90 <id>`, `last90`), and `led_blink`. Earlier bench files (`axis_limit`, `servo_motion`, `stepper_motion`, `motor_bench`, `servo_bench`) remain in tree inactive. Built image size: `0x3cc20` bytes (248,864 bytes); details in [`firmware/firmgen_esp_idf/firmware/docs/overview.md`](firmware/firmgen_esp_idf/firmware/docs/overview.md) and [`protocol.md`](firmware/firmgen_esp_idf/firmware/docs/protocol.md).
- [`firmware/calibration_sketches/`](firmware/calibration_sketches/): Standalone helper sketches (`ProbeCheck`, `ServoAngle`, `ServoSweep`).
- [`website/`](website/): Local web UI, Gerber parser, board-alignment math, optional live camera guidance (`js/livecam.js`), and 3D machine viewer (`models/machine.glb`).

### FirmGen deliverables

- Prompt archive and plan: [`firmgen/prompts/`](firmgen/prompts/)
- FirmGen iteration screenshots (task/clarification flow):
  - Note: an additional screenshot showing the expanded **Task List** plan view can be added if captured.

<p align="center"><img src="firmgen/screenshots/01_firmgen_ui_glyph_pinout_mismatch.jpg" alt="FirmGen desktop UI showing Glyph S3 pinout mismatch debug iteration" width="760"></p>

*FirmGen desktop UI showing `stepper_test`, ESP32-S3 detection, Live Intelligence panel, and the `Report LED not blinking` iteration (catching the USB-OTG GPIO15 vs Glyph S3 mismatch).*

<table>
  <tr>
    <td><img src="firmgen/screenshots/02_firmgen_gpio21_polarity_prompt.png" alt="FirmGen prompt confirming APP_LED_GPIO updated from 15 to 21 and asking LED polarity" width="420"></td>
    <td><img src="firmgen/screenshots/03_firmgen_motor_identification_prompt.png" alt="FirmGen motor identification prompt for ULN2003 boards" width="420"></td>
  </tr>
  <tr>
    <td>Updated `APP_LED_GPIO` from 15 to 21 and requested Glyph S3 LED polarity</td>
    <td>Motor identification prompt verifying exact model and steps/rev for ULN2003</td>
  </tr>
</table>
- Exported chat files (CraftifAI `Export Chat`):
  - Main project chat (Dec 19, 2026): [`firmgen/chat_export/main_project_chat-833cce4f-191f-4bd5-85ae-1e21ee6a4562.html`](firmgen/chat_export/main_project_chat-833cce4f-191f-4bd5-85ae-1e21ee6a4562.html)
  - MCU setup / bench chat (Dec 18, 2026): [`firmgen/chat_export/mcu_setup_chat-b215dec1-a3a2-4380-ae7f-fad668ca5e6c.html`](firmgen/chat_export/mcu_setup_chat-b215dec1-a3a2-4380-ae7f-fad668ca5e6c.html)

## Measured results and logs

All raw logs live in [`calibration_data/`](calibration_data/).

### Signal scale by copper size (measured 19 Dec, from `docs/RUN-GUIDE.md`)

| Surface touched | Measured reading (counts) |
|---|---|
| Bare board, no copper | +100 to +460 |
| Unconnected header pin | +1,200 to +1,600 |
| Signal net (`/X_LIMIT`, `/MX_IN1`, etc.) | +6,000 to +10,000 |
| `+3V3` | ~+20,000 |
| `+5V` | +36,000 to +38,000 |
| `GND` (largest copper) | +300,000 to +414,000 |

Small and medium nets repeated within ~30 counts; GND varied up to ~25% between pads depending on tip landing. A multimeter check confirmed GND pad to aluminium plate is open, ruling out a DC short. A 100 uF capacitor froze the reading with zero noise, used to detect accidental metallic shorts.

### Physical scan run (`calibration_data/controller-scan.md`, 19 Dec)

118 replies were recorded across 10 visited pads before shutdown due to servo heating: 5 had repeatable contact, 5 stayed unverified, and 63 were untested.

| Pad | Net | Drop 1 | Drop 2 | Mean counts |
|---|---|---:|---:|---:|
| J9 pin 2 | GND | 322,049.53 | 322,587.34 | 322,318 |
| J9 pin 1 | `/X_LIMIT` | 9,181.46 | 9,163.44 | 9,172 |
| J8 pin 1 | GND | 323,423.56 | 323,585.19 | 323,504 |
| J6 pin 1 | `/PROBE` | 2,537.00 | 2,519.62 | 2,528 |
| J7 pin 1 | `/HAND` | 7,646.90 | 7,661.62 | 7,654 |

The two GND pads agreed within 0.37%. Only 1 of 176 same-net pairs had two verified ends, so no board-level pass/fail claim is made.

In the follow-up stationary check ([`calibration_data/verification-2026-12-19.md`](calibration_data/verification-2026-12-19.md)), 0 of 60 completed drops reached the 800-count contact threshold after the tip gap opened up (peak change +99.46 counts at `-40°`).

## Known limitations

Hardware and build limitations observed:
- MG90S servo heated during the experimental `-90°` stroke (~305 us command vs 500-2,500 us range on one MG90S datasheet). Motion is paused until mechanical reach and installed servo limits are verified.
- Probe tip wandered 1-1.6 mm (mostly in Y) between and during runs, likely from horn/tip flex or play.
- Servo arm swings in an arc, causing sideways scrub on contact. A straight-down spring-loaded pogo pin would address this.
- Y homing repeated to about 0.5 mm.
- X travel is 0-93 mm while the controller PCB is 100 mm wide; out-of-reach pads are skipped.
- No golden-board reference has been saved on the real machine yet.

Method limitations:
- 3.3 V measurement cannot meet IPC-9252's 40 VDC isolation test requirement.
- Single-probe capacitance is weaker on distributed high-resistance partial opens and hairline shorts (Renbi and Delsing, IMAPS 2011) without resistive confirmation.
- Etch, plating, dielectric, and humidity variation shift raw capacitance (IBM US 6,005,394), requiring golden-board calibration and tolerance bands.
- Capacitance reflects copper area, not net identity; two swapped equal-area nets can pass.
- Exposed pads on the bottom side or under solder mask cannot be probed from the top.

Planned next steps:
- Verify mechanical travel and servo pulse limits, or replace the arc arm with a straight-down pogo-pin Z axis.
- Complete a full 73-pad scan and save a golden-board baseline, then test deliberately faulted boards.
- Verify the ported ESP-IDF v5.5 firmware (`firmware/firmgen_esp_idf/`) on live hardware once mechanical travel and servo pulse limits are cleared.
- Validate closed-loop camera alignment (`website/js/livecam.js`) on live hardware.

## Project photos

Candidate progress and calibration photos are staged in [`photos/candidates/`](photos/candidates/). Replace or curate to the final 4-6 photos and add 1 team group photo:

- Team group photo: `[PENDING]`

<table>
  <tr>
    <td><img src="photos/candidates/20,40.jpeg" alt="Probe over calibration grid at 20,40 mm with X limit switch visible" width="420"></td>
    <td><img src="photos/candidates/100,100.jpeg" alt="Probe positioned near 100,100 mm corner of calibration grid" width="420"></td>
  </tr>
  <tr>
    <td>Built acrylic carriage, probe tip, and X limit switch at (20, 40) mm</td>
    <td>Probe at the (100, 100) mm corner of the calibration grid</td>
  </tr>
  <tr>
    <td><img src="photos/candidates/tips.jpg" alt="Close-up montage of probe tip landings against a ruler" width="420"></td>
    <td><img src="photos/candidates/sheet.jpg" alt="24-frame calibration run contact sheet" width="420"></td>
  </tr>
  <tr>
    <td>Close-up probe tip checks against a ruler</td>
    <td>24-frame calibration run contact sheet</td>
  </tr>
</table>

Additional candidate files: [`early.jpg`](photos/candidates/early.jpg), [`scales.jpg`](photos/candidates/scales.jpg), [`70,50.jpeg`](photos/candidates/70,50.jpeg).

## References

- PS 10 problem statement: https://hack.pcbcupid.com/problem/
- PCB Cupid event shop: https://events.pcbcupid.com/shop/
- Renbi & Delsing, IMAPS 2011 (bare-board defect rates and single-probe limits): https://imapsource.org/api/v1/articles/56141-single-probe-for-bare-board-continuity-and-isolation-testing.pdf
- NXP (Rule of 10 cost escalation): https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-ECONOMICS-TEST-YIELD-COST-LATE-DETECTION
- KiCad forum (fab Vcc-GND short report): https://forum.kicad.info/t/short-on-pcbs-received-from-board-house/20262
- Commercial pricing references: https://www.indiamart.com/proddetail/pcb-flying-probe-tester-19939072497.html and https://www.accio.com/business/flying-probe-tester-price
- Honeywell US 4,229,693 (1980): https://patents.google.com/patent/US4229693A/en
- DEC US 5,256,975 (1993): cited in `docs/CAPACITANCE-TEST.md`
- IBM US 6,005,394 (1999): https://patents.google.com/patent/US6005394A/en
- Seica capacitive testing (PCD&F 2007): https://www.pcdandf.com/pcdesign/index.php/2007-archive-articles/2531-fully-automated-pcb-test
- Advanced Circuits / PCBWay overview: https://www.pcbway.com/blog/Engineering_Technical/Advanced_Circuits'_Bare_Board_Electrical_Testing_Capabilities.html
- IPC-9252 summary (PCBSync): https://pcbsync.com/ipc-9252/
- OpenFPT report and repo: https://files.pcbcupid.com/Events/hackathon/Hackathon_3.0/Documentation/Team-04 and https://github.com/jishnu1711/Open-FPT
- ESP32-S3 datasheet and touch docs: https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf, https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32s3/api-reference/peripherals/touch_pad.html, https://github.com/espressif/esp-idf/issues/9067
- Glyph ESP32-S3 pinout: https://learn.pcbcupid.com/documentation/modules/glyph/glyph-esp32s3/glyph-esp32-s3-pinouts
- MG90S datasheet referenced in thermal investigation: https://www.tinytronics.nl/product_files/000263_Data_Sheet_of_MG90S_Analog_Servo_Motor.pdf

## Team

- Event: PCB Cupid Hardware Hackathon 4.0 (KCT Coimbatore, 16-19 Dec 2026)
- Team: Team Jaarvis (no.24)
- Members: Divyakriti, JaiPrakash, Avinash, and Boobesh (3rd year, SSN College of Engineering)
