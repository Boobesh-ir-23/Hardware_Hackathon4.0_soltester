# PCB Cupid Glyph S3 LED bring-up

ESP-IDF v5.5 C application for ESP32-S3, 4 MB flash, no PSRAM, using built-in USB Serial/JTAG (VID 0x303A).

## Ownership and behavior
- configs/app_config.h: APP_LED_GPIO=21 and APP_LED_HALF_PERIOD_MS=500U. Retained bench constants are unused by startup.
- bsp/board.h: board identity, named LED alias and active-high level helper, using user-supplied Glyph wiring rather than the unrelated selected USB-OTG board record.
- app/app.c: invokes only the blocking LED runner. Existing motor and servo modules are retained but not started.
- platforms/esp32/led_blink.c: owns GPIO and task delays. Preloads LOW before enabling output, then alternates HIGH/LOW with nominal 500 ms relative delays. Late scheduling stretches intervals; no catch-up toggles occur.

One normal application startup message identifies board, target and LED pin. ESP-IDF boot diagnostics are separate. No recurring application logs or application heap allocations, extra tasks or timers are introduced. SDK startup retains its own RTOS memory management; this is not a heap-free SDK build.

GPIO failures are logged and stop blinking. An OFF write is attempted and checked; failed cleanup cannot guarantee a physical LOW. No automatic retry or motor/servo fallback occurs. Reset restarts bring-up.

## Build and deployment
Use IDE Build, flash & monitor for the stepper_test project; detect the native USB device afresh rather than reuse a stale port. This revision built successfully with ESP-IDF v5.5 and flashed to freshly detected COM3. A 12-second capture showed `PCB Cupid Glyph S3; target=esp32s3; status LED GPIO21 active-high` without reported runtime faults or GPIO errors. Physical LED timing remains unobserved. Detection reported 4 MB embedded flash and 2 MB embedded PSRAM, contrary to the requested no-PSRAM hardware description; firmware leaves PSRAM disabled. USB VID was not independently reported by detection. main/entry.c is unchanged; the source manifest is managed by the build tools, not manually edited.

## Checks to run later (no inline tests added)
- Observe GPIO21 LED lit HIGH and dark LOW, approximately 500 ms each, 1 second full period; measure timing with a scope if accuracy is required.
- Confirm one Glyph S3/esp32s3/GPIO21 application startup line per reset, no repeating application lines or GPIO errors, and no reboot loop.
- Verify USB VID 0x303A, reconnect/reset enumeration, and fresh startup output.
- Exercise GPIO reset/direction/write failures and zero-delay rejection through platform mocks in a later Unit Tests run; confirm checked OFF cleanup and no resumed toggles.
- Confirm motor and servo routines are never initialized and no recurring allocation occurs in the LED path.

Compilation and serial output do not establish physical LED operation or measured timing.
