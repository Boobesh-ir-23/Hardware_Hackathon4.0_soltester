# Glyph S3 Bare PCB Tester (FirmGen ESP-IDF v5.5 Port)

Full ESP-IDF v5.5 C port of `PCB Cupid hackathon/Firmware-CapTest/src/main.cpp` structured in FirmGen's layered architecture.

## Layer Map
- `configs/app_config.h`: all raw `APP_*` pinouts, motion calibration, servo scale/limits, touch sampling, and static buffer sizes.
- `bsp/board.h`: declarative board facts (`PCB Cupid Glyph S3`), active-high LED helper, active-LOW switch helper.
- `modules/` *(pure C, zero SDK headers, zero heap, host-testable)*:
  - `cap_protocol.{h,c}`: line accumulator (`\n` + 2000 ms idle flush) and parser for all CAP90 commands.
  - `xy_motion.{h,c}`: piecewise-linear X lookup (`commandX[]` <-> `gridX[]`), half-step `SEQ[8][4]`, rounding, trapezoidal/triangular `sqrtf` ramp, bounds check.
  - `servo_scale.{h,c}`: `1305 us + deg * 11.111`, manual `-79..+40` clamp, pulse safety clamp, 14-bit LEDC duty conversion.
  - `cap_stats.{h,c}`: Welford online mean/SD accumulator and frozen-sensor detector.
  - `axis_limit.{h,c}`, `servo_motion.{h,c}`, `stepper_motion.{h,c}`: retained from earlier bench milestone (inactive).
- `platforms/esp32/` *(ESP-IDF SDK calls only)*:
  - `cap_link.{h,c}`: exclusive `usb_serial_jtag` transport, static `heartbeat` + `cap_cmd` tasks, mutex-protected `cap_link_printf()`, live abort byte detection.
  - `motion_hw.{h,c}`: LOW-first ULN2003 GPIO init, active-LOW pull-up switches, pull-off homing (`h/1/2`), coordinated Bresenham stepping with switch/abort guard, `run`/`once` route.
  - `servo_hw.{h,c}`: `esp_driver_ledc` 50 Hz 14-bit PWM on GPIO 8, smooth `4 ms/deg` ramp, always-lift helper, optional `APP_SERVO_DISABLE_PWM_WHEN_IDLE`.
  - `cap_sensor.{h,c}`: `TOUCH_PAD_NUM1` (GPIO 1) with `BIT4`/`CAP_L4` denoise + timer FSM, single FSM restart on frozen, `r`, `c`, supervised `c90 <id>` (500 ms cooldown, immediate lift-before-print, static `lastReply[220]`), `last90`.
  - `led_blink.{h,c}`: GPIO 21 active-high 500 ms heartbeat.
- `app/app.c`: calls `cap_link_run()`.

## Hardware Wiring (Glyph S3)
| Function | GPIO |
|---|---|
| Status LED (active-high) | 21 |
| X stepper ULN2003 IN1..IN4 | 13, 14, 15, 16 |
| Y stepper ULN2003 IN1..IN4 | 9, 10, 17, 18 |
| X / Y home switches (pull-up, LOW = pressed) | 6, 7 |
| MG90S probe servo signal | 8 |
| Capacitive probe (`TOUCH_PAD_NUM1`) | 1 |

## Safety & Known Limitations
- **Servo pulse range**: `-79 deg` (~427 us) and `c90` `-90 deg` (~305 us) fall below the 500-2500 us range listed on common MG90S datasheets. Confirm mechanical travel and the fitted servo's datasheet before powered deep drops. Set `APP_SERVO_DISABLE_PWM_WHEN_IDLE` to `1` in `app_config.h` to drop holding torque/heat when idle at `UP_DEG`.
- **No feedback**: there is no encoder, torque, or temperature sensor. Stored home position is invalid after motor power removal.
- **Fault confirmation**: capacitance screens for opens/shorts; confirm suspected faults with a multimeter.
- **Memory (FG-MEM-006)**: all application buffers, tasks, semaphores, and `lastReply` are statically allocated. One-time boot-lifetime allocations occur inside `usb_serial_jtag_driver_install()`.

## Host Unit Test Cases (Artifacts -> Unit Tests)
- `cap_protocol`: exact parsing for `h`, `1`, `2`, `s`, `x/X/y/Y`, `u/d/+/-/a`, `p`, `?`, `c`, `r`, `features`, `last90`, `c90 <id>`, `v299/300/700/900/901/abc`, `run`, `once`, valid/malformed `X,Y`, unknown command, 2000 ms idle flush, uint32 wraparound, CRLF trim, oversized/NUL discard.
- `xy_motion`: `rawXmm`/`gridXmm` exact knots, mid-segment interpolation, round-trip accuracy, out-of-bounds `NAN`, `xy_next_phase` wrap `0..7`, `xy_tick_rate_hz` ramp vs cruise, `xy_in_bounds`.
- `servo_scale`: clamp below `-79` / above `+40`, pulse widths at `40`, `0`, `-79`, `-90`, duty conversion at 50 Hz 14-bit.
- `cap_stats`: Welford mean/SD against exact reference, single sample, identical samples (`frozen=true`), varying samples (`frozen=false`).
