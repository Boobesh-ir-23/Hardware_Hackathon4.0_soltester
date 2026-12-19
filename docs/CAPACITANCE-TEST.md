# Capacitance test from Gerber files

Open with `Website/start.bat` → **http://localhost:8123/captest.html** (Chrome or Edge).

## The idea and where it comes from

| Claim | Source |
|---|---|
| A bare board can be tested with **one probe** by measuring each pad's capacitance. "If a particular conductor has a short or a break in continuity, its capacitance will be more or less than it should be." | US 5,256,975 (Digital Equipment Corp., 1993), *Manually-operated continuity/shorts test probe for bare interconnection packages* |
| Expected values "cannot easily be calculated", so a **known-good board is measured first ("learn" mode)** and new boards are compared with it. A pad fails when \|measured − learned\| > % × learned + fixed amount. | same patent; it cites the earlier single-probe capacitance method US 4,229,693 |
| The ESP32-S3 touch sensor "will fix the count of charge and discharge cycles … and then record the count of the clock cycles (which is 8 MHz)". So "the raw value will increase as the capacity of the touch pad increasing". | ESP-IDF v4.4 touch_pad docs, ESP32-S3: https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32s3/api-reference/peripherals/touch_pad.html |
| Gerber (RS-274X) files are the copper picture of each layer that every EDA tool exports and every PCB maker accepts. The drill file gives the plated holes that join the layers. Net names are only present when the tool writes Gerber X2 attributes (KiCad does; others may not). | Ucamco Gerber format specification, https://www.ucamco.com/en/gerber |
| Parallel-plate capacitance C = ε₀·εr·A/d, with ε₀ = 8.854 pF/m. | standard physics |

**What we build on it:**
1. **Self-check, no good board needed.** All pads of one net are the same piece of copper, so they must read the same capacitance. If one pad reads clearly less, it is on a broken-off piece: an **open**.
2. **Good-board check** (the patent's method). Learn one good board, then compare. A pad that reads **higher** has extra copper joined to it (a **short**). A pad that reads **lower** has lost copper (an **open**).
3. **Estimate from the Gerbers.** The page traces the copper of each layer, joins layers through the plated holes, and so finds every net and every bare pad, with no design file needed. It works out each net's copper area on the layer lying on the bed and on the other layers and gives a first-order parallel-plate value. After measuring, it fits the real pF per mm² for each layer and shows how well area explains the readings (R²). This is a check, not the pass/fail rule, because the patent says these values are hard to calculate (fringing fields and coupling to the GND pour are ignored).

## What has been checked, and what has not

Checked by me:
- **Firmware builds.** The new firmware (commands `c`, `r`, `?`, plus `#DONE` after every reply) compiles with no errors: flash use 21.9%, was 21.5%.
- **Gerber reader checked against the design (our own board, `Output/PCB/Tester-Controller-Gerbers.zip`).** I compared what the page finds from the Gerbers alone with what the KiCad file says. The KiCad file is used only as the answer key, not by the page.
  - All **73 of 73** bare top pads match a KiCad pad within 1 mm.
  - All **28 nets match one-to-one**: no net is split, and no two nets are merged.
  - 17 real net names were read from the Gerber X2 attributes. The other 11 are single-pad unconnected nets, which get numbered.
  - Copper area agrees within about 5–12% on signal nets. The Gerber picture does not remove drill holes, and the KiCad sum counts overlapping pieces twice. This only changes "Expected", never pass/fail.
- **Maths tests:**
  - The board-to-machine fit predicts an unseen 4th pad exactly.
  - It detects mirroring and rotation, and it refuses 3 pads in a line.
  - The sensor fit recovers the slope and offset it was given.
  - The area fit recovers the per-mm² values it was given.
  - Open and short cases give the right verdicts.
- **Full run in the browser with a fake machine:**
  - Loaded from the Gerber zip.
  - Lined up from 3 pads with about 0.1 mm hand error, then went to a 4th pad within 0.11 mm.
  - Measured 62 pads on 17 nets and learned the good board.
  - With a break planted on pad "R2 pin 2", only `/X_LIMIT` failed: 0.80 pF against 1.92 pF.

**Not checked yet, needs the real machine:** whether the S3 sensor is sensitive enough. From the Gerbers, our small signal nets come to roughly 0.3–2 pF depending on the bed gap. The calibration in step 2 measures the noise. **If "Smallest change you can trust" is bigger than about a third of a net's value, this method cannot see opens on that net.** In that case, say so in the demo and fall back to the resistance test.

## Set up the hardware

1. **Bed = reference plate.** The aluminium foil on the bed must be wired to the Glyph's **GND**. Lay one thin insulating sheet over it (paper or plastic film) and measure its thickness. Type that thickness into "Gap board to bed".
2. **Keep the probe wire short and taped down.** If the wire moves, its capacitance changes and the reading drifts. Each `c` reading subtracts the probe-up reading just before it (`delta = touch − hover`) to cancel slow drift.
3. Upload the new firmware from `Pcb cupid/src/main.cpp`. Close the Serial Monitor before you connect the page.

## Use the page

1. **Board files.** Choose the Gerber zip, the same one you send to the PCB maker, from any EDA tool. Pick which side faces up. For the "Expected" column, type the board thickness and material εr from your PCB order or the maker's stackup page, because Gerbers do not contain them.
2. **Calibrate the sensor.** Probe up, nothing connected: type 0 and press Read. Then connect a known capacitor between the probe tip and GND (C0G/NP0 ceramic types are the most exact). Type its value and Read. Do 0, 10, 22, 47, 100 pF. Write down **Counts per pF**, **R²** and **Smallest change you can trust**. These are your evidence.
3. **Line up the board.**
   1. Home.
   2. Click a pad on the picture, then jog the probe onto it. Use **Down** to check, then **Up**.
   3. Press **Probe is on this pad**.
   4. Do this for 3 pads far apart.
   5. Then use **Go to this pad** on a 4th pad and save it too. "Average miss" is then a real measured alignment error. Scale should read 1.00 ± 0.03.
4. **Choose nets.** By default the page picks every net with 2 or more pads reachable from the top.
5. **Measure.**
   1. Run **Repeat selected pad 10×** first. Its spread × 3 becomes the ± pF tolerance.
   2. Then **Test the chosen nets**.
   3. On a board you know is good, press **This is a good board: learn it**. Later boards are compared with it.
   4. **Save results (CSV)** keeps the raw counts for your report.

## Limits to state honestly

- Without net names in the Gerbers (some EDA exports), nets show as "Net 1", "Net 2"… The test still works, because it only needs to know which pads share copper.
- Only pads with exposed copper on the **top** can be probed. Pads on the bottom side, or under solder mask, are skipped.
- X travel is 0–93 mm and our controller board is 100 mm wide. Pads out of reach are skipped and listed.
- An open is only visible if both pieces of the net have a pad on top. A short only shows up as a jump in value, and you need a learned good board to call it.
- The estimate ignores fringing fields and coupling to the GND pour. Only the measured and learned values decide pass or fail.
