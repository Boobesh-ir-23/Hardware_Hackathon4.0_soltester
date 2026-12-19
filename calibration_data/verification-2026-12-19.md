# Controller PCB verification · 19 December 2026

The actual Gerber archive gave 73 pads, 28 nets and 176 unique same-net pairs on the top face. Board identifier `top-fbc255dd`. The existing COM3 bridge reported X minimum 0.256 mm and Y minimum 0.000 mm after homing.

## Stationary drops at the historical alignment points

| Target | X (mm) | Y (mm) | First delta | Second delta |
|---|---:|---:|---:|---:|
| J10 pin 1 | 17.24 | 2.88 | 144.24 | 146.96 |
| J7 pin 1 | 44.70 | 4.80 | 235.02 | 229.92 |
| J4 pin 6 | 13.35 | 62.69 | 280.64 | 315.66 |
| J3 pin 1 | 87.17 | 63.79 | 161.82 | 127.76 |
| J2 pin 2 | 91.63 | 31.60 | 136.90 | 142.60 |

## Local searches

[Raw search measurements](probe-log.jsonl) contain 42 drops near J2 and 8 near J3. Delta range 83.56–275.44 counts. The bridge disconnected during the J3 search. Direct status on COM3 subsequently reported X 73.832, Y 65.719, servo +40°. The operator observed a visible gap at the bottom of the stroke.

**Zero of 60 completed drops met the 800-count contact floor.** No fault verdict and no reference were saved. Stationary and search data precede the updated browser workflow.

## Software checks

- `node --test Calibration/contact.test.mjs` checks retried drops, unstable or frozen readings, pair comparison and line-up residuals.
- `node Calibration/test-page.cjs` uses Playwright and Edge with simulated bridge responses. Run from the project root with Playwright available to Node. It loads the actual Gerber archive in a fresh browser context. The tests cover a complete scan, a reference, elevated and reduced readings, widespread changes, stationary misses, automatic stopping and blocked learning. These tests do not measure real-world placement accuracy or sensitivity to defects.

## Before another run

Restore mechanical reach first. Keep the PCB isolated from the grounded plate. Verify the pin visually and use **Check contact here**. Rebuild the line-up across the board, run all nets on the known-good PCB and inspect results before saving. Changing the insulating gap requires a new baseline.

## Stationary travel check after the search

The [22 raw readings](height-log.jsonl) were collected at X 73.832 mm, Y 65.719 mm, starting at a hover mean of 42,587.42. The controller issued 5° steps from +40° to −70° and reported +40° again after the lift. There is no shaft-position feedback.

| Commanded angle | Change from hover, counts |
|---|---:|
| +35° | +5.62 |
| 0° | −4.18 |
| −5° | +86.52 |
| −40° | +99.46 |
| −70° | +88.20 |

The largest change was +99.46 counts. This indicates no verified copper contact at this XY. The measurement cannot distinguish a tip above the board from a tip on insulating material. The firmware uses a 1,305 µs offset and 11.111 µs per degree. Its −79° endpoint is about 427 µs. The [analog MG90S data sheet](https://www.tinytronics.nl/product_files/000263_Data_Sheet_of_MG90S_Analog_Servo_Motor.pdf) gives a 500–2,500 µs range for one variant. The installed variant is unconfirmed. No firmware endpoint was changed.

