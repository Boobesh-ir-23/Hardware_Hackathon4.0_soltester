/* Pure-C servo angle/pulse/duty math matching Firmware-CapTest scale.
 * Vendor-free, zero heap allocation, host-testable.
 */
#ifndef SERVO_SCALE_H
#define SERVO_SCALE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Clamps manual servo angle to [APP_SERVO_MIN_DEG, APP_SERVO_MAX_DEG]. */
int servo_scale_clamp_manual(int deg);

/** @brief Converts angle (deg) to pulse width (us), clamped to safety bounds. */
int servo_scale_deg_to_us(int deg);

/** @brief Converts angle (deg) directly to 14-bit LEDC duty ticks at 50 Hz. */
uint32_t servo_scale_deg_to_duty(int deg);

#ifdef __cplusplus
}
#endif

#endif /* SERVO_SCALE_H */
