# Lessons from the hardware tests (19 Dec 2026)

Read this before driving the machine or judging a capacitance reading.

## Contact
- **A reading is only trusted when the user has confirmed by eye that the tip is centred on the pad.**
  Fit/predicted coordinates have been off by 1–3 mm.
- Quick contact check: probe down, `r`. About hover (~42–45k) = no copper. On copper it jumps:
  small net ~+9k, +5V ~+36k, GND +300k or more.
- **Neighbouring pins can be GND** (J9 pin 2, J4 pin 5, J3 pin 5, J2 pin 2). A GND-size reading on a
  "signal" pad means the tip is on the neighbour. Example: the "+360k on J9 pin 1" was really J9 pin 2 (GND).
  Check the pin's net in PCB/Tester-Controller.kicad_pcb (or the Gerber net list) before judging.
- Going deeper does not fix a miss. −75, −80, −85 and −93° all read hover beside the pad; moving 1 mm fixed it.
  The servo is at **−79°** (DOWN_DEG and SERVO_MIN_DEG). Below about −80° the pulse is < 420 µs, outside the
  usual servo range: avoid.
- Compare readings only at the same servo angle and with confirmed contact.

## Position
- Y homing varies by about 0.5 mm (minimum 0.000 / 0.250 / 0.499). **Do not re-home in the middle of a
  line-up or a measurement series.** Every firmware upload resets the board and needs a new home.
- The old line-up (lineup-pads.csv, 18 Dec) is stale after the rewiring: J4 pin 6 moved from 15.60,65.40
  to 13.35,62.69. Redo the line-up whenever the board or the bed may have moved.
- Firmware X coordinates are corrected through the gridX table. Switches: X = GPIO6, Y = GPIO7.

## Readings
- Do not call a large reading a short without checking: a multimeter showed GND pad to aluminium is open.
  A real short (or a huge capacitor like 100 µF) makes the sensor freeze (same value, sd 0, frozen=1).
- Big nets (GND) vary ~25% between pads (302k vs 386k), depending on contact. Small and medium nets repeat
  within ~30 counts.

## Tools
- Talk to the Glyph with PlatformIO's Python: `%USERPROFILE%\.platformio\penv\Scripts\python.exe`
  (the system Pythons have no pyserial).
- "Access is denied" on COM3 = the PlatformIO Serial Monitor is open. Ask the user before stopping it.
- Check the firmware file before editing: the user also edits it (e.g. set −78 while I expected −93).

## From the full run (19 Dec)
- The board moved ~1.4 mm (+Y) during one full run (~400 touch-downs). Fix the board on all sides before
  a run and re-check one line-up pad after it.
- Contact depends on how the probe arrives: the fast drop of `c`/`d` touches; stepping down slowly to the
  same −79° does not. Once touching, the reading stays the same from −79° up to −49°.
- The servo arm swings in an arc, so going deeper also slides the tip sideways. A spring-loaded tip
  (pogo pin) that moves straight down would fix both contact and board pushing.
- The browser pane has no USB port picker: the page uses the bridge in serve.py (needs pyserial).
