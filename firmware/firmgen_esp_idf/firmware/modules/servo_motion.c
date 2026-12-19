/* Bounded linear pulse interpolation with an initial settling dwell each cycle. */
#include "servo_motion.h"
#include <stdbool.h>
#include "app_config.h"
_Static_assert(APP_SERVO_TRAVEL_US > 0U, "Travel must be positive");
_Static_assert(APP_SERVO_DWELL_US > 0U, "Dwell must be positive");
_Static_assert(APP_SERVO_INITIAL_US >= 1000U, "Initial pulse below bench envelope");
_Static_assert(APP_SERVO_STROKE_US >= APP_SERVO_INITIAL_US, "Reversed pulse envelope");
_Static_assert(APP_SERVO_STROKE_US <= 2000U, "Stroke exceeds bench envelope");

uint32_t servo_motion_pulse_us(uint64_t elapsed_us)
{
    const uint64_t half_cycle_us = (uint64_t)APP_SERVO_DWELL_US + APP_SERVO_TRAVEL_US;
    uint64_t position_us = elapsed_us % (2U * half_cycle_us);
    const bool returning = position_us >= half_cycle_us;
    if (returning)
    {
        position_us -= half_cycle_us;
    }
    uint32_t offset_us = 0U;
    if (position_us > APP_SERVO_DWELL_US)
    {
        const uint64_t travel_us = position_us - APP_SERVO_DWELL_US;
        offset_us = (uint32_t)(((uint64_t)(APP_SERVO_STROKE_US - APP_SERVO_INITIAL_US) * travel_us) /
                               APP_SERVO_TRAVEL_US);
    }
    return returning ? APP_SERVO_STROKE_US - offset_us : APP_SERVO_INITIAL_US + offset_us;
}
