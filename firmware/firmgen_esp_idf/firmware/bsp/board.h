#ifndef BOARD_H
#define BOARD_H

/* Declarative board facts for PCB Cupid Glyph S3 (ESP32-S3).
 * No I/O and no vendor SDK headers. Raw values live in configs/app_config.h.
 */

#include <stdbool.h>
#include <stdint.h>

#include "app_config.h"

#ifndef BOARD_NAME
#define BOARD_NAME "PCB Cupid Glyph S3"
#endif

const char *board_name(void);

/* Onboard single-color indicator LED: GPIO21, active-high. */
#define BOARD_LED_ACTIVE_LEVEL   (1U)
#define BOARD_LED_GPIO           APP_LED_GPIO

/* Stepper motor ULN2003 driver inputs (IN1..IN4). */
#define BOARD_X_PINS             {APP_X_IN1_GPIO, APP_X_IN2_GPIO, APP_X_IN3_GPIO, APP_X_IN4_GPIO}
#define BOARD_Y_PINS             {APP_Y_IN1_GPIO, APP_Y_IN2_GPIO, APP_Y_IN3_GPIO, APP_Y_IN4_GPIO}

/* Home limit switches: internal pull-up enabled, active-LOW = pressed. */
#define BOARD_HOME_X_GPIO        APP_HOME_X_GPIO
#define BOARD_HOME_Y_GPIO        APP_HOME_Y_GPIO
#define BOARD_HOME_ACTIVE_LEVEL  (0)

/* MG90S probe servo signal pin. */
#define BOARD_SERVO_GPIO         APP_SERVO_GPIO

/* Capacitive probe pin (ESP32-S3 TOUCH_PAD_NUM1). */
#define BOARD_TOUCH_GPIO         APP_TOUCH_GPIO
#define BOARD_TOUCH_CHANNEL      APP_TOUCH_CHANNEL

/* Pure helper: raw level for logical LED state. */
static inline uint32_t board_led_level(bool on)
{
    return on ? (uint32_t)(BOARD_LED_ACTIVE_LEVEL)
              : (uint32_t)(!(BOARD_LED_ACTIVE_LEVEL));
}

/* Pure helper: true when a home limit switch reads pressed (active-LOW). */
static inline bool board_switch_is_pressed(int level)
{
    return level == BOARD_HOME_ACTIVE_LEVEL;
}

#endif /* BOARD_H */
