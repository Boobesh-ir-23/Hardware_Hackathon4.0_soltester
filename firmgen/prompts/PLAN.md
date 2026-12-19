# FirmGen plan

**Split:** FirmGen makes all the firmware on the Glyph. Our website reads the Gerber, finds the pads, sends moves and shows the result. They talk over the USB cable.

We don't know how FirmGen points are given. **Ask the organisers: "How do we get the FirmGen points, and what proof do you want?"**

## Build order in FirmGen
| Step | Do this | Power | Save this proof |
|---|---|---|---|
| 1 | New project, ESP32-S3. Attach `Output/PCB/Schematic.pdf`. Paste `1-Firmware-prompt.txt` | - | Screenshot of the prompt and FirmGen's plan |
| 2 | Let it build. Paste follow-up **A** (review) | - | Screenshot of the clean build |
| 3 | Flash | USB only | Flash log |
| 4 | Close FirmGen's serial monitor. Open `Website/start.bat`, then http://localhost:8123/check.html, Connect, Run the checks | USB only | Click **Save messages**, keep the file |
| 5 | Same page: watch switches, then measure resistance | USB only | Saved messages |
| 6 | Same page: X motor, Y motor, servo | 5 V on | Short phone videos |
| 7 | Open http://localhost:8123 and connect | 5 V on | Video of a scan |

Only one program can use the USB port. If the website says the port is busy, close FirmGen's monitor. If FirmGen cannot flash, disconnect the website.

## If a check says "Wrong"
Click **Save messages**, paste the wrong lines into FirmGen with follow-up **H**, flash, then check again. Make FirmGen do every firmware fix. Do not edit its code by hand, so we can truly say it made all the firmware.

## Use FirmGen more, where it really helps
1. Let it do the fixes found on the real machine: motor direction, speed, sensor problems.
2. Ask it to explain its code in simple words. Use that to prepare for judges' questions.
3. Ask it for a block diagram of the firmware for the slides.

## Keep a log (fill in as you go)
| Time | What we asked | What FirmGen did | Result on the real board |
|---|---|---|---|
| | | | |

Note failures too. "It failed, we gave it the serial log, it fixed it" is a strong story.

## What to tell the judges
"FirmGen wrote all the firmware from our specification. We designed the command language between the board and the website first. Then we checked FirmGen's firmware with 15 automatic checks before any motor was allowed to move."
Say this only once it is true. Say openly that the website was made with Claude.

## Cut-off
If the FirmGen firmware does not pass step 4 by **Friday 9:30 AM**, go to the FirmGen mentor with the saved messages. `Firmware/` is our older version. Use it only to keep testing hardware, and never show it as FirmGen's work.
