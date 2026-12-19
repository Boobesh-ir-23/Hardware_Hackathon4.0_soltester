# Parts list: problem 10 bare PCB tester

16 December 2026. Prices and stock come from the shop list the team pasted; check them again at checkout.

**Buy Variant A.** It earns all 10 budget points. If a part fails, reorder it on Thu or Fri.

## Variants
| Variant | What it is | Total (Rs) | Saved (Rs) | Budget points |
|---|---|---|---|---|
| **A. Full points** | Complete machine, no spares | **3,146** | 1,854 | **10** |
| B. Spares | A + spare stepper kit, servo, solder | 3,943 | 1,057 | 6 |
| C. Ignore bonus | B + spare Glyph S3 | 4,842 | 158 | 1 |
| D. Bigger motors, not advised | A with NEMA 17 drive, no spares | 4,956 | 44 | 1 |

Totals include one Rs 99 order fee. The event page does not say whether the fee counts, so this is the cautious figure.

**Why A beats B:** replacing a part only if it fails costs less than buying every spare now.

| After buying A | Total (Rs) | Points |
|---|---|---|
| Nothing fails | 3,146 | 10 |
| Solder added to the same order | 3,345 | 9 |
| One stepper kit or servo reordered, with fee | 3,544 | 8 |
| One Glyph reordered, with fee | 4,144 | 5 |

The risk is stock running out. Orders cannot be cancelled or exchanged.

## Variant A: what to buy
| # | Part (shop code) | Qty | Cost (Rs) | Why this part and quantity | Proof |
|---|---|---|---|---|---|
| 1 | Glyph ESP32-S3 (HH4-GD004) | 1 | 899 | One pin can sense capacitance and measure voltage. The shop's C3, C5, C6, H2 and RP2040 boards were not chosen because the design needs this touch + ADC pin | Datasheet [1], pinout [2] |
| 2 | 28BYJ-48 + ULN2003 kit (GEA011) | 2 | 598 | One each for X and Y. About 4.9 N push at the rack | Datasheet [3], calculation below |
| 3 | 5 V 2 A adapter (GEP008) | 1 | 399 | Motors and servo need about 1.13 A worst case | Calculation below |
| 4 | MG90S servo (GEA003) | 1 | 299 | Lifts the probe. 1.8 kgf.cm is far more than a small spring needs | Datasheet [4] |
| 5 | M3 x 6 screw (GEH018) | 16 | 96 | 4 bridge uprights, 4 bridge plate, 4 Y guides, 4 bed | Our layout; confirm in CAD |
| 6 | M3 heat insert 5 mm (GEH005) | 16 | 96 | A 6 mm screw cannot pass 3 mm acrylic + 3 mm print + a nut (about 8.4 mm). With an insert it has 3 mm of grip | Calculation |
| 7 | M4 bolt 10 mm (GEH009) + M4 nut (GEH022) | 4 + 4 | 64 | Two per stepper. Measure the motor's holes first | To measure |
| 8 | M2 x 6 screw (GEH015) + M2 insert (GEH002) | 2 + 2 | 24 | Mount the servo | To measure |
| 9 | Limit switch (GEIN006) | 2 | 58 | One home point per axis. The Rs 149 module does the same job | Price list |
| 10 | Compression spring 5 x 10 mm (GEH034) | 4 | 40 | 1 probe, 2 board clamps, 1 carriage preload. The shop has no pogo pins | Price list |
| 11 | Perfboard 4.5 x 5 cm (HH4-GZ021) | 4 | 116 | 1 controller, 1 temporary ground plate, 1 good and 1 faulty test board | Our test plan |
| 12 | Male header (GEC025) | 2 | 48 | Glyph ships without headers; also plugs and the probe tip | Glyph assembly page [5] |
| 13 | Female header (GEC024) | 1 | 24 | Makes the Glyph removable. Check that the strip covers both rows | To check |
| 14 | Female-to-female jumpers, 20 (GEC023) | 1 | 59 | 12 for the two drivers, 4 for switches, up to 4 for probes and servo | Wire count |
| 15 | Red + black hookup wire, 1 m each (GEC040, GEC043) | 2 | 40 | Motor power and flexible bed ground | Wire count |
| 16 | 10 k and 2.2 k resistors (GEE045, GEE042) | 2 packs | 40 | Resistance-check divider; 10 k also keeps the hand probe input steady | Circuit need |
| 17 | 220 uF 50 V capacitor (GEE022) | 1 | 29 | Smooths servo current surges. Same price as 100 uF | Price list |
| 18 | Panel DC jack | 1 | 49 | Connects the adapter. Check the plug fits before paying | To check |
| 19 | 1-inch insulation tape (GEH049) | 1 | 49 | Even insulating layers over the ground plate | Calculation [6] |
| 20 | Cable ties (GEH033) | 4 | 20 | Hold the two limit switches and moving wires | Price list |
| | Order fee | 1 | 99 | Event rule | [7] |
| | **Total** | | **3,146** | | |

**Buy first:** adapter and tape. The shop list showed only 10 of each.

**Not in the total:** solder (Rs 199). Ask whether the toolkit includes solder. Bring a soldering iron, cutter and multimeter; the event page allows them.

**Separate budgets:** gears, racks and carriage (3D printing) plus acrylic use the Rs 3,000 balance. The bed PCB uses the Rs 2,000 balance. Neither is costed, because no CAD or PCB exists yet.

## Extra items in the other variants
| Variant | Change from A | Cost (Rs) |
|---|---|---|
| B | Stepper kit 299 + servo 299 + solder 199 | +797 |
| C | B, plus Glyph S3 899 | +1,696 |
| D | Remove both stepper kits, 5 V adapter and M4 hardware (-1,061). Add 2 NEMA 17 (1,998), 2 A4988 (298), 12 V 2 A adapter (299), MP1584 converter (199), 8 M3 screws (48), 1 capacitor (29) | +1,810 |

**Why not D:** NEMA 17 would be faster and has no gearbox slack, but the printed rack still has slack. It loses 9 points, leaves no money for spares, and adds a 12 V switching driver near a sensitive sensor. We have no measurement showing it improves the result.

## Calculations
**Motor current:** coil 50 ohm +/-7% [3]. With no driver loss, the highest is 5 V / 46.5 = 108 mA per coil. Two coils on two motors = 430 mA. Servo stall is listed as about 700 mA [8]. Total = **1.13 A from a 2 A supply**. One vendor says the servo may reach 1.5 A, giving 1.93 A, so never let it stall. Power the Glyph from the laptop's USB and join the grounds.

**Driver:** 108 mA is well below the ULN2003A's 500 mA limit [9].

**Push force:** 300 gf.cm [3] / 0.6 cm gear radius = 500 gf = **4.9 N** before friction and driver loss.

**Step size:** 37.7 mm / 2,038 = **0.018 mm**. This is not accuracy.

**Pins:** 13 needed, 20 available. Suggested map, avoiding IO35-37, 43 and 44:

| Use | GPIO |
|---|---|
| Robot probe, hand probe | 1, 2 |
| Motor X | 13, 14, 15, 16 |
| Motor Y | 17, 18, 6, 7 |
| Servo | 8 |
| Limit switches | 9, 10 |

## What is proven, and what is not
Datasheets and arithmetic support the parts. **There is no measurement of our machine yet, and our search found no published test for the two main risks.** Do these tests and write the results here; they become the evidence for judges.

| Test | Pass mark | If it fails | Result |
|---|---|---|---|
| Sensor: good track vs cut track, 10 readings each | Groups never overlap; change at least 5 x noise | Use resistance testing with the same machine | |
| Return to one mark 20 times | Within 0.2 mm | Use 2 mm pads; fix guide and gear spacing | |
| Motor current on the multimeter's 10 A range | Under 0.5 A for both | Check wiring | |
| Supply voltage while the servo moves | At least 4.75 V | Move one motor at a time | |
| Known good and faulty boards, 10 runs each | Report every miss and false alarm | Adjust thresholds | |

**Variant A still works if the sensor test fails:** resistance testing uses the same motors, servo, controller and resistors.

## Do not buy
- **TL072 / TL084:** the TL072 datasheet requires at least 10 V on older versions and 4.5 V on newer ones, with limited input range [10]. The shop listing does not give the version. It is a poor fit for our 5 V supply.
- **A breadboard:** stray capacitance and loose contacts hurt this measurement.
- **OLED or LCD:** the report is on the laptop.
- **Bearings, lead screws, belts:** bearings are not needed for this slide; the others are not sold.

## Ask the organisers
1. Is solder in the toolkit?
2. Does the Rs 99 fee count against the Rs 5,000?
3. Can our own ESP32 DevKit and kitchen foil be used for early tests? The page says to leave your own components at home, so the plan above needs neither.

## Sources
1. ESP32-S3 datasheet: https://documentation.espressif.com/esp32-s3_datasheet_en.pdf
2. Glyph pinout: https://learn.pcbcupid.com/documentation/modules/glyph/glyph-esp32s3/glyph-esp32-s3-pinouts
3. 28BYJ-48 datasheet: https://components101.com/sites/default/files/component_datasheet/28byj48-step-motor-datasheet.pdf
4. MG90S datasheet: https://components101.com/sites/default/files/component_datasheet/MG90S-Datasheet.pdf
5. Glyph assembly: https://learn.pcbcupid.com/documentation/modules/glyph/glyph-esp32s3/glyph-esp32-s3-assembly.md
6. PROJECT-CONTEXT.md, section 6
7. Event page: https://events.pcbcupid.com/events/hardware-hackathon-4/
8. Servo current: https://protosupplies.com/product/servo-motor-micro-mg90s/ (seller's figure, method not given); higher estimate: https://www.kpower.com/insight_bldc/7870.html. Both read as search extracts.
9. ULN2003A datasheet: https://www.ti.com/lit/ds/symlink/uln2003a.pdf
10. TL072 datasheet: https://www.ti.com/lit/ds/symlink/tl072.pdf
