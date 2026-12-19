# Bare PCB Tester — how it works and how to run it

TEAM JAARVISS · PCB Cupid Hardware Hackathon 4.0 · state on 19 Dec 2026

---

**Motion suspended on 19 December.** The servo heated up during the supervised −90° trial. Motor and servo power are off. Do not resume until mechanical travel and the actual servo's pulse limits have been checked. [Read the physical scan report](Calibration/controller-scan.md). No good-board reference was saved.

## 1. What it does

You give it the **Gerber zip** of a board (the same files you send to the PCB maker, from any EDA tool). It works
out every net and every bare pad from the copper, solder mask and drill files. Then the machine moves a probe
onto each pad, measures the pad's **capacitance**, and screens the nets for potential faults. Confirm electrical continuity and isolation with a meter.

- **Possible open** (a broken track): pads of the same net read different values.
- **Possible short** (two nets joined): a net reads higher than on a known-good board.

No fixture is built per board: only the Gerber files change.

---

## 2. The hardware

| Part | Detail |
|---|---|
| Controller | Glyph S3 (ESP32-S3), USB on COM3, 115200 baud |
| X stepper | GPIO 13, 14, 15, 16 · X home switch GPIO **6** |
| Y stepper | GPIO 9, 10, 17, 18 · Y home switch GPIO **7** |
| Probe arm | Servo on GPIO 8. Up = +40°, down = **−79°** |
| Probe tip | Wired to GPIO 1 = ESP32-S3 touch channel 1 (the capacitance sensor) |
| Bed | Aluminium sheet wired to Glyph **GND**, with one thin insulating sheet on top |
| Board | Lies on the insulation in the back-right corner of the holder, taped down |

Travel: X 0–93 mm, Y 0–100 mm. Home is the switch corner.

---

## 3. How the measurement works

The aluminium bed is one plate of a capacitor. Each net's copper is the other plate. The insulating sheet is the
gap. More copper on a net means more capacitance.

The ESP32-S3 touch sensor counts clock cycles while it charges the probe pin. More capacitance gives a higher
count. The firmware's `c` command:

1. Lifts the probe and reads the sensor (**probe up**).
2. Drops the probe onto the pad and reads again (**probe down**).
3. Lifts the probe. The result is **down − up** = the pad's reading in counts.

Taking the difference cancels the slow drift of the sensor and cable.

**Measured on our own board (19 Dec):**

| What the tip touches | Reading (counts) |
|---|---|
| Bare board, no copper | +100 … +460 |
| Unconnected header pin (tiny net) | +1,200 … +1,600 |
| Signal net (e.g. /X_LIMIT, /MX_IN1) | +6,000 … +10,000 |
| +3V3 | about +20,000 |
| +5V | about +36,000 … +38,000 |
| GND (largest copper) | +300,000 … +414,000 |

Small and medium nets repeat within about 30 counts. GND varies about 25% between pads, depending on how the tip
lands. That's why the default tolerance is ±30%. Small changes can remain inside tolerance even with a real fault.

Checks that rule out mistakes:
- Multimeter: GND pad to aluminium = open. So the big GND value is real capacitance, not a short.
- A 100 µF capacitor on the probe makes the sensor freeze (same value, no noise). The page treats a frozen sensor
  as an error ("probe touching metal / short to bed").

---

## 4. The software pieces

| File | What it is |
|---|---|
| `Firmware-CapTest/src/main.cpp` | Installed PlatformIO firmware. This project adds a brief supervised stroke and cached measurements. The older OneDrive project lacks these commands. |
| `Website\start.bat` | Starts the local website and the USB bridge. Double-click it. |
| `Website\serve.py` | Local web server on http://localhost:8123 plus the **USB bridge** (`/bridge/*`). It talks to COM3 so the browser doesn't need its own USB access. |
| `Website\captest.html` + `Website\js\captest.js` | **The capacitance tester page.** |
| `Website\js\board.js`, `gerber.js` | Read the Gerber zip: copper, mask, drills → nets and bare pads. |
| `Website\js\contact.js` | Drop verification, incomplete nets and pair comparisons. |
| `Website\js\capmath.js` | Line-up fit, net judging (open/short), route order. |
| `Website\js\textserial.js` | Talks to the firmware (bridge first, browser USB as a fallback). |
| `Calibration\` | All measurements, the line-up pads, lessons learned, the search simulation. |

**Firmware commands** (one line each; every reply ends with `#DONE`):

| Command | Does |
|---|---|
| `h` | Home X then Y |
| `x,y` | Move to X,Y in mm (only after homing) |
| `d` / `u` | Probe down (−79°) / up (+40°) |
| `c` | Measure here: `CAP hover= … touch= … delta= …` |
| `r` | Raw sensor reading now, no movement |
| `features` | Capability check for the supervised measurement mode |
| `c90 <id>` | Experimental short stroke with automatic lift. Requires homing, probe up and clear switches. |
| `last90` | Return the last numbered result without moving |
| `?` | `STATE homed= x= y= servo=` |
| `s` | Switch states |
| `!` or any key | Stop a move |

---

## 5. How to start it

### Once, before the first run
1. **Firmware:** open the `Firmware-CapTest` project in VS Code with PlatformIO and press **Upload**. Every upload resets
   the board: home again afterwards.
2. **Close the PlatformIO Serial Monitor.** If it's open, COM3 is busy and nothing else can talk to the board.

### Every time after resolving the heat issue
1. **Plug in the Glyph** by USB. Power the motors.
2. **Double-click `Website\start.bat`.** A black window opens and the browser shows the tester.
   Keep that window open. The first time, it installs `pyserial` (needs internet once; already done on this laptop).
3. Go to **http://localhost:8123/captest.html** (the capacitance test page).
4. **Step 1 — Board files:** choose `Output\PCB\Tester-Controller-Gerbers.zip`. Side facing up: **Top**.
   The picture of the board appears; the info line says 73 bare pads, 28 nets.
5. **Place the board** (tab "How to place it"): back-right corner of the holder, pushed firmly into the corner,
   then tape it down **on all sides**.
6. **Connect machine** (top right). The status changes to "Connected". It uses the bridge, so no USB picker appears.
   Connecting does **not** reset the board.
7. **Home** (step 3). Wait until the position shows X/Y numbers.

### Line-up and contact check after homing
The page has to know where the board lies on the machine. It needs 3 or more pads far apart (best 4–5):
1. Click a pad on the board picture (e.g. J4 pin 6, J3 pin 1, J7 pin 1, J10 pin 1, J2 pin 2).
2. **Go to this pad**, then **Down**. Look at the tip.
3. Jog with the arrow buttons (step 0.5 or 0.1 mm) until the tip sits in the **centre** of the pad.
   After each jog the firmware lifts the tip. Use **Down** to inspect the landing and **Check contact here** for two or three stationary drops. Verify both the pin and the reading before saving.
4. **Probe is on this pad** saves it. Repeat for the other pads.
5. The "Check" line shows how well the pads agree (about 0.7 mm is normal on this machine; the search covers it).

The browser saves the line-up. Treat `Calibration\lineup-pads.csv` as historical. For the controller top side, **Use six verified top-side positions** applies the six measured coordinates, including the J3 and J4 Y corrections. Recheck after homing.

### Stationary servo diagnostic

**Check servo travel to −70°** requires a homed machine and a raised probe. Keep hands clear. It takes a hover reading, steps down by 5° at fixed XY and requests a lift at the first rise of 800 counts or at −70°. Watch from the side to distinguish a physical gap from an XY miss. The controller reports the commanded angle only. A slow approach can miss even where a normal drop makes contact. A lost connection can prevent the lift command from reaching the servo, so check the position before any movement.

**Check contact here** uses the selected measurement mode at fixed XY. Manual **Down** remains at −79°. Verify mechanical clearance and the installed servo's travel limits before using the normal cycle.

### Test

The experimental checkbox in step 5 is off by default. **Do not use −90° on the overheating setup.** The new website requests an inspection before the first deep drop and after every six deep drops. Six is an operator checkpoint, not a safe operating specification. The controller has no temperature or force feedback. Pausing does not disconnect servo power. Reload any older tab to get the new inspection prompts. Keep the supply off during mechanical changes.

- **Spot-check N random pads:** quick confidence check (try 10 pads).
- **Test the chosen nets:** select **All nets** and leave **Only the 2 farthest pads** unchecked for all 73 pads. Repeat drops and searches increase run time. Each new run clears previous measurements, so export first.

While it runs:
- the **board picture** shows the target pad with an **orange box and label**, and the probe as a **pink cross**
  that moves; its circle fills while the probe is down;
- the **3D tab** shows the machine moving;
- the **"Every pad"** table fills with each reading, probe up/down values and where copper was found.

**Stop** requests a stop during movement and prevents the next drop. An active measurement can finish before the firmware responds.

### Results

- **Incomplete** means at least one pad lacks repeatable contact. A miss alone provides no evidence of a broken trace.
- Expand **same-net pairs** to see each expected connection. The top of this design has 176 unique pairs. **Consistent** means the two capacitance readings agree within tolerance. A single exposed pad has no partner to compare.
- **Open?** means a reading is lower than the reference or pads disagree. **Short?** means a reading is higher than its reference. Two elevated nets with similar readings are candidates for a bridge. Check alignment and verify with a meter. **Check setup** flags widespread deviations across at least five complete nets.
- **This is a good board: learn it** requires a complete scan with repeated contacts, no flagged nets and at most 30% spread relative to each net's highest reading. Inspect alignment first. References are local to this browser, origin, filename, design, side, drop mode and sensor scale. The −90° profile also checks the six anchor readings against the previous measurements. Older single-drop references are ignored.
- **Save results (CSV)** includes both confirmed drops in counts, corrected coordinates, measured units and the reference where available.

## 6. How the machine finds each pad

1. Fit an affine transform from the saved line-up points. With at least four points, interpolate nearby alignment errors up to 1.2 mm using inverse squared distance. Visit nearby pads together.
2. Estimate local drift using recent verified contacts. Reset drift for each run. Approach from increasing X and Y with a 0.6 mm take-up move where clearance permits. Controller coordinates are step estimates.
3. Accept two separate drops within 20% of the larger value, each at least 800 counts and above five times combined sensor noise.
4. Normal mode uses the bounded grid search. Supervised mode tries one location per pad first and revisits misses at up to four new locations using the most recent local errors. **Retry unverified pads** keeps verified readings from the current session. Changing mode or line-up clears the measurements. The latest front-row corrections apply only to the six-point controller profile.
5. Stop after three consecutive unverified pads during a scan. Check the probe at a visually centred pad, then repeat the line-up if necessary.

---

## 7. Known limits (honest)

- **The probe tip moves by 1–1.6 mm between and during runs**, mostly in Y and in both directions. This looks like a
  **loose servo horn or probe tip**. The search covers part of it, but pads on tight pin rows can still be missed.
  **Tighten the horn screw and the tip clamp** before a run, and spot-check first.
- **Contact needs the fast drop.** Lowering the probe slowly to −79° does not touch; the normal `c`/`d` drop does.
  Once touching, the reading is the same from −79° to −49°.
- The servo arm swings in an arc, so the tip also slides sideways as it goes down. A spring-loaded straight-down
  tip (pogo pin) would fix both problems in the next version.
- Short screening requires a learned board in either unit. Calibration alone only converts counts to pF.
- Y homing repeats only to about 0.5 mm.

---

## 8. Troubleshooting

| You see | Do |
|---|---|
| "COM3 is busy" / "Access is denied" | Close the PlatformIO Serial Monitor, then Connect again. |
| "pyserial is missing" | Run `python -m pip install pyserial`, restart `start.bat`. |
| "No ESP32-S3 found" | Plug in the USB cable; check Device Manager shows "USB Serial Device (COM3)". |
| "ERROR: home first" / moves refused | Press **Home**. |
| "X fast seek stopped without contact" | The X switch didn't close: check its wire (GPIO 6 and GND) and that the carriage moves. |
| "The sensor reading froze" | The probe is touching metal or a short to the bed. Lift it, check the insulation. |
| Many "No copper found" | The probe or board moved: tighten the probe, check the tape, redo the line-up. |
| A pad reads GND-size on a signal net | The tip is on the GND pin next to it: redo the line-up near that pad. |
| Page shows old behaviour | Reload the page (Ctrl+F5) and load the Gerber zip again. |

---

## 9. Two-minute demo script

1. `start.bat` → open `/captest.html` → load the Gerber zip: "73 pads and 28 nets found from Gerber files alone."
2. Connect → Home.
3. Show the 3D tab and "How to place it".
4. **Spot-check 10 pads**: point at the orange target, the moving probe, and the readings appearing in the table.
5. Show the net table: same-net pads agree (Consistent); point out GND ≫ +5V ≫ signal ≫ bare, in the order the copper
   sizes predict.
6. Explain open vs short and the good-board compare. Be upfront about the probe-tip looseness and the pogo-pin fix.


## 10. One-phone optical alignment with drive power off

Open [the worked example](Calibration/phone-alignment.html) or select **Camera alignment** in the tester for a fresh frame. The worked example includes the second photo locally. The tester page does not include either personal photo. Both run entirely in the browser.

1. Fix the phone above the board as in photo 2. Position the lens so the last few millimetres of metal are visible past the black holder and red lead. Fill more of the frame with the board while retaining all four corners. Aim for diffuse light and sharp pad edges.
2. Use **Open photo** to load a picture from the phone. **Use camera** captures a still from a camera available to the browser. A phone must already appear as a webcam for the laptop browser to use it directly.
3. Click the centres of J7 pin 1, J5 pin 1, J4 pin 6, J3 pin 1 and J2 pin 2, in that order. The tool finds nearby bright regions and fits the PCB plane. Recheck the alignment after any bed or camera movement.
4. Inspect the green rings over both U1 rows. The 28 U1 positions are excluded from the fit. The program rejects tip estimates when fewer than 24 match or the largest matched error exceeds 0.35 mm. These are screening thresholds, not placement guarantees.
5. Only mark a clearly visible probe tip at board height. The pink ring is the selected Gerber target. Reported offsets are in the board plane. A raised tip or a point on the plastic holder can give a false offset. The page never sends machine commands and cannot prove electrical continuity.

The X/Y carriage and the bed both move relative to a fixed camera. A future automatic system must register the board in each frame and measure the actual tip separately. Validate both against manual checks at the corners and centre before enabling any corrective motion. Resolve the servo heating before powered trials.

## 11. Live camera guidance (in the test page)

This is the live version of section 10, built into `captest.html` (section **6 Camera guidance** and the **Camera** view tab).
Code: `Website/js/livecam.js`. It is optional: with it off, or when it cannot see well enough, the test runs exactly as before.

**What it does.** For every pad: move to the estimated spot, **lower the probe, look, lift**, correct X/Y by what the camera saw, and repeat
(at most 3 looks) until the tip is within 0.2 mm of the pad centre. Then the normal reading and contact check run.
This removes the 1–1.6 mm tip wander, because the camera measures where the tip really is.

**How it sees.**
- *Board:* you click 5 pads once. It then locks onto every bright pad it can see (about 60 of 73 in photo 2) and re-locks each frame.
  The bed moves with Y, so the map is slid by the machine's Y before each lock. If the lock is lost it searches ±1.5 mm, then goes back to the saved alignment.
- *Tip:* a coloured dot just above the tip, found by colour. Its position is mapped onto the board and corrected by a calibrated offset
  (the dot sits above the board, so it looks shifted). The tip is only measured with the probe **down**, at board height.

**Setup (5 minutes).**
1. Phone as webcam: Windows **Phone Link → Connected camera**, or **DroidCam** / **Iriun** on phone and laptop. Fix the phone rigidly, board filling 70–80% of the frame, tip visible past the holder.
2. Put a small dot of **bright blue or yellow** paint or tape just above the tip (not on the contact point; avoid red: the probe lead is red).
3. Section 6: choose the camera, **Start camera**. (For testing without a phone, **or photo** loads a still picture.)
4. **Align board**: click the 5 pads in the order shown on the small map (pink = next). Click within about 1 mm of the centres.
   The status should say *Board locked: ~60 pads seen, fit < 0.15 mm*. If not, move the **brightness** slider and align again.
5. **Pick marker colour**: click the dot on the probe in the Camera view (a yellow square then follows it).
6. **Calibrate the tip** (needs the machine homed and lined up): select a pad on the Board picture, **Go to this pad**, **Down**, jog until the tip is centred,
   then **Tip is centred on the selected pad: calibrate**. Do it once on the left and once on the right of the board.
7. Leave **Correct the position with the camera before each reading** ticked and run the spot-check or the full test.
   The Camera view shows the target (pink), the pads (green found, blue hidden) and the tip (white cross); the banner says how far the tip is from the pad.
   Each look is written in **Messages** (`camera look 1 at J3 pin 6: tip 1.21 mm off`).

**Tested offline (19 Dec, photo 2):** board lock 60 pads, median 0.08 mm, worst 0.26 mm; holds while the image slides about 1 mm per frame;
locks when the 5 clicks are within about 0.6 mm (8/8) or 1.2 mm (6/8). Simulated machine with the tip 0.3–1.7 mm off: after the camera 0.02–0.04 mm in 2 looks.
**Not yet tested on the machine:** the direction of the Y slide, the tip dot detection with the real probe, and landing accuracy. Check these first with a spot-check.

**Costs.** Up to 3 extra probe drops per pad (short down/look/up). Watch the servo temperature.
Move the phone or the board → **Align board** again. Change the tip or the dot → calibrate the tip again.
