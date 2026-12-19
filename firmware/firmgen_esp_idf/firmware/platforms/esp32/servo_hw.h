/* ESP32-S3 LEDC driver for the MG90S probe servo (GPIO 8, 50 Hz, 14-bit). */
#ifndef SERVO_HW_H
#define SERVO_HW_H

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/** @brief Configures LEDC 50 Hz 14-bit PWM on BOARD_SERVO_GPIO and sets UP_DEG. */
bool servo_hw_init(void);

/** @brief Returns current commanded angle (deg). */
int servo_hw_deg(void);

/** @brief Immediately updates PWM duty for the requested angle (clamped to pulse bounds). */
void servo_hw_write_deg(int deg);

/** @brief Smoothly steps to target clamped to [APP_SERVO_MIN_DEG, APP_SERVO_MAX_DEG]. */
void servo_hw_to(int target_deg);

/** @brief Steps smoothly down to APP_SERVO_DEEP_DEG (-90), aborting if abort_cb returns true.
 *  @return true if reached deep angle without abort.
 */
bool servo_hw_step_deep_abortable(bool (*abort_cb)(void));

/** @brief Lifts probe to APP_SERVO_UP_DEG if not already there. */
void servo_hw_lift_if_down(void);

/** @brief Sets PWM duty to 0 (optional idle cooling helper). */
void servo_hw_pwm_off(void);

#ifdef __cplusplus
}
#endif

#endif /* SERVO_HW_H */
