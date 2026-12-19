# Controller PCB · physical scan on 19 December 2026

**Stopped. No reference saved.** The operator noticed servo heating and confirmed the drive supply was switched off. The last controller query reported a +40° command. The machine has no angle, torque or temperature feedback. Do not rely on the stored home position after motor power is removed.

## Physical results

The restarted top-side run used the six corrected line-up positions. The website recorded 118 measurement replies on ten pads. Five had repeatable contact, five remained unverified and 63 were untested. There were 19 additional supervised diagnostic drops outside the pad table. No readings from earlier sessions were merged into these results.

| Pad | Net | Drop 1 | Drop 2 | Mean counts |
|---|---|---:|---:|---:|
| J9 pin 2 | GND | 322,049.53 | 322,587.34 | 322,318 |
| J9 pin 1 | /X_LIMIT | 9,181.46 | 9,163.44 | 9,172 |
| J8 pin 1 | GND | 323,423.56 | 323,585.19 | 323,504 |
| J6 pin 1 | /PROBE | 2,537.00 | 2,519.62 | 2,528 |
| J7 pin 1 | /HAND | 7,646.90 | 7,661.62 | 7,654 |

The two GND readings differed by 0.37%. Only one of 176 same-net pairs had two verified ends. No board-level conclusion is justified. J8 pin 2, J6 pin 2, J7 pin 2, R2 pin 1 and R3 pin 1 are unverified. The first three had multiple search passes. There are no confirmed opens or shorts.

- [Coverage of all 73 pads](scan-2026-12-19T00-34-29-972Z/coverage.csv)
- [Pad results and XY coordinates](scan-2026-12-19T00-34-29-972Z/measurements.csv)
- [Raw drops](scan-2026-12-19T00-34-29-972Z/samples.jsonl) and [separate diagnostic checks](scan-2026-12-19T00-34-29-972Z/checks.jsonl)
- [Serial transcript](scan-2026-12-19T00-34-29-972Z/usb.jsonl) and [eligibility and pair review](scan-2026-12-19T00-34-29-972Z/review.json)
- [Earlier interrupted attempt](scan-2026-12-19T00-32-37-375Z/results.jsonl) verified two J10 pads before a timeout. On the restarted run, a timed-out J8 measurement was recovered by matching its cached ID.

## Changes following the heat report

The installed firmware retains the normal −79° manual endpoint and offers the experimental numbered −90° command. The latter uses about 305 µs. One [MG90S variant](https://www.tinytronics.nl/product_files/000263_Data_Sheet_of_MG90S_Analog_Servo_Motor.pdf) specifies 500–2,500 µs. The fitted variant is unconfirmed. [Pololu's servo interface guide](https://www.pololu.com/blog/17/servo-control-interface-in-detail) explains the risk of driving beyond the mechanical endpoint. Heating could be due to travel, load or repeated cycling. The readings do not establish a cause.

After shutdown the website was changed to require manual checks before each six-drop group, visit one location first, avoid duplicate search locations, and interpolate the measured front-row X corrections only for this profile. The pause is browser-side and does not remove servo power. No physical run took place after these edits.

In the isolated simulation the tester recovered a deliberately missed pad, compared 176 pairs, and stopped without a drop when the inspection was cancelled. Simulation results cannot be used as the machine reference.
